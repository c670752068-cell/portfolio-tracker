// 美联储观察（2026-12-05 用户要求）：利率预期、通胀拆解、就业 / 信用（判断降息是预防型还是衰退型）。
// 数据都是公开免费的：
//   · FRED（圣路易斯联储）：国债收益率、政策利率区间、油价、标普 500、CPI 各分项、失业率、萨姆规则、失业金申请、高收益债利差；
//   · 亚特兰大联储 Market Probability Tracker（由 CME 3 个月 SOFR 期权推算）：市场押注每个季度的利率、加息 / 降息概率；
//   · 美联储官网议息会议日程（只取日期和是否带点阵图）；
//   · 契机日历（2026-12-06）：几家大公司过去的财报日（SEC 8-K 第 2.02 项的提交日）+ 近两年日收盘（Yahoo），
//     下次财报日、事件前涨了多少都在前端算。
// 这里只负责抓数和缓存（6 小时），信号怎么算在前端 src/fedWatch.ts（方便测试、改规则）。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

export const FED_WATCH_FILE = 'fed-watch.json';
// FRED 的 fredgraph.csv（网页下载链接）2026-12 起会把浏览器样子的请求挂起不回，脚本拿不到数据。
// 正规做法是 FRED 官方 API（免费申请 key）：有 key 就走 API，没有才退回网页下载链接。key 放服务器这个文件里，不进代码、不进 git。
export const FRED_API_KEY_FILE = '/opt/portfolio-tracker-data/secrets/fred-api-key';
const fredApiUrl = (id, start, key) => `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(id)}&observation_start=${start}&file_type=json&api_key=${encodeURIComponent(key)}`;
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
  // 「高位」用纳指 100 判断（回测也是纳指），押注历史最早那天也要往前看一年的最高点
  NASDAQ100: '2024-01-01',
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
export const FOMC_CALENDAR_URL = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm';

/** 契机日历里盯的财报：能带动大盘的几家（SEC 公司编号写死，省得每次下载 1MB 的对照表） */
export const EARNINGS_COMPANIES = {
  NVDA: { name: '英伟达', cik: '0001045810' },
  AVGO: { name: '博通', cik: '0001730168' },
  AAPL: { name: '苹果', cik: '0000320193' },
  MSFT: { name: '微软', cik: '0000789019' },
  GOOGL: { name: '谷歌', cik: '0001652044' },
  AMZN: { name: '亚马逊', cik: '0001018724' },
  META: { name: 'Meta', cik: '0001326801' },
  TSLA: { name: '特斯拉', cik: '0001318605' },
};
// SEC 要求自动程序带一个能认出来的 User-Agent，泛泛的浏览器 UA 会被挡
const SEC_USER_AGENT = 'portfolio-tracker-research/1.0 (research script)';
const secSubmissionsUrl = (cik) => `https://data.sec.gov/submissions/CIK${cik}.json`;
const yahooChartUrl = (symbol) => `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2y&interval=1d`;

const DAY_MS = 86_400_000;
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const monthNumber = (text) => MONTHS[String(text).trim().slice(0, 3).toLowerCase()] ?? null;
const isoDate = (year, month, day) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/**
 * 官网日程页 → [{ start, end, sep }]（按结束日排序）。
 * 月份可能是「Oct/Nov」、日期「31-1」（跨月）；带 * 的是有点阵图的会；「notation vote」那种书面表决不算会议。
 */
export function parseFomcCalendar(html) {
  const meetings = [];
  const headings = [...String(html).matchAll(/>(\d{4}) FOMC Meetings</g)];
  headings.forEach((heading, index) => {
    const year = Number(heading[1]);
    const block = String(html).slice(heading.index, headings[index + 1]?.index ?? undefined);
    for (const match of block.matchAll(/fomc-meeting__month[^>]*>\s*<strong>([^<]+)<\/strong>[\s\S]*?fomc-meeting__date[^>]*>([^<]+)</g)) {
      const months = match[1].split('/').map(monthNumber);
      const date = match[2].trim().match(/^(\d{1,2})(?:-(\d{1,2}))?(\*)?$/);
      if (!date || months.some((month) => month === null)) continue;
      const firstDay = Number(date[1]);
      const lastDay = Number(date[2] ?? date[1]);
      const startMonth = months[0];
      const endMonth = months.length > 1 ? months[1] : lastDay < firstDay ? startMonth + 1 : startMonth;
      meetings.push({ start: isoDate(year, startMonth, firstDay), end: isoDate(year + (endMonth > 12 ? 1 : 0), ((endMonth - 1) % 12) + 1, lastDay), sep: Boolean(date[3]) });
    }
  });
  return meetings.sort((a, b) => a.end.localeCompare(b.end));
}

