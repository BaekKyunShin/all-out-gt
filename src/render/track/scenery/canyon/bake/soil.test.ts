import { describe, expect, it } from 'vitest';
import { level, patchHoles, quiet, shadeRatio, tame, tone, unlight } from './soil';

const W = 160;
const H = 120;
const N = W * H;
const rand = (k: number): number => {
  const v = Math.sin(k * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};
/** 흙(왼쪽은 붉고 오른쪽은 옅다)에 잔결을 얹은 것. */
const soil = (): Float32Array => {
  const out = new Float32Array(N * 3);
  for (let k = 0; k < N; k++) {
    const t = (k % W) / W;
    const g = 0.9 + 0.2 * rand(k);
    out.set([(0.42 + 0.06 * t) * g, (0.24 + 0.1 * t) * g, (0.15 + 0.1 * t) * g], k * 3);
  }
  return out;
};
const lum = (a: ArrayLike<number>, k: number): number => 0.2126 * a[k * 3]! + 0.7152 * a[k * 3 + 1]! + 0.0722 * a[k * 3 + 2]!;

describe('shadeRatio · unlight(사진의 그늘 걷기)', () => {
  const RATIO = [0.06, 0.09, 0.17] as const;
  const shade = Float32Array.from({ length: N }, (_, k) => Math.min(1, Math.max(0, ((k % W) - 60) / 3)) * Math.min(1, Math.max(0, (120 - (k % W)) / 3)));
  const facing = new Float32Array(N).fill(1);
  const photo = soil();
  const truth = soil();
  for (let k = 0; k < N; k++) for (let c = 0; c < 3; c++) photo[k * 3 + c]! *= 1 - shade[k]! * (1 - RATIO[c]!);

  it('경계 양쪽의 같은 흙을 견줘 그늘과 볕의 비를 채널마다 되짚는다', () => {
    const r = shadeRatio(photo, shade, W, H, 8);
    for (let c = 0; c < 3; c++) expect(r[c]!).toBeCloseTo(RATIO[c]!, 1.7);
  });

  it('걷어 내면 그늘 속 흙의 밝기와 색이 둘레와 5% 안에서 이어진다', () => {
    const out = unlight(photo, shade, facing, shadeRatio(photo, shade, W, H, 8));
    for (let c = 0; c < 3; c++) {
      let a = 0;
      let b = 0;
      for (let k = 0; k < N; k++) if (k % W > 70 && k % W < 110) {
        a += out[k * 3 + c]!;
        b += truth[k * 3 + c]!;
      }
      expect(Math.abs(a / b - 1)).toBeLessThan(0.05);
    }
  });
});

describe('level(깊은 그늘의 남은 어둠 고르기)', () => {
  it('하늘이 덜 보여 더 어둡고 푸르던 그늘 속도 둘레 볕의 색으로 맞추고, 잔결은 남긴다', () => {
    const img = soil();
    const truth = soil();
    const shade = Float32Array.from({ length: N }, (_, k) => (Math.abs((k % W) - 80) < 30 ? 1 : 0));
    for (let k = 0; k < N; k++) if (shade[k]) for (let c = 0; c < 3; c++) img[k * 3 + c]! *= [0.5, 0.6, 0.8][c]!;
    const out = level(img, shade, new Uint8Array(N), W, H, 10, 1);
    const mean = (a: ArrayLike<number>, c: number): number => {
      let v = 0;
      let n = 0;
      for (let k = 0; k < N; k++) if (shade[k]) {
        v += a[k * 3 + c]!;
        n++;
      }
      return v / n;
    };
    for (let c = 0; c < 3; c++) expect(Math.abs(mean(out, c) / mean(truth, c) - 1)).toBeLessThan(0.1);
    // 이웃한 두 칸의 밝기 비는 그대로다.
    const k = 60 * W + 80;
    expect(out[k * 3]! / out[(k + 1) * 3]!).toBeCloseTo(img[k * 3]! / img[(k + 1) * 3]!, 1);
  });
});

describe('quiet(그늘에서 되살린 색의 얼룩 지우기)', () => {
  const truth = soil();
  const shade = Float32Array.from({ length: N }, (_, k) => (Math.abs((k % W) - 80) < 40 ? 1 : 0));
  /** 어두운 사진을 열 배로 밝히면 채널마다 따로 노는 잡음도 열 배가 된다. */
  const noisy = Float32Array.from(truth, (v, q) => (shade[Math.floor(q / 3)] ? v * (0.65 + 0.7 * rand(q + 5e4)) : v));
  const out = quiet(noisy, shade, W, H, 5);
  const inside = [...Array(N).keys()].filter((k) => Math.abs((k % W) - 80) < 30 && k > 10 * W && k < 110 * W);
  /** 붉은 정도(빨강 ÷ 초록)가 칸마다 흔들리는 폭. */
  const wobble = (a: ArrayLike<number>): number => {
    const v = inside.map((k) => Math.log(a[k * 3]! / a[k * 3 + 1]!));
    const m = v.reduce((p, q) => p + q, 0) / v.length;
    return Math.sqrt(v.reduce((p, q) => p + (q - m) ** 2, 0) / v.length);
  };

  it('푸르고 붉은 얼룩은 사라지고 색의 평균은 그대로다', () => {
    expect(wobble(out)).toBeLessThan(wobble(noisy) * 0.3);
    for (let c = 0; c < 3; c++) {
      const mean = (a: ArrayLike<number>): number => inside.reduce((p, k) => p + a[k * 3 + c]!, 0) / inside.length;
      expect(Math.abs(mean(out) / mean(noisy) - 1)).toBeLessThan(0.04);
    }
  });

  it('홀로 튀는 밝은 점은 둘레만큼으로 눌리고, 볕의 땅은 건드리지 않는다', () => {
    const spot = Float32Array.from(noisy);
    const at = 60 * W + 80;
    spot.set([3, 2, 0.6], at * 3);
    const calm = quiet(spot, shade, W, H, 5);
    expect(lum(calm, at)).toBeLessThan(lum(truth, at) * 2.2);
    for (let k = 0; k < N; k++) if (!shade[k]) expect(calm[k * 3]!).toBeCloseTo(truth[k * 3]!, 6);
  });
});

describe('tame(둘레보다 튀게 밝은 자리 누르기)', () => {
  it('비스듬한 볕 자국은 둘레의 두 배 안으로 눌리고 색도 둘레의 것이 된다. 흙의 잔결은 건드리지 않는다', () => {
    const img = soil();
    const truth = soil();
    const sliver = [...Array(N).keys()].filter((k) => Math.abs((k % W) - 80) < 2 && Math.abs(Math.floor(k / W) - 60) < 9);
    // 볕만 받아 붉은 기까지 센 자국.
    for (const k of sliver) for (let c = 0; c < 3; c++) img[k * 3 + c]! *= [7, 5, 2.5][c]!;
    const out = tame(img, W, H, 12, 1.5);
    for (const k of sliver) {
      expect(lum(out, k)).toBeLessThan(lum(truth, 60 * W + 60) * 2.6);
      expect(out[k * 3]! / out[k * 3 + 2]! / (truth[k * 3]! / truth[k * 3 + 2]!)).toBeLessThan(1.35);
    }
    for (let k = 0; k < N; k++) if (Math.abs((k % W) - 80) > 40) expect(out[k * 3]!).toBeCloseTo(img[k * 3]!, 6);
  });
});

describe('patchHoles(지운 자리 메우기)', () => {
  it('넓은 길을 지운 자리에 둘레의 색과 잔결이 이어진다: 뭉개진 띠가 남지 않는다', () => {
    const img = soil();
    const hole = new Uint8Array(N);
    for (let k = 0; k < N; k++) if (Math.abs((k % W) - 80) < 9) {
      hole[k] = 1;
      img.set([0.2, 0.2, 0.2], k * 3);
    }
    const out = patchHoles(img, hole, W, H, 6);
    const spread = (x0: number, x1: number): { mean: number; dev: number } => {
      const v: number[] = [];
      for (let k = 0; k < N; k++) if (k % W >= x0 && k % W < x1) v.push(lum(out, k));
      const mean = v.reduce((a, q) => a + q, 0) / v.length;
      return { mean, dev: Math.sqrt(v.reduce((a, q) => a + (q - mean) ** 2, 0) / v.length) };
    };
    const inside = spread(73, 87);
    const beside = spread(50, 66);
    expect(Math.abs(inside.mean / beside.mean - 1)).toBeLessThan(0.12);
    expect(inside.dev).toBeGreaterThan(beside.dev * 0.6);
    // 지우지 않은 자리는 그대로다.
    for (let k = 0; k < N; k++) if (!hole[k] && Math.abs((k % W) - 80) > 12) expect(out[k * 3]!).toBeCloseTo(img[k * 3]!, 5);
  });
});

describe('tone(바랜 사진을 붉은 흙으로)', () => {
  it('가운데 색은 기준 색이 되고, 옅은 바위와 붉은 흙의 차이는 더 뚜렷해진다', () => {
    const target = [0.43, 0.215, 0.125] as const;
    const img = soil();
    const out = tone(img, target, { light: 0.9, color: 1.5 });
    const mid = [0, 1, 2].map((c) => [...Array(N).keys()].map((k) => out[k * 3 + c]!).sort((a, b) => a - b)[N >> 1]!);
    for (let c = 0; c < 3; c++) expect(Math.abs(mid[c]! / target[c]! - 1)).toBeLessThan(0.12);
    const ratio = (a: ArrayLike<number>, x: number): number => {
      let r = 0;
      let b = 0;
      for (let j = 0; j < H; j++) {
        r += a[(j * W + x) * 3]!;
        b += a[(j * W + x) * 3 + 2]!;
      }
      return r / b;
    };
    expect(ratio(out, 5) / ratio(out, 155)).toBeGreaterThan(ratio(img, 5) / ratio(img, 155));
  });
});
