// 美联储观察（2026-12-05 用户要求）：利率预期、通胀拆解、就业 / 信用（判断降息是预防型还是衰退型）。
// 数据都是公开免费的：
//   · FRED（圣路易斯联储）：国债收益率、政策利率区间、油价、标普 500、CPI 各分项、失业率、萨姆规则、失业金申请、高收益债利差；
//   · 亚特兰大联储 Market Probability Tracker（由 CME 3 个月 SOFR 期权推算）：市场押注每个季度的利率、加息 / 降息概率。
// 这里只负责抓数和缓存（6 小时），信号怎么算在前端 src/fedWatch.ts（方便测试、改规则）。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

export const FED_WATCH_FILE = 'fed-watch.json';
export const FED_WATCH_TTL_MS = 6 * 60 * 60_000;
const FAILED_RETRY_MS = 15 * 60_000;

/** 每个序列从哪天开始抓：日线和周线只要够画 2026 回放 + 算一个月变化，月度数据要多一年算同比 */
export const FRED_SERIES = {
  DGS2: '2025-01-01',
  DGS3MO: '2025-01-01',
  DGS10: '2025-01-01',
  DFEDTARU: '2025-01-01',
  DFEDTARL: '2025-01-01',
  DCOILWTICO: '2025-01-01',
  SP500: '2025-01-01',
  BAMLH0A0HYM2: '2025-01-01',
  ICSA: '2025-01-01',
  UNRATE: '2023-01-01',
  SAHMREALTIME: '2023-01-01',
  CPIAUCSL: '2023-01-01',
  CPILFESL: '2023-01-01',
  CUSR0000SAH1: '2023-01-01',
  CPIENGSL: '2023-01-01',
  CES0500000003: '2023-01-01',
  PCEPILFE: '2023-01-01',
};

export const MPT_URL = 'https://www.atlantafed.org/-/media/Project/Atlanta/FRBA/Documents/research-and-data/data/market-probability-tracker/mpt_histdata.xlsx';
const fredUrl = (id, start) => `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(id)}&cosd=${start}`;
const USER_AGENT = 'Mozilla/5.0 (portfolio-tracker fed-watch)';

/** FRED 的 CSV：第一行表头，缺值是「.」 */
export function parseFredCsv(text) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/).slice(1)) {
    const [date, raw] = line.split(',');
    const value = Number(raw);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date || '') && raw !== '.' && raw !== '' && Number.isFinite(value)) rows.push([date, value]);
  }
  return rows;
}

// ── 最小 zip 读取（xlsx 就是 zip）：只读中央目录，deflate 用 zlib 解 ──
export function readZipEntries(buffer, wanted) {
  const out = new Map();
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65_557); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是 zip 文件');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('zip 目录损坏');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;
    if (wanted && !wanted(name)) continue;
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const data = buffer.subarray(start, start + compressedSize);
    if (method === 0) out.set(name, Buffer.from(data));
    else if (method === 8) out.set(name, inflateRawSync(data));
    else throw new Error(`不支持的压缩方式 ${method}`);
  }
  return out;
}

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (text) => text.replace(/&(amp|lt|gt|quot|apos);/g, (_, key) => XML_ENTITIES[key]);

function sharedStrings(xml) {
  const strings = [];
  const re = /<si>([\s\S]*?)<\/si>/g;
  let match;
  while ((match = re.exec(xml))) strings.push(unescapeXml(match[1].replace(/<[^>]+>/g, '')));
  return strings;
}

/** 工作簿里名叫 sheetName 的那张表对应哪个 xml 文件 */
function sheetPath(entries, sheetName) {
  const workbook = entries.get('xl/workbook.xml')?.toString('utf8') ?? '';
  const rels = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  const sheet = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]).find((tag) => tag.includes(`name="${sheetName}"`));
  const id = sheet?.match(/r:id="([^"]+)"/)?.[1];
  const rel = id ? [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((tag) => tag.includes(`Id="${id}"`)) : null;
  const target = rel?.match(/Target="([^"]+)"/)?.[1];
  if (!target) throw new Error(`找不到 ${sheetName} 表`);
  return target.startsWith('/') ? target.slice(1) : `xl/${target}`;
}

