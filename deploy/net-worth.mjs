// 资产总值：用户自己填的券商以外的资产（现金、黄金、房、车……）和负债（房贷、车贷……），
// 外加月支出、月收入、目标配置。股票账户不在这里存——它跟着 IBKR 同步自动变。
// 分析（巴菲特 / 芒格规则）在前端 src/netWorth.ts 里算，这里只负责存。
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sameSiteWrite } from './decision-log.mjs';

export const NET_WORTH_FILE = 'net-worth.json';
export const NET_WORTH_ITEM_LIMIT = 100;

export const ASSET_CATEGORIES = ['cash', 'gold', 'property', 'vehicle', 'investment', 'other_asset'];
export const LIABILITY_CATEGORIES = ['mortgage', 'car_loan', 'consumer', 'other_debt'];
export const NET_WORTH_CURRENCIES = ['USD', 'CNY', 'HKD'];
export const TARGET_KEYS = ['stock', 'cash', 'gold', 'other'];
export const DEFAULT_TARGETS = { stock: 60, cash: 25, gold: 10, other: 5 };

function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function fail(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function money(value, label, { allowEmpty = false } = {}) {
  if (allowEmpty && (value === null || value === undefined || value === '')) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1e12) throw fail(`${label}要填 0 以上的数字`);
  return Math.round(number * 100) / 100;
}

function text(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
}

export function emptyNetWorth() {
  return {
    version: 1,
    revision: 0,
    updated_at: null,
    items: [],
    profile: { monthly_expense: null, monthly_income: null, currency: 'CNY', targets: { ...DEFAULT_TARGETS } },
  };
}

function normalizeItem(raw, now) {
  const item = record(raw);
  const kind = item.kind === 'liability' ? 'liability' : item.kind === 'asset' ? 'asset' : null;
  if (!kind) throw fail('每一行要说明是资产还是负债');
  const categories = kind === 'asset' ? ASSET_CATEGORIES : LIABILITY_CATEGORIES;
  if (!categories.includes(item.category)) throw fail('类别不认识');
  const currency = NET_WORTH_CURRENCIES.includes(item.currency) ? item.currency : null;
  if (!currency) throw fail('币种只支持 USD / CNY / HKD');
  const id = /^[A-Za-z0-9_-]{1,64}$/.test(String(item.id || '')) ? String(item.id) : `nw_${randomBytes(6).toString('hex')}`;
  const rate = item.rate_pct === null || item.rate_pct === undefined || item.rate_pct === '' ? null : Number(item.rate_pct);
  if (rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 100)) throw fail('年利率要在 0–100% 之间');
  return {
    id,
    kind,
    category: item.category,
    name: text(item.name, 40),
    amount: money(item.amount, '金额'),
    currency,
    rate_pct: kind === 'liability' && rate !== null ? Math.round(rate * 1000) / 1000 : null,
    monthly_payment: kind === 'liability' ? money(item.monthly_payment, '月供', { allowEmpty: true }) : null,
    updated_at: typeof item.updated_at === 'string' && !Number.isNaN(Date.parse(item.updated_at)) ? item.updated_at : now.toISOString(),
  };
}

function normalizeProfile(raw) {
  const profile = record(raw);
  const targetsInput = record(profile.targets);
  const targets = {};
  for (const key of TARGET_KEYS) {
    const value = targetsInput[key] === undefined ? DEFAULT_TARGETS[key] : Number(targetsInput[key]);
    if (!Number.isFinite(value) || value < 0 || value > 100) throw fail('目标配置要在 0–100% 之间');
    targets[key] = Math.round(value * 10) / 10;
  }
  const sum = TARGET_KEYS.reduce((total, key) => total + targets[key], 0);
  if (Math.abs(sum - 100) > 0.5) throw fail(`目标配置加起来要等于 100%（现在 ${sum}%）`);
  return {
    monthly_expense: money(profile.monthly_expense, '月支出', { allowEmpty: true }),
    monthly_income: money(profile.monthly_income, '月收入', { allowEmpty: true }),
    currency: NET_WORTH_CURRENCIES.includes(profile.currency) ? profile.currency : 'CNY',
    targets,
  };
}

