import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EARNINGS_COMPANIES, FRED_SERIES, createFedWatchRoute, excelSerialDate, parseFredApi, readFredApiKey, refreshFedWatch, horizonExpectation, parseEarningsFilings, parseFomcCalendar, parseFredCsv, parseYahooCloses, parseMptRows, parseMptWorkbook, parseTargetRange, readZipEntries,
} from './fed-watch.mjs';

// 全部是假数据

/** 拼一个最小 zip（deflate），用来造假的 xlsx */
function makeZip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name);
    const data = deflateRawSync(Buffer.from(content));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

function fakeXlsx(rows: [string, number, string, string, string][]): Buffer {
  const strings: string[] = [];
  const index = (text: string) => {
    const found = strings.indexOf(text);
    if (found >= 0) return found;
    strings.push(text);
    return strings.length - 1;
  };
  const sheetRows = [['date', 'reference_start', 'target_range', 'field', 'value'], ...rows].map((row, r) => `<row r="${r + 1}">${row.map((value, c) => {
    const ref = `${'ABCDE'[c]}${r + 1}`;
    return typeof value === 'number' ? `<c r="${ref}"><v>${value}</v></c>` : `<c r="${ref}" t="s"><v>${index(value)}</v></c>`;
  }).join('')}</row>`).join('');
  return makeZip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="LICENSE" sheetId="1" r:id="rId1"/><sheet name="DATA" sheetId="3" r:id="rId3"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId3" Target="worksheets/sheet3.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<sst>${strings.map((s) => `<si><t>${s.replace(/&/g, '&amp;')}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData/></worksheet>',
    'xl/worksheets/sheet3.xml': `<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`,
  });
}

/** 仿官网日程页的结构 */
function fakeCalendar(): string {
  const meeting = (month: string, date: string) => `<div class="row fomc-meeting"><div class="fomc-meeting__month col-md-2"><strong>${month}</strong></div><div class="fomc-meeting__date col-md-10">${date}</div><div>…</div></div>`;
  return `<h4><a id="1">2027 FOMC Meetings</a></h4>${meeting('January', '26-27')}${meeting('Oct/Nov', '31-1')}`
    + `<h4><a id="2">2026 FOMC Meetings</a></h4>${meeting('December', '8-9*')}${meeting('May', '22 (notation vote)')}${meeting('Dec', '31-1')}`;
}

// 2027-03-17 的 Excel 序号
const MAR_2027 = 46463;

describe('美联储数据解析', () => {
  it('FRED CSV：跳过表头和缺值「.」', () => {
    expect(parseFredCsv('observation_date,DGS2\n2026-12-01,4.80\n2026-12-02,.\n2026-12-03,4.86\n')).toEqual([['2026-12-01', 4.8], ['2026-12-03', 4.86]]);
  });

  it('利率区间和 Excel 日期', () => {
    expect(parseTargetRange('375bps - 400bps')).toEqual([375, 400]);
    expect(parseTargetRange('乱码')).toBeNull();
    expect(excelSerialDate(MAR_2027)).toBe('2027-03-17');
  });

  it('长表 → 最新 / 一周前 / 一个月前，每个季度窗口的均值和概率', () => {
    const rows: [string, string, string, string, string][] = [];
    for (const [date, mean] of [['2026-11-01', 420], ['2026-11-25', 440], ['2026-12-03', 460]] as const) {
      rows.push([date, String(MAR_2027), '375bps - 400bps', 'Rate: mean', String(mean)]);
      rows.push([date, String(MAR_2027), '375bps - 400bps', 'Prob: hike', ' 90.5']);
      rows.push([date, String(MAR_2027), '375bps - 400bps', 'Prob: 400bps - 425bps', '10']);
    }
    const result = parseMptRows(rows);
    expect(result?.latest?.date).toBe('2026-12-03');
    expect(result?.latest?.targetBp).toEqual([375, 400]);
    expect(result?.latest?.horizons).toEqual([{ start: '2027-03-17', mean: 460, p25: null, p75: null, cut: null, hike: 90.5 }]);
    expect(result?.weekAgo?.date).toBe('2026-11-25');
    expect(result?.monthAgo?.date).toBe('2026-11-01');
  });

  it('固定期限押注：窗口均值放在窗口中点，中间线性插值，减政策利率中值', () => {
    // 窗口中点：2027-01-30（430）、2027-05-01（460）
    const windows = [{ start: '2026-12-16', mean: 430 }, { start: '2027-03-17', mean: 460 }];
    expect(horizonExpectation(windows, '2026-12-01', 387.5, 1)).toBeCloseTo(42.5);
    // 2026-12-01 + 3 个月 ≈ 2027-03-02，在两个中点之间
    const e3 = horizonExpectation(windows, '2026-12-01', 387.5, 3) as number;
    expect(e3).toBeGreaterThan(42.5);
    expect(e3).toBeLessThan(72.5);
    expect(horizonExpectation(windows, '2026-12-01', 387.5, 12)).toBeNull();
  });

  it('history：每天一行 3/6/12 个月押注', () => {
    const rows: [string, string, string, string, string][] = [
      ['2026-12-03', String(MAR_2027 - 91), '375bps - 400bps', 'Rate: mean', '430'],
      ['2026-12-03', String(MAR_2027), '375bps - 400bps', 'Rate: mean', '460'],
    ];
    const result = parseMptRows(rows);
    expect(result?.history).toHaveLength(1);
    expect(result?.history[0]).toMatchObject({ date: '2026-12-03', midBp: 387.5 });
    expect(result?.history[0].e3).toBeGreaterThan(40);
  });

  it('按小块从尾巴往前读：跨块的行不丢；很早的日子只留均值；超过 keepDays 的不读', () => {
    const rows: [string, number, string, string, string][] = [];
    const dates = ['2025-01-02', '2026-09-01', '2026-11-20', '2026-12-01', '2026-12-03'];
    for (const date of dates) {
      rows.push([date, MAR_2027, '375bps - 400bps', 'Rate: mean', '450']);
      rows.push([date, MAR_2027, '375bps - 400bps', 'Prob: hike', '80']);
      rows.push([date, MAR_2027, '375bps - 400bps', 'Prob: 400bps - 425bps', '5']);
    }
    const result = parseMptWorkbook(fakeXlsx(rows), { keepDays: 200, fullDays: 20, chunkBytes: 300 });
    expect(result?.history.map((point) => point.date)).toEqual(['2026-09-01', '2026-11-20', '2026-12-01', '2026-12-03']);
    expect(result?.latest?.horizons[0]).toMatchObject({ mean: 450, hike: 80 });
    // 一个月前落在 2026-09-01：早于 fullDays，只留了均值、没有概率
    expect(result?.monthAgo?.date).toBe('2026-09-01');
    expect(result?.monthAgo?.horizons[0]).toMatchObject({ mean: 450, hike: null });
  });

  it('会议日程：按结束日排序；跨月、跨年、点阵图星号；书面表决不算', () => {
    expect(parseFomcCalendar(fakeCalendar())).toEqual([
      { start: '2026-12-08', end: '2026-12-09', sep: true },
      { start: '2026-12-31', end: '2027-01-01', sep: false },
      { start: '2027-01-26', end: '2027-01-27', sep: false },
      { start: '2027-10-31', end: '2027-11-01', sep: false },
    ]);
    expect(parseFomcCalendar('<html>改版了</html>')).toEqual([]);
  });

  it('读 xlsx（zip + 共享字符串 + 按名字找 DATA 表）', () => {
    const buffer = fakeXlsx([
      ['2026-12-03', MAR_2027, '375bps - 400bps', 'Rate: mean', ' 455.5'],
      ['2026-12-03', MAR_2027, '375bps - 400bps', 'Prob: cut', ' 2.1'],
    ]);
    expect([...readZipEntries(buffer).keys()]).toContain('xl/sharedStrings.xml');
    const result = parseMptWorkbook(buffer);
    expect(result?.latest?.horizons[0]).toMatchObject({ start: '2027-03-17', mean: 455.5, cut: 2.1 });
  });
});

// 假的 SEC 提交记录：两季（第二季先有一份 2.02、10 天后才是财报，取后一份）+ 一份不相干的 8-K
function fakeSubmissions() {
  return { filings: { recent: {
    form: ['8-K', '8-K', '10-Q', '8-K', '8-K'],
    items: ['2.02,9.01', '5.02', '', '2.02', '2.02,9.01'],
    filingDate: ['2026-09-02', '2026-08-01', '2026-09-10', '2026-09-12', '2026-06-03'],
  } } };
}

function fakeChart() {
  const stamp = (date: string) => Date.parse(`${date}T14:30:00Z`) / 1000;
  return { chart: { result: [{
    timestamp: [stamp('2026-12-02'), stamp('2026-12-03'), stamp('2026-12-04')],
    indicators: { quote: [{ close: [10, 11, 12] }], adjclose: [{ adjclose: [9.5, null, 11.456] }] },
  }] } };
}

describe('财报日和日收盘', () => {
  it('只认 8-K 的 2.02，45 天内的算同一季、取最后一份', () => {
    expect(parseEarningsFilings(fakeSubmissions())).toEqual(['2026-06-03', '2026-09-12']);
    expect(parseEarningsFilings(null)).toEqual([]);
  });
  it('用复权收盘，空值跳过', () => {
    expect(parseYahooCloses(fakeChart())).toEqual([['2026-12-02', 9.5], ['2026-12-04', 11.46]]);
  });
});

describe('美联储接口', () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  async function setup(fail = false) {
    const root = await mkdtemp(join(tmpdir(), 'fed-watch-'));
    roots.push(root);
    let calls = 0;
    const fetchImpl = async (url: string) => {
      calls += 1;
      if (fail) return { ok: false, status: 503 } as Response;
      if (url.includes('atlantafed')) {
        const buffer = fakeXlsx([['2026-12-03', MAR_2027, '375bps - 400bps', 'Rate: mean', '455']]);
        return { ok: true, arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length) } as Response;
      }
      if (url.includes('federalreserve.gov')) return { ok: true, text: async () => fakeCalendar() } as Response;
      if (url.includes('sec.gov')) return { ok: true, json: async () => fakeSubmissions() } as Response;
      if (url.includes('yahoo.com')) return { ok: true, json: async () => fakeChart() } as Response;
      return { ok: true, text: async () => 'observation_date,X\n2026-12-03,1.5\n' } as Response;
    };
    let clock = new Date('2026-12-05T00:00:00Z');
    const sent: { status: number; body: { fed?: { series?: Record<string, unknown>; mpt?: unknown; fomc?: unknown[]; earnings?: Record<string, unknown> } | null; error?: string } }[] = [];
    const handle = createFedWatchRoute({
      root,
      sendJson: (_res: unknown, status: number, body: unknown) => { sent.push({ status, body: body as (typeof sent)[number]['body'] }); },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => clock,
      retryWaitMs: 0,
    });
    const get = () => handle(new URL('https://x/api/portfolio/fed'), { method: 'GET' }, {});
    return { handle, get, sent, calls: () => calls, tick: (ms: number) => { clock = new Date(+clock + ms); } };
  }

  it('第一次抓全部数据，6 小时内用缓存', async () => {
    const { get, sent, calls, tick } = await setup();
    await get();
    expect(Object.keys(sent[0].body.fed?.series ?? {})).toContain('DGS2');
    expect(sent[0].body.fed?.mpt).toBeTruthy();
    expect(sent[0].body.fed?.fomc).toHaveLength(4);
    expect(Object.keys(sent[0].body.fed?.earnings ?? {})).toEqual(Object.keys(EARNINGS_COMPANIES));
    const first = calls();
    tick(60 * 60_000);
    await get();
    expect(calls()).toBe(first);
  });

  it('缓存缺字段（旧版本存的）就重新抓', async () => {
    const { handle, get, sent, calls, tick } = await setup();
    await get();
    const first = calls();
    // 模拟旧缓存：去掉押注历史（sendJson 拿到的就是缓存对象本身）
    const cached = sent[0].body.fed as { mpt?: { history?: unknown } };
    if (cached.mpt) delete cached.mpt.history;
    tick(16 * 60_000);
    await get();
    await handle.settled();
    expect(calls()).toBeGreaterThan(first);
  });

  it('抓不到又没有旧数据：返回 fed=null 和错误，不崩', async () => {
    const { get, sent } = await setup(true);
    await get();
    expect(sent[0].body.fed).toBeNull();
    expect(sent[0].body.error).toBeTruthy();
  });

  it('别的路径不管，只读', async () => {
    const { handle, sent } = await setup();
    expect(await handle(new URL('https://x/api/other'), { method: 'GET' }, {})).toBe(false);
    await handle(new URL('https://x/api/portfolio/fed'), { method: 'POST' }, {});
    expect(sent[0].status).toBe(405);
  });
});

describe('FRED 官方 API key（网页下载链接被挡时用）', () => {
  it('API 的 JSON 解析成 [日期, 数值]，缺值 "." 丢掉', () => {
    expect(parseFredApi({ observations: [{ date: '2026-01-02', value: '4.1' }, { date: '2026-01-03', value: '.' }, { date: 'bad', value: '1' }] }))
      .toEqual([['2026-01-02', 4.1]]);
    expect(parseFredApi(null)).toEqual([]);
  });
  it('key 文件：32 位小写字母数字才算，没有文件返回 null', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fred-key-'));
    try {
      await writeFile(join(dir, 'ok'), `${'a1'.repeat(16)}\n`);
      await writeFile(join(dir, 'bad'), 'not-a-key');
      expect(await readFredApiKey(join(dir, 'ok'))).toBe('a1'.repeat(16));
      expect(await readFredApiKey(join(dir, 'bad'))).toBeNull();
      expect(await readFredApiKey(join(dir, 'missing'))).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('有 key 走官方 API；没 key 且全部失败时提示去配 key', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      if (url.startsWith('https://api.stlouisfed.org/')) return Response.json({ observations: [{ date: '2026-01-02', value: '4.1' }] });
      return new Response('nope', { status: 503 });
    }) as unknown as typeof fetch;
    const withKey = await refreshFedWatch({ fetchImpl, retryWaitMs: 0, fredApiKey: 'k'.repeat(32) });
    expect(withKey.series.DGS2).toEqual([['2026-01-02', 4.1]]);
    expect(urls.filter((u) => u.startsWith('https://api.stlouisfed.org/'))).toHaveLength(Object.keys(FRED_SERIES).length);
    expect(withKey.errors.some((e: string) => e.includes('API key'))).toBe(false);
    const noKey = await refreshFedWatch({ fetchImpl, retryWaitMs: 0 });
    expect(noKey.errors).toContain('FRED 网页下载链接被挡了，需要在服务器配置 FRED 免费 API key');
  });
});