/**
 * SEC 提交记录 → 财报日（8-K 里带 2.02「经营业绩」的提交日，通常就是发财报当天）。
 * 45 天内的几份算同一季、取最后一份：特斯拉季初发交付量也走 2.02，真财报在半个多月后。
 */
export function parseEarningsFilings(submissions, { keep = 12 } = {}) {
  const recent = submissions?.filings?.recent;
  if (!recent?.form) return [];
  const dates = recent.form
    .map((form, i) => (form === '8-K' && String(recent.items?.[i] ?? '').split(',').includes('2.02') ? recent.filingDate?.[i] : null))
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date ?? ''))
    .sort();
  const out = [];
  for (const date of dates) {
    const last = out[out.length - 1];
    if (last && Date.parse(date) - Date.parse(last) < 45 * DAY_MS) out[out.length - 1] = date;
    else out.push(date);
  }
  return out.slice(-keep);
}

/** Yahoo 日线 → [[YYYY-MM-DD, 复权收盘]]（复权价，拆股不会变成假暴跌） */
export function parseYahooCloses(body) {
  const result = body?.chart?.result?.[0];
  const stamps = result?.timestamp ?? [];
  const closes = result?.indicators?.adjclose?.[0]?.adjclose ?? result?.indicators?.quote?.[0]?.close ?? [];
  const rows = [];
  stamps.forEach((stamp, i) => {
    const value = closes[i];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) rows.push([new Date(stamp * 1000).toISOString().slice(0, 10), Math.round(value * 100) / 100]);
  });
  return rows;
}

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

/** FRED 官方 API 的 JSON → 和 parseFredCsv 一样的 [日期, 数值]；缺值是 "." */
export function parseFredApi(body) {
  const rows = [];
  for (const item of Array.isArray(body?.observations) ? body.observations : []) {
    const value = Number(item?.value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(item?.date || '') && item.value !== '.' && item.value !== '' && Number.isFinite(value)) rows.push([item.date, value]);
  }
  return rows;
}

