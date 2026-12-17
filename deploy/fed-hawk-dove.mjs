// 美联储鹰鸽指数（用户 2026-12-17 要求，参照 driven.ai 的鹰鸽看板）：数据来自宏观边际 MacroMargin 的公开接口
//   https://ocmacro.com/data/fed-hawk-dove.json（官方写明「免费开放，可跨域读取」，引用注明出处：宏观边际）。
// 服务器 3 小时取一次，存一份缓存；取不到就继续给旧的，失败后 15 分钟内不重试。只留看板要用的字段。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const HAWK_DOVE_URL = 'https://ocmacro.com/data/fed-hawk-dove.json';
export const HAWK_DOVE_FILE = 'fed-hawk-dove.json';
export const HAWK_DOVE_TTL_MS = 3 * 60 * 60_000;
const FAILED_RETRY_MS = 15 * 60_000;
const TIMEOUT_MS = 30_000;
const SCHEMA = 'macromargin.fed-hawk-dove/v1';
const NUMBER_FIELDS = ['index', 'dispersion', 'flow', 'fomcMeeting', 'decisionBp', 'officialRiskBalance', 'sepRiskBalance'];
const DECISIONS = new Set(['hike', 'cut', 'hold']);

/** 接口原样 → 只留需要的字段；格式不对返回 null */
export function slimHawkDove(raw) {
  if (!raw || raw.schema !== SCHEMA || !Array.isArray(raw.series) || !raw.series.length) return null;
  const series = [];
  for (const row of raw.series) {
    if (!row || typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    const out = { date: row.date };
    for (const key of NUMBER_FIELDS) {
      if (typeof row[key] === 'number' && Number.isFinite(row[key])) out[key] = row[key];
    }
    if (DECISIONS.has(row.decision)) out.decision = row.decision;
    if (Object.keys(out).length > 1) series.push(out);
  }
  if (!series.some((row) => typeof row.index === 'number')) return null;
  series.sort((a, b) => a.date.localeCompare(b.date));
  const latest = raw.latest && typeof raw.latest === 'object' ? raw.latest : {};
  const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  const meeting = latest.lastMeeting && typeof latest.lastMeeting.date === 'string' && num(latest.lastMeeting.index) !== null
    ? { date: latest.lastMeeting.date, index: latest.lastMeeting.index } : null;
  return {
    asOf: typeof raw.asOf === 'string' ? raw.asOf : series[series.length - 1].date,
    nextMeeting: typeof latest.nextMeeting === 'string' ? latest.nextMeeting : null,
    // 官方的「上次会议读数」和「较上次会议」：会议读数取会前那一刻，和当天收盘后的读数可能差一点
    latest: typeof latest.date === 'string' && num(latest.index) !== null
      ? { date: latest.date, index: latest.index, changeSinceLastMeeting: num(latest.changeSinceLastMeeting), lastMeeting: meeting }
      : null,
    page: typeof raw.links?.page === 'string' ? raw.links.page : 'https://ocmacro.com/dashboard/fed',
    attribution: '数据来源：宏观边际 MacroMargin（ocmacro.com）',
    series,
  };
}

async function readCache(root) {
  try {
    return JSON.parse(await readFile(join(root, HAWK_DOVE_FILE), 'utf8'));
  } catch {
    return null;
  }
}

async function writeCache(root, value) {
  await mkdir(root, { recursive: true });
  const target = join(root, HAWK_DOVE_FILE);
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(value));
  await rename(temp, target);
}

export function createFedHawkDoveRoute({ root, sendJson, fetchImpl = fetch, now = () => new Date() }) {
  let cache = null;
  let lastAttempt = 0;
  let lastError = '';
  let inflight = null;
  // 旧版缓存（没有 latest 字段）也当过期
  const stale = (value) => !value || !('latest' in value) || +now() - Date.parse(value.fetchedAt) > HAWK_DOVE_TTL_MS;
  async function refresh() {
    const response = await fetchImpl(HAWK_DOVE_URL, {
      headers: { accept: 'application/json', 'user-agent': 'portfolio-tracker (personal dashboard)' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`宏观边际 HTTP ${response.status}`);
    const slim = slimHawkDove(await response.json());
    if (!slim) throw new Error('宏观边际数据格式变了');
    return { ...slim, fetchedAt: now().toISOString() };
  }
  async function load() {
    if (!cache) cache = await readCache(root);
    if (!stale(cache) || +now() - lastAttempt < FAILED_RETRY_MS) {
      if (cache) return cache;
    }
    if (!inflight) {
      lastAttempt = +now();
      inflight = refresh()
        .then(async (value) => {
          cache = value;
          lastError = '';
          await writeCache(root, value).catch(() => {});
          return value;
        })
        .catch((error) => {
          lastError = error instanceof Error ? error.message : '取不到';
          if (cache) return cache;
          throw error;
        })
        .finally(() => { inflight = null; });
    }
    // 有旧数据先给旧的，后台刷新
    if (cache) {
      inflight.catch(() => {});
      return cache;
    }
    return inflight;
  }
  async function handleFedHawkDoveRoute(url, req, res) {
    if (url.pathname !== '/api/portfolio/fed-hawk-dove') return false;
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: { code: 'method_not_allowed', message: '鹰鸽指数只读' } });
      return true;
    }
    try {
      const value = await load();
      sendJson(res, 200, { hawkDove: value, error: lastError || undefined });
    } catch (error) {
      sendJson(res, 200, { hawkDove: cache, error: error instanceof Error ? error.message : '鹰鸽指数取不到' });
    }
    return true;
  }
  handleFedHawkDoveRoute.load = load;
  handleFedHawkDoveRoute.settled = () => (inflight ? inflight.then(() => {}, () => {}) : Promise.resolve());
  return handleFedHawkDoveRoute;
}
