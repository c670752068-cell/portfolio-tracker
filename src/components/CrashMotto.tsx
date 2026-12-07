// 「永远等待市场崩盘」（用户 2026-12-07 要求）：每个页面顶上一行彩色大字 + 铺满全站的彩色水印，提醒自己不要乱买。
// 水印盖在最上层但不挡点击（pointer-events: none），很淡，浅色 / 深色主题都看得见。
export const CRASH_MOTTO = '永远等待市场崩盘';

const WATERMARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="220">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0">
<stop offset="0" stop-color="#ef4444"/><stop offset=".2" stop-color="#f97316"/><stop offset=".4" stop-color="#eab308"/>
<stop offset=".6" stop-color="#22c55e"/><stop offset=".8" stop-color="#3b82f6"/><stop offset="1" stop-color="#a855f7"/>
</linearGradient></defs>
<text x="180" y="120" text-anchor="middle" transform="rotate(-24 180 110)" font-size="30" font-weight="900" fill="url(#g)"
font-family="PingFang SC, Microsoft YaHei, Noto Sans CJK SC, sans-serif">${CRASH_MOTTO}</text>
</svg>`;
const WATERMARK_URL = `url("data:image/svg+xml,${encodeURIComponent(WATERMARK_SVG)}")`;

export function CrashMotto() {
  return <p className="crash-motto" role="note" data-crash-motto>{CRASH_MOTTO}</p>;
}

export function CrashWatermark() {
  return <div aria-hidden="true" className="crash-watermark" style={{ backgroundImage: WATERMARK_URL }} data-crash-watermark />;
}