/** 读盘时宽松：坏行丢掉，不让整页打不开。 */
export function normalizeNetWorth(raw, now = new Date()) {
  const base = emptyNetWorth();
  const store = record(raw);
  const items = Array.isArray(store.items) ? store.items.flatMap((item) => {
    try { return [normalizeItem(item, now)]; } catch { return []; }
  }) : [];
  let profile = base.profile;
  try { profile = normalizeProfile(store.profile); } catch { /* 用默认 */ }
  return {
    version: 1,
    revision: Number.isInteger(store.revision) && store.revision >= 0 ? store.revision : 0,
    updated_at: typeof store.updated_at === 'string' ? store.updated_at : null,
    items: items.slice(0, NET_WORTH_ITEM_LIMIT),
    profile,
  };
}

/** 写入时严格：整份替换，任何一行不合法就整体拒绝，并且要带上读到的版本号。 */
export function replaceNetWorth(current, input, now = new Date()) {
  const body = record(input);
  if (!Array.isArray(body.items)) throw fail('缺少资产负债列表');
  if (body.items.length > NET_WORTH_ITEM_LIMIT) throw fail(`最多 ${NET_WORTH_ITEM_LIMIT} 行`);
  const previous = new Map(current.items.map((item) => [item.id, item]));
  const items = body.items.map((raw) => {
    const item = normalizeItem({ ...record(raw), updated_at: undefined }, now);
    const before = previous.get(item.id);
    // 金额没变就保留原来的「更新于」，这样页面能提示哪一行很久没核对了
    const unchanged = before && before.amount === item.amount && before.currency === item.currency;
    return { ...item, updated_at: unchanged ? before.updated_at : now.toISOString() };
  });
  return {
    version: 1,
    revision: current.revision + 1,
    updated_at: now.toISOString(),
    items,
    profile: normalizeProfile(body.profile),
  };
}

export async function readNetWorth(root) {
  try {
    return normalizeNetWorth(JSON.parse(await readFile(join(root, NET_WORTH_FILE), 'utf8')));
  } catch {
    return emptyNetWorth();
  }
}

export async function writeNetWorth(root, store) {
  await mkdir(root, { recursive: true });
  const target = join(root, NET_WORTH_FILE);
  const temporary = join(root, `.${NET_WORTH_FILE}-${process.pid}-${randomBytes(4).toString('hex')}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** GET 读、PUT 整份替换。和决策日志一样没有密码（用户要求），写入只做同源校验。 */
export function createNetWorthRoute({ root, sendJson, readBody, now = () => new Date() }) {
  let queue = Promise.resolve();
  const serial = (task) => {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  };
  return async function handleNetWorthRoute(url, req, res) {
    if (url.pathname !== '/api/portfolio/net-worth') return false;
    if (req.method === 'GET') {
      sendJson(res, 200, { netWorth: await readNetWorth(root) });
      return true;
    }
    if (req.method !== 'PUT') {
      sendJson(res, 405, { error: { code: 'method_not_allowed', message: '只支持 GET / PUT' } });
      return true;
    }
    if (!sameSiteWrite(req)) {
      sendJson(res, 403, { error: { code: 'forbidden', message: '请从本网站的资产页面修改' } });
      return true;
    }
    let input;
    try {
      input = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    } catch {
      sendJson(res, 400, { error: { code: 'invalid_json', message: '请求体不是合法 JSON' } });
      return true;
    }
    await serial(async () => {
      const current = await readNetWorth(root);
      const expected = Number(record(input).revision);
      if (!Number.isFinite(expected) || expected !== current.revision) {
        sendJson(res, 409, { error: { code: 'revision_conflict', message: '资产表已在别处修改，已刷新为最新，请再改一次' }, netWorth: current });
        return;
      }
      try {
        const next = replaceNetWorth(current, input, now());
        await writeNetWorth(root, next);
        sendJson(res, 200, { netWorth: next });
      } catch (error) {
        sendJson(res, error?.status || 400, { error: { code: 'invalid_request', message: error?.message || '请求无效' } });
      }
    });
    return true;
  };
}