/** 读服务器上的 FRED key；没有或格式不对返回 null（FRED key 是 32 位小写字母数字） */
export async function readFredApiKey(file = FRED_API_KEY_FILE) {
  try {
    const key = (await readFile(file, 'utf8')).trim();
    return /^[a-z0-9]{32}$/.test(key) ? key : null;
  } catch {
    return null;
  }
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

const isoPlusDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * 「固定期限」的押注：今天起 months 个月后那一刻，市场押的利率比现在的政策利率中值高多少（基点）。
 * 每个 3 个月窗口的均值放在窗口中点（开始日 + 45 天），中间线性插值；超出最后一个窗口返回 null。
 * 用它画历史线：合约窗口每个季度换一次，直接比窗口会跳，固定期限才连得起来。
 */
export function horizonExpectation(windows, date, midBp, months) {
  const points = windows
    .filter((w) => Number.isFinite(w.mean))
    .map((w) => [Date.parse(`${isoPlusDays(w.start, 45)}T00:00:00Z`), w.mean])
    .sort((a, b) => a[0] - b[0]);
  if (!points.length || !Number.isFinite(midBp)) return null;
  const target = Date.parse(`${date}T00:00:00Z`) + Math.round(months * 30.44) * DAY_MS;
  if (target <= points[0][0]) return points[0][1] - midBp;
  for (let i = 1; i < points.length; i += 1) {
    const [a, va] = points[i - 1];
    const [b, vb] = points[i];
    if (target <= b) return va + ((vb - va) * (target - a)) / (b - a) - midBp;
  }
  return null;
}

const round1 = (value) => (value === null ? null : Math.round(value * 10) / 10);

/**
 * 亚特兰大联储的 DATA 表是长表：date / reference_start / target_range / field / value。
 *   · latest / weekAgo / monthAgo：三天的「每个季度窗口」均值、25/75 分位、降息 / 加息概率；
 *   · history：每天 3 / 6 / 12 个月后押的利率比政策利率高多少（基点），看预期怎么变。
 */
export function parseMptRows(rows, { weekDays = 7, monthDays = 30, historyDays = 520 } = {}) {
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
  const historyFrom = isoPlusDays(latest, -historyDays);
  const history = dates.filter((date) => date >= historyFrom).map((date) => {
    const day = byDate.get(date);
    const midBp = day.target ? (day.target[0] + day.target[1]) / 2 : NaN;
    const windows = [...day.horizons.values()];
    return {
      date,
      midBp: Number.isFinite(midBp) ? midBp : null,
      e3: round1(horizonExpectation(windows, date, midBp, 3)),
      e6: round1(horizonExpectation(windows, date, midBp, 6)),
      e12: round1(horizonExpectation(windows, date, midBp, 12)),
    };
  }).filter((point) => point.midBp !== null);
  return { latest: snapshot(latest), weekAgo: snapshot(before(weekDays)), monthAgo: snapshot(before(monthDays)), history };
}

/**
 * 读 xlsx 的 DATA 表（全表 30 多万行、解压后几十 MB，按日期从旧到新排）。
 * 服务器的 Node 堆只有 96MB（2026-12-06 一次把整张表转成字符串，网关内存爆了反复重启）：
 * 所以表一直留在 Buffer 里（不占堆），从尾巴往前每次只把 512KB 转成字符串，只留用得上的行——
 *   · 最近 fullDays 天：均值、25/75 分位、降息 / 加息概率（画表格）；
 *   · 更早到 keepDays 天：只留均值（画历史线）。
 */
export function parseMptWorkbook(buffer, { keepDays = 530, fullDays = 45, chunkBytes = 512 * 1024 } = {}) {
  const entries = readZipEntries(buffer, (name) => name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels'
    || name === 'xl/sharedStrings.xml' || name.startsWith('xl/worksheets/sheet'));
  const strings = sharedStrings(entries.get('xl/sharedStrings.xml')?.toString('utf8') ?? '');
  const sheet = entries.get(sheetPath(entries, 'DATA'));
  if (!sheet?.length) throw new Error('DATA 表是空的');
  const cellValue = (attrs, inner) => {
    const raw = inner?.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? inner?.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1];
    if (raw === undefined) return null;
    return /\bt="s"/.test(attrs) ? strings[Number(raw)] : unescapeXml(raw);
  };
  const kept = [];
  let latest = null;
  let fullFrom = null;
  let keepFrom = null;
  let end = sheet.lastIndexOf('</row>');
  if (end < 0) return null;
  end += '</row>'.length;
  let done = false;
  while (!done && end > 0) {
    const from = Math.max(0, end - chunkBytes);
    let rowStart = sheet.indexOf('<row ', from);
    if (rowStart < 0 || rowStart >= end) rowStart = from === 0 ? 0 : sheet.lastIndexOf('<row ', end - 1);
    if (rowStart < 0) break;
    const text = sheet.toString('utf8', rowStart, end);
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    const rows = [];
    let row;
    while ((row = rowRe.exec(text))) {
      const cells = [];
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cell;
      while ((cell = cellRe.exec(row[1]))) cells.push(cellValue(cell[1], cell[2]));
      rows.push(cells);
    }
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const cells = rows[i];
      const date = cells[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) continue;
      if (!latest) {
        latest = date;
        fullFrom = isoPlusDays(latest, -fullDays);
        keepFrom = isoPlusDays(latest, -keepDays);
      }
      if (date < keepFrom) { done = true; break; }
      const field = cells[3];
      if (!MPT_FIELDS[field]) continue;
      if (date < fullFrom && field !== 'Rate: mean') continue;
      kept.push(cells.slice(0, 5));
    }
    end = rowStart;
  }
  kept.reverse();
  return parseMptRows(kept, { historyDays: keepDays - 10 });
}