/** Excel 日期序号 → YYYY-MM-DD */
export function excelSerialDate(serial) {
  const days = Number(serial);
  if (!Number.isFinite(days)) return null;
  return new Date(Date.UTC(1899, 11, 30) + days * 86_400_000).toISOString().slice(0, 10);
}

/** 「375bps - 400bps」→ [375, 400] */
export function parseTargetRange(text) {
  const match = String(text).match(/(\d+(?:\.\d+)?)\s*bps\s*-\s*(\d+(?:\.\d+)?)\s*bps/i);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

const MPT_FIELDS = {
  'Rate: mean': 'mean',
  'Rate: 25th percentile': 'p25',
  'Rate: 75th percentile': 'p75',
  'Prob: cut': 'cut',
  'Prob: hike': 'hike',
};

/**
 * 亚特兰大联储的 DATA 表是长表：date / reference_start / target_range / field / value。
 * 只取最新一天、约一周前、约一个月前三天的「每个季度窗口」的均值、25/75 分位、降息 / 加息概率。
 */
export function parseMptRows(rows, { weekDays = 7, monthDays = 30 } = {}) {
  const byDate = new Map();
  for (const [date, referenceStart, targetRange, field, value] of rows) {
    const key = MPT_FIELDS[field];
    if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const start = /^\d+(\.\d+)?$/.test(String(referenceStart)) ? excelSerialDate(referenceStart) : String(referenceStart);
    const number = Number(String(value).trim());
    if (!start || !Number.isFinite(number)) continue;
    let day = byDate.get(date);
    if (!day) { day = { date, target: parseTargetRange(targetRange), horizons: new Map() }; byDate.set(date, day); }
    const horizon = day.horizons.get(start) ?? { start };
    horizon[key] = number;
    day.horizons.set(start, horizon);
  }
  const dates = [...byDate.keys()].sort();
  if (!dates.length) return null;
  const latest = dates[dates.length - 1];
  const before = (days) => {
    const cutoff = new Date(Date.parse(`${latest}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
    return [...dates].reverse().find((date) => date <= cutoff) ?? null;
  };
  const snapshot = (date) => {
    if (!date) return null;
    const day = byDate.get(date);
    return {
      date,
      targetBp: day.target,
      horizons: [...day.horizons.values()]
        .filter((h) => Number.isFinite(h.mean))
        .sort((a, b) => a.start.localeCompare(b.start))
        .map((h) => ({ start: h.start, mean: h.mean, p25: h.p25 ?? null, p75: h.p75 ?? null, cut: h.cut ?? null, hike: h.hike ?? null })),
    };
  };
  return { latest: snapshot(latest), weekAgo: snapshot(before(weekDays)), monthAgo: snapshot(before(monthDays)) };
}

/** 读 xlsx 的 DATA 表。只解析最近约 45 天的行（表按日期从旧到新排，全表 30 多万行）。 */
export function parseMptWorkbook(buffer, { keepDays = 45 } = {}) {
  const entries = readZipEntries(buffer, (name) => name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels'
    || name === 'xl/sharedStrings.xml' || name.startsWith('xl/worksheets/sheet'));
  const strings = sharedStrings(entries.get('xl/sharedStrings.xml')?.toString('utf8') ?? '');
  const xml = entries.get(sheetPath(entries, 'DATA'))?.toString('utf8');
  if (!xml) throw new Error('DATA 表是空的');
  const cellValue = (attrs, inner) => {
    const raw = inner?.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? inner?.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1];
    if (raw === undefined) return null;
    return /\bt="s"/.test(attrs) ? strings[Number(raw)] : unescapeXml(raw);
  };
  const parsed = [];
  // 从尾巴往前找：每次多取一段，直到最早一行早于 keepDays
  let from = xml.length;
  let cutoff = null;
  for (let chunk = 2_000_000; ; chunk *= 2) {
    from = Math.max(0, xml.length - chunk);
    const rowStart = from === 0 ? 0 : xml.indexOf('<row ', from);
    const slice = xml.slice(rowStart);
    parsed.length = 0;
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let row;
    while ((row = rowRe.exec(slice))) {
      const cells = [];
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cell;
      while ((cell = cellRe.exec(row[1]))) cells.push(cellValue(cell[1], cell[2]));
      parsed.push(cells);
    }
    const dates = parsed.map((cells) => cells[0]).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '')).sort();
    if (dates.length) {
      const last = dates[dates.length - 1];
      cutoff = new Date(Date.parse(`${last}T00:00:00Z`) - keepDays * 86_400_000).toISOString().slice(0, 10);
      if (dates[0] <= cutoff || from === 0) break;
    } else if (from === 0) break;
  }
  return parseMptRows(parsed.filter((cells) => !cutoff || (cells[0] ?? '') >= cutoff));
}

async function fetchText(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

async function fetchBuffer(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

const errorText = (error) => {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause && typeof error.cause === 'object' ? error.cause.code || error.cause.message : null;
  return cause ? `${error.message}（${cause}）` : error.message;
};

/** 网络偶尔抖一下：失败了等一会儿再试一次 */
async function withRetry(task, waitMs) {
  try {
    return await task();
  } catch {
    await new Promise((resolve) => { setTimeout(resolve, waitMs); });
    return task();
  }
}

/** 抓一遍全部数据；某个序列失败就沿用上一份，错误记下来 */
export async function refreshFedWatch({ fetchImpl = fetch, previous = null, now = () => new Date(), retryWaitMs = 3_000 } = {}) {
  const series = { ...(previous?.series ?? {}) };
  const errors = [];
  const ids = Object.keys(FRED_SERIES);
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.all(ids.slice(i, i + 4).map(async (id) => {
      try {
        const rows = parseFredCsv(await withRetry(() => fetchText(fetchImpl, fredUrl(id, FRED_SERIES[id])), retryWaitMs));
        if (!rows.length) throw new Error('没有数据');
        series[id] = rows;
      } catch (error) {
        errors.push(`FRED ${id}：${errorText(error)}`);
      }
    }));
  }
  let mpt = previous?.mpt ?? null;
  try {
    mpt = parseMptWorkbook(await withRetry(() => fetchBuffer(fetchImpl, MPT_URL), retryWaitMs)) ?? mpt;
  } catch (error) {
    errors.push(`亚特兰大联储：${errorText(error)}`);
  }
  return { fetchedAt: now().toISOString(), series, mpt, errors };
}

async function readCache(root) {
  try {
    return JSON.parse(await readFile(join(root, FED_WATCH_FILE), 'utf8'));
  } catch {
    return null;
  }
}

async function writeCache(root, value) {
  await mkdir(root, { recursive: true });
  const target = join(root, FED_WATCH_FILE);
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(value));
  await rename(temp, target);
}

export function createFedWatchRoute({ root, sendJson, fetchImpl = fetch, now = () => new Date(), retryWaitMs = 3_000 }) {
  let cache = null;
  let lastAttempt = 0;
  let inflight = null;
  const stale = (value) => !value || +now() - Date.parse(value.fetchedAt) > FED_WATCH_TTL_MS
    || (value.errors?.length > 0 && +now() - lastAttempt > FAILED_RETRY_MS);
  async function load() {
    if (!cache) cache = await readCache(root);
    if (!stale(cache)) return cache;
    if (cache && +now() - lastAttempt < FAILED_RETRY_MS) return cache;
    if (!inflight) {
      lastAttempt = +now();
      inflight = refreshFedWatch({ fetchImpl, previous: cache, now, retryWaitMs })
        .then(async (value) => {
          // 全部失败就别覆盖旧数据
          if (!Object.keys(value.series).length && !value.mpt) throw new Error(value.errors.join('；') || '取不到数据');
          cache = value;
          await writeCache(root, value).catch(() => {});
          return value;
        })
        .finally(() => { inflight = null; });
    }
    // 有旧数据就先给旧的，后台刷新；没有才等
    if (cache) {
      inflight.catch(() => {});
      return cache;
    }
    return inflight;
  }
  return async function handleFedWatchRoute(url, req, res) {
    if (url.pathname !== '/api/portfolio/fed') return false;
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: { code: 'method_not_allowed', message: '美联储数据只读' } });
      return true;
    }
    try {
      sendJson(res, 200, { fed: await load() });
    } catch (error) {
      sendJson(res, 200, { fed: cache, error: error instanceof Error ? error.message : '美联储数据取不到' });
    }
    return true;
  }
}
