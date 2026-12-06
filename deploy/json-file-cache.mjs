// 大 JSON 文件（量化分析快照约 1.7MB）被好几个 30~60 秒的循环反复读。
// 每次 JSON.parse 都要几十 MB 临时内存，几个循环撞在一起就会冲破网关 96MB 堆上限（2026-12-06 OOM）。
// 这里按「修改时间 + 大小」缓存解析结果：文件没变就直接给上次的对象。
// 调用方只读，不许改返回的对象（多个循环共用同一份）。
import { readFile, stat } from 'node:fs/promises';

export function createJsonFileCache(path, { statImpl = stat, readImpl = readFile } = {}) {
  let entry = { key: '', value: null };
  let pending = null;
  async function load() {
    const info = await statImpl(path);
    const key = `${info.mtimeMs}:${info.size}`;
    if (entry.key === key) return entry.value;
    const value = JSON.parse(await readImpl(path, 'utf8'));
    entry = { key, value };
    return value;
  }
  return {
    /** 读不到或解析失败会抛错，和直接 JSON.parse(readFile()) 一样 */
    read() {
      // 同时有几个循环来读，只解析一次
      if (!pending) pending = load().finally(() => { pending = null; });
      return pending;
    },
  };
}
