import { describe, expect, it } from 'vitest';
import appSource from './App.tsx?raw';
import { CRASH_MOTTO } from './components/CrashMotto';

describe('永远等待市场崩盘（用户 2026-12-07 要求）', () => {
  it('每个标签页都有：放在标题栏下面、标签内容外面', () => {
    expect(CRASH_MOTTO).toBe('永远等待市场崩盘');
    const header = appSource.indexOf('</header>');
    const stage = appSource.indexOf('className="tab-stage"');
    for (const tag of ['<CrashMotto />', '<CrashWatermark />']) {
      expect(appSource.indexOf(tag)).toBeGreaterThan(header);
      expect(appSource.indexOf(tag)).toBeLessThan(stage);
    }
  });
});
