import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createJsonFileCache } from './json-file-cache.mjs';

// 全部是假数据
describe('大 JSON 文件缓存', () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  async function setup(content: unknown) {
    const root = await mkdtemp(join(tmpdir(), 'json-cache-'));
    roots.push(root);
    const path = join(root, 'latest.json');
    await writeFile(path, JSON.stringify(content));
    let reads = 0;
    const cache = createJsonFileCache(path, {
      readImpl: (async (...args: Parameters<typeof import('node:fs/promises').readFile>) => {
        reads += 1;
        const { readFile } = await import('node:fs/promises');
        return readFile(...args);
      }) as typeof import('node:fs/promises').readFile,
    });
    return { path, cache, reads: () => reads };
  }

  it('文件没变：只解析一次，返回同一个对象', async () => {
    const { cache, reads } = await setup({ symbols: { AAA: 1 } });
    const first = await cache.read();
    const second = await cache.read();
    expect(second).toBe(first);
    expect(reads()).toBe(1);
  });

  it('几个循环同时来读：也只解析一次', async () => {
    const { cache, reads } = await setup({ a: 1 });
    const [x, y, z] = await Promise.all([cache.read(), cache.read(), cache.read()]);
    expect(x).toBe(y);
    expect(y).toBe(z);
    expect(reads()).toBe(1);
  });

  it('文件改了：重新解析', async () => {
    const { path, cache, reads } = await setup({ v: 1 });
    expect(await cache.read()).toEqual({ v: 1 });
    await writeFile(path, JSON.stringify({ v: 22 }));
    await utimes(path, new Date(), new Date(Date.now() + 5000));
    expect(await cache.read()).toEqual({ v: 22 });
    expect(reads()).toBe(2);
  });

  it('文件不存在或坏了：抛错，下次还能重试', async () => {
    const { path, cache } = await setup({ v: 1 });
    await writeFile(path, '{坏');
    await utimes(path, new Date(), new Date(Date.now() + 5000));
    await expect(cache.read()).rejects.toThrow();
    await writeFile(path, JSON.stringify({ v: 3 }));
    await utimes(path, new Date(), new Date(Date.now() + 10_000));
    expect(await cache.read()).toEqual({ v: 3 });
  });
});
