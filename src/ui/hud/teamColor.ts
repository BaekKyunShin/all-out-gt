/**
 * 팀 색 띠(순위표·결과표 줄 앞의 가는 세로 띠)의 색 다듬기. DOM을 모르는 순수 계산이다.
 *
 * 팀 색은 차 도색과 같은 값이라 남색·보라처럼 어두운 색도 온다. 3px 띠는 흑연 판 위에서 그런 색이 거의 보이지 않으므로
 * 밝기 바닥을 둔다: 바닥보다 어두우면 색상·채도는 그대로 두고 밝기만 바닥까지 올린다. 충분히 밝은 색은 건드리지 않는다.
 */

export type Rgb = readonly [number, number, number];

/**
 * 띠 색의 가장 낮은 상대 휘도. 흑연 판(#0d1015, 뒤 장면이 비쳐 조금 더 밝다) 위에서 대비 3:1(글자가 아닌 표시의 기준)을
 * 넉넉히 넘는 값이다. 남색 #0b3d91(0.055)·보라 #5b2a86(0.056)은 올라가고, 빨강 #c8102e(0.128)는 거의 그대로다.
 */
export const STRIPE_MIN_LUMINANCE = 0.14;

/** `#rgb` · `#rrggbb` · `rgb(r, g, b)` → [r, g, b](0~255). 그 밖의 표기는 null. */
export function parseColor(css: string): Rgb | null {
  const s = css.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(s);
  if (!m) return null;
  const rgb = [Number(m[1]), Number(m[2]), Number(m[3])] as const;
  return rgb.every((v) => v <= 255) ? rgb : null;
}

/** sRGB 한 칸(0~255) → 빛의 세기(0~1). */
export function toLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** 상대 휘도(WCAG): 0 = 검정, 1 = 흰색. */
export const luminance = ([r, g, b]: Rgb): number => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

/** [색상(도), 채도 0~1, 밝기 0~1]. */
function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === x ? ((y - z) / d) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

function fromHsl(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

const toHex = (rgb: Rgb): string => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/**
 * 띠에 칠할 색. 바닥(floor)보다 어두우면 같은 색상·채도로 밝기만 올린 `#rrggbb`, 충분히 밝으면 받은 글자 그대로.
 * 읽지 못하는 표기도 그대로 돌려준다(브라우저가 알아서 그린다).
 */
export function stripeColor(css: string, floor: number = STRIPE_MIN_LUMINANCE): string {
  const rgb = parseColor(css);
  if (!rgb || luminance(rgb) >= floor) return css;
  const [h, s, l] = toHsl(rgb);
  // 밝기를 올릴수록 휘도가 커진다: 바닥을 처음 넘는 밝기를 이분법으로 찾는다.
  let lo = l;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (luminance(fromHsl(h, s, mid)) >= floor) hi = mid;
    else lo = mid;
  }
  return toHex(fromHsl(h, s, hi));
}
