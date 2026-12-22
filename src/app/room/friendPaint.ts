import { STOCK_PAINTS } from '../../data/stockPaints';
import type { RunnerView } from '../../online/room/protocol';
import { luminance, type Rgb } from '../../ui/hud/teamColor';

/**
 * 친구가 차고에서 고른 색 → 레이스에서 그 사람을 나타내는 색(사용자 결정 2026-12-22: 각자 고른 색). DOM · three를 모르는 순수 계산이다.
 * 둘이 같은 색이면 같은 색 그대로다 — 이름이 가른다.
 */
export interface FriendPaint {
  /** 이름표 · 타워 · 결과표의 띠, 미니맵 점. */
  mark: string;
  /** 반투명한 차의 몸체 · 테두리(0xRRGGBB). */
  body: number;
  rim: number;
  /** 몸체 밝기의 바닥(낮 = 1): 밤 · 비에 꺼지지 않게. 어두운 색일수록 높다. */
  light: number;
}

/** 띠 · 점의 가장 낮은 휘도: 뒤로 하늘이 비친 판(#282b33쯤) 위에서도 3:1. */
const MARK_FLOOR = 0.18;
/** 차에 섞기 전의 바닥: 검정 · 짙은 보라가 노면에 묻히지 않을 만큼만(띠보다 어둡게 둬 검정은 검정답게 남는다). */
const BODY_FLOOR = 0.05;
/** 기록 도전의 반투명한 차의 흰빛(src/render/car/ghostCar.ts)에 고른 색을 섞는 몫. 다 섞으면 유리차가 아니라 색 덩어리로 보인다. */
const GLASS: { body: Rgb; rim: Rgb } = { body: [223, 233, 255], rim: [196, 232, 255] };
const TINT = { body: 0.6, rim: 0.4 };
/** 밤 · 비에 몸체가 내는 휘도(몸체 휘도 × light)의 목표와 light의 범위. */
const NIGHT_GLOW = 0.17;
const LIGHT = { min: 0.3, max: 0.62 };

const unpack = (hex: number): Rgb => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const pack = ([r, g, b]: Rgb): number => (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const toLinear = (v: number): number => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const toByte = (v: number): number => {
  const c = Math.min(1, Math.max(0, v));
  return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
};

/**
 * 휘도가 바닥보다 어두우면 눈이 느끼는 밝기(OKLab의 L)만 바닥까지 올린다. 색감(a · b)은 그대로다.
 * HSL로 올리는 stripeColor를 쓰지 않는 까닭: 짙은 보라가 형광 보라로, 검정이 푸른 회색으로 바뀌어 고른 색에서 멀어진다.
 */
function lift(rgb: Rgb, floor: number): Rgb {
  if (luminance(rgb) >= floor) return rgb;
  const [r, g, b] = [toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2])];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  // OKLab에서 L만 d만큼 더하는 것 = l · m · s에 똑같이 d를 더하는 것.
  const at = (d: number): Rgb => {
    const [L, M, S] = [(l + d) ** 3, (m + d) ** 3, (s + d) ** 3];
    return [
      toByte(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
      toByte(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
      toByte(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S),
    ];
  };
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (luminance(at(mid)) >= floor) hi = mid;
    else lo = mid;
  }
  return at(hi);
}

/** paint = 고른 색(null이면 그 차의 기본 색). */
export function friendPaint({ carId, paint }: Pick<RunnerView, 'carId' | 'paint'>): FriendPaint {
  const rgb = unpack(paint ?? STOCK_PAINTS[carId] ?? 0xffffff);
  const mark = lift(rgb, MARK_FLOOR);
  const body = mix(GLASS.body, lift(rgb, BODY_FLOOR), TINT.body);
  const light = Math.min(LIGHT.max, Math.max(LIGHT.min, NIGHT_GLOW / luminance(body)));
  return { mark: `#${pack(mark).toString(16).padStart(6, '0')}`, body: pack(body), rim: pack(mix(GLASS.rim, mark, TINT.rim)), light };
}