async function fetchText(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

async function fetchJson(fetchImpl, url, userAgent = USER_AGENT) {
  const response = await fetchImpl(url, { headers: { 'user-agent': userAgent }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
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
export async function refreshFedWatch({ fetchImpl = fetch, previous = null, now = () => new Date(), retryWaitMs = 3_000, fredApiKey = null } = {}) {
  const series = { ...(previous?.series ?? {}) };
  const errors = [];
  const ids = Object.keys(FRED_SERIES);
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.all(ids.slice(i, i + 4).map(async (id) => {
      try {
        const rows = fredApiKey
          ? parseFredApi(await withRetry(() => fetchJson(fetchImpl, fredApiUrl(id, FRED_SERIES[id], fredApiKey)), retryWaitMs))
          : parseFredCsv(await withRetry(() => fetchText(fetchImpl, fredUrl(id, FRED_SERIES[id])), retryWaitMs));
        if (!rows.length) throw new Error('没有数据');
        series[id] = rows;
      } catch (error) {
        errors.push(`FRED ${id}：${errorText(error)}`);
      }
    }));
  }
  if (!fredApiKey && ids.every((id) => errors.some((text) => text.startsWith(`FRED ${id}：`)))) {
    errors.push('FRED 网页下载链接被挡了，需要在服务器配置 FRED 免费 API key');
  }
  let mpt = previous?.mpt ?? null;
  try {
    mpt = parseMptWorkbook(await withRetry(() => fetchBuffer(fetchImpl, MPT_URL), retryWaitMs)) ?? mpt;
  } catch (error) {
    errors.push(`亚特兰大联储：${errorText(error)}`);
  }
  let fomc = previous?.fomc ?? null;
  try {
    const meetings = parseFomcCalendar(await withRetry(() => fetchText(fetchImpl, FOMC_CALENDAR_URL), retryWaitMs));
    if (!meetings.length) throw new Error('日程页没解析出会议');
    fomc = meetings;
  } catch (error) {
    errors.push(`美联储日程：${errorText(error)}`);
  }
  // 一家一家抓（SEC 限速 10 次 / 秒，6 小时才抓一轮，不着急）；某家失败就沿用上一份
  const earnings = { ...(previous?.earnings ?? {}) };
  for (const [symbol, company] of Object.entries(EARNINGS_COMPANIES)) {
    try {
      const dates = parseEarningsFilings(await withRetry(() => fetchJson(fetchImpl, secSubmissionsUrl(company.cik), SEC_USER_AGENT), retryWaitMs));
      const closes = parseYahooCloses(await withRetry(() => fetchJson(fetchImpl, yahooChartUrl(symbol)), retryWaitMs));
      if (!dates.length || !closes.length) throw new Error('没有数据');
      earnings[symbol] = { name: company.name, dates, closes };
    } catch (error) {
      errors.push(`${company.name}财报：${errorText(error)}`);
    }
  }
  return { fetchedAt: now().toISOString(), series, mpt, fomc, earnings, errors };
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

export function createFedWatchRoute({ root, sendJson, fetchImpl = fetch, now = () => new Date(), retryWaitMs = 3_000, readFredKey = readFredApiKey }) {
  let cache = null;
  let lastAttempt = 0;
  let inflight = null;
  // 缓存缺序列、缺押注历史或缺会议日程（例如新加了字段、上次没抓到）也算过期；失败后 15 分钟内不重试
  const incomplete = (value) => !value.mpt?.history || !value.fomc?.length
    || Object.keys(EARNINGS_COMPANIES).some((symbol) => !value.earnings?.[symbol]?.closes?.length) || Object.keys(FRED_SERIES).some((id) => !value.series?.[id]?.length);
  const stale = (value) => !value || +now() - Date.parse(value.fetchedAt) > FED_WATCH_TTL_MS
    || ((value.errors?.length > 0 || incomplete(value)) && +now() - lastAttempt > FAILED_RETRY_MS);
  async function load() {
    if (!cache) cache = await readCache(root);
    if (!stale(cache)) return cache;
    if (cache && +now() - lastAttempt < FAILED_RETRY_MS) return cache;
    if (!inflight) {
      lastAttempt = +now();
      inflight = readFredKey().catch(() => null)
        .then((fredApiKey) => refreshFedWatch({ fetchImpl, previous: cache, now, retryWaitMs, fredApiKey }))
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
  async function handleFedWatchRoute(url, req, res) {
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
  /** 服务器定时任务（转鸽提醒）直接读同一份缓存；过期了会顺手在后台刷新 */
  handleFedWatchRoute.load = load;
  /** 等后台刷新（含写缓存文件）结束；测试用 */
  handleFedWatchRoute.settled = () => (inflight ? inflight.then(() => {}, () => {}) : Promise.resolve());
  return handleFedWatchRoute;
}
