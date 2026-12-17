import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HAWK_DOVE_TTL_MS, createFedHawkDoveRoute, slimHawkDove } from './fed-hawk-dove.mjs';

// 全部是假数据
const raw = () => ({
  schema: 'macromargin.fed-hawk-dove/v1',
  asOf: '2026-01-10',
  latest: { nextMeeting: '2026-01-28' },
  links: { page: 'https://example.test/fed' },
  series: [
    { date: '2026-01-02', index: 1.5, dispersion: 1.2, basis: 'speech', fomcMeeting: 1.1, decision: 'hike', decisionBp: 25 },
    { date: '2026-01-01', index: 1.2, flow: 'bad', junk: 1 },
    { date: 'oops', index: 9 },
    { date: '2026-01-05', flow: 1.4, officialRiskBalance: 0.8, decision: 'weird' },
  ],
});

describe('鹰鸽指数：接口瘦身', () => {
  it('只留要用的字段、按日期排好、丢掉坏行', () => {
    const slim = slimHawkDove(raw())!;
    expect(slim.series).toEqual([
      { date: '2026-01-01', index: 1.2 },
      { date: '2026-01-02', index: 1.5, dispersion: 1.2, fomcMeeting: 1.1, decision: 'hike', decisionBp: 25 },
      { date: '2026-01-05', flow: 1.4, officialRiskBalance: 0.8 },
    ]);
    expect(slim).toMatchObject({ asOf: '2026-01-10', nextMeeting: '2026-01-28', page: 'https://example.test/fed' });
  });
  it('带上官方的最新读数和上次会议读数', () => {
    const slim = slimHawkDove({ ...raw(), latest: { date: '2026-01-05', index: 1.4, changeSinceLastMeeting: -0.1, lastMeeting: { date: '2026-01-02', index: 1.5 }, nextMeeting: '2026-01-28' } })!;
    expect(slim.latest).toEqual({ date: '2026-01-05', index: 1.4, changeSinceLastMeeting: -0.1, lastMeeting: { date: '2026-01-02', index: 1.5 } });
    expect(slimHawkDove(raw())!.latest).toBeNull();
  });
  it('格式不对返回 null', () => {
    expect(slimHawkDove({ ...raw(), schema: 'other' })).toBeNull();
    expect(slimHawkDove({ ...raw(), series: [] })).toBeNull();
  });
});

describe('鹰鸽指数：服务器缓存', () => {
  const dirs: string[] = [];
  afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

  async function setup(respond: () => Response) {
    const root = await mkdtemp(join(tmpdir(), 'hawk-dove-'));
    dirs.push(root);
    let clock = new Date('2026-01-10T00:00:00Z');
    let calls = 0;
    const sent: { status: number; body: { hawkDove: { series: unknown[] } | null; error?: string } }[] = [];
    const handle = createFedHawkDoveRoute({
      root,
      sendJson: (_res: unknown, status: number, body: unknown) => { sent.push({ status, body: body as (typeof sent)[number]['body'] }); },
      fetchImpl: (async () => { calls += 1; return respond(); }) as unknown as typeof fetch,
      now: () => clock,
    });
    const get = () => handle(new URL('https://x/api/portfolio/fed-hawk-dove'), { method: 'GET' }, {});
    return { handle, get, sent, calls: () => calls, tick: (ms: number) => { clock = new Date(+clock + ms); } };
  }

  it('第一次去取，3 小时内用缓存', async () => {
    const { handle, get, sent, calls, tick } = await setup(() => Response.json(raw()));
    await get();
    expect(sent[0].body.hawkDove?.series).toHaveLength(3);
    await get();
    expect(calls()).toBe(1);
    tick(HAWK_DOVE_TTL_MS + 1);
    await get();
    await handle.settled();
    expect(calls()).toBe(2);
  });
  it('取不到就继续给旧的', async () => {
    let ok = true;
    const { handle, get, sent, tick } = await setup(() => (ok ? Response.json(raw()) : new Response('down', { status: 503 })));
    await get();
    ok = false;
    tick(HAWK_DOVE_TTL_MS + 1);
    await get();
    await handle.settled();
    expect(sent[1].body.hawkDove?.series).toHaveLength(3);
  });
  it('一开始就取不到：返回 null 和原因', async () => {
    const { get, sent } = await setup(() => new Response('down', { status: 503 }));
    await get();
    expect(sent[0].body.hawkDove).toBeNull();
    expect(sent[0].body.error).toContain('503');
  });
});
