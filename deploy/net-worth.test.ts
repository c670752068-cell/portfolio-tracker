import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNetWorthRoute, emptyNetWorth, NET_WORTH_FILE, normalizeNetWorth, replaceNetWorth } from './net-worth.mjs';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const validItem = { id: 'a1', kind: 'asset', category: 'gold', name: '金条', amount: 1000, currency: 'CNY' };

describe('资产总值存储', () => {
  it('整份替换，版本号 +1；金额没变的行保留原来的更新时间', () => {
    const first = replaceNetWorth(emptyNetWorth(), { items: [validItem], profile: {} }, new Date('2026-12-01T00:00:00Z'));
    expect(first.revision).toBe(1);
    const second = replaceNetWorth(first, { items: [{ ...validItem, name: '改名' }], profile: {} }, new Date('2026-12-03T00:00:00Z'));
    expect(second.items[0].updated_at).toBe('2026-12-01T00:00:00.000Z');
    const third = replaceNetWorth(second, { items: [{ ...validItem, amount: 2000 }], profile: {} }, new Date('2026-12-04T00:00:00Z'));
    expect(third.items[0].updated_at).toBe('2026-12-04T00:00:00.000Z');
  });

  it('拒绝负数金额、不认识的类别、加起来不是 100% 的目标', () => {
    expect(() => replaceNetWorth(emptyNetWorth(), { items: [{ ...validItem, amount: -1 }] })).toThrow('金额');
    expect(() => replaceNetWorth(emptyNetWorth(), { items: [{ ...validItem, category: 'mortgage' }] })).toThrow('类别');
    expect(() => replaceNetWorth(emptyNetWorth(), { items: [], profile: { targets: { stock: 90, cash: 20, gold: 0, other: 0 } } })).toThrow('100%');
  });

  it('资产行不存利率和月供', () => {
    const next = replaceNetWorth(emptyNetWorth(), { items: [{ ...validItem, rate_pct: 5, monthly_payment: 100 }] });
    expect(next.items[0].rate_pct).toBeNull();
    expect(next.items[0].monthly_payment).toBeNull();
  });

  it('读盘时坏行丢掉，不让整页打不开', () => {
    const store = normalizeNetWorth({ revision: 3, items: [validItem, { kind: 'asset', category: 'nope' }] });
    expect(store.revision).toBe(3);
    expect(store.items).toHaveLength(1);
  });
});

describe('资产总值接口', () => {
  async function setup() {
    const root = await mkdtemp(join(tmpdir(), 'net-worth-'));
    roots.push(root);
    const sent: { status: number; body: { netWorth?: { revision?: number } } }[] = [];
    const handle = createNetWorthRoute({
      root,
      sendJson: (_res: unknown, status: number, body: unknown) => { sent.push({ status, body: body as { netWorth?: { revision?: number } } }); },
      readBody: async (req: { body: string }) => Buffer.from(req.body),
      now: () => new Date('2026-12-03T00:00:00Z'),
    });
    const request = (method: string, body = '', headers: Record<string, string> = {}) => ({
      method,
      body,
      headers: { host: 'example.test', 'x-decision-log': '1', 'content-type': 'application/json', ...headers },
    });
    return { root, sent, handle, request };
  }
  const url = new URL('https://example.test/api/portfolio/net-worth');

  it('GET 空表，PUT 带对版本号才写盘', async () => {
    const { root, sent, handle, request } = await setup();
    await handle(url, request('GET'), {});
    expect(sent[0].body.netWorth?.revision).toBe(0);
    await handle(url, request('PUT', JSON.stringify({ revision: 0, items: [validItem] })), {});
    expect(sent[1].status).toBe(200);
    expect(JSON.parse(await readFile(join(root, NET_WORTH_FILE), 'utf8')).items).toHaveLength(1);
    await handle(url, request('PUT', JSON.stringify({ revision: 0, items: [] })), {});
    expect(sent[2].status).toBe(409);
  });

  it('跨站请求和缺自定义头的写入被拒绝', async () => {
    const { sent, handle, request } = await setup();
    await handle(url, request('PUT', JSON.stringify({ revision: 0, items: [] }), { origin: 'https://evil.example' }), {});
    expect(sent[0].status).toBe(403);
    await handle(url, request('PUT', JSON.stringify({ revision: 0, items: [] }), { 'x-decision-log': '' }), {});
    expect(sent[1].status).toBe(403);
  });

  it('别的路径不接', async () => {
    const { handle, request } = await setup();
    expect(await handle(new URL('https://example.test/api/portfolio/other'), request('GET'), {})).toBe(false);
  });
});
