import { describe, expect, it } from 'vitest';
import { cleanTint, evalCurve, fitCurve, fitShade, gradeAlp, gradeRock, hazeByHeight, luminance, mergeYears, paintForest, photoShade, shadeMask, unlight, type ShadeFit } from './albedo';
import { sunScore } from '../../land/bake/light';
import { shadowLine, sunlit } from '../../land/bake/light';
import { makeRaster, sample, type Raster } from '../../land/bake/raster';

const N = 161;
const make = (f: (x: number, z: number) => number, ch = 1): Raster => {
  const r = makeRaster(N, N, 4, -320, -320, ch);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) for (let c = 0; c < ch; c++) r.data[(j * N + i) * ch + c] = f(-320 + i * 4, -320 + j * 4);
  return r;
};
// 울퉁불퉁한 땅 + 큰 능선 하나.
const ground = make((x, z) => 90 * Math.exp(-((x - 120) ** 2) / 1800) + 14 * Math.sin(x * 0.05) * Math.cos(z * 0.037) + 0.15 * z);
const rock = (x: number, z: number): number => 0.3 + 0.12 * Math.sin(x * 0.21 + z * 0.13) * Math.cos(z * 0.19);

/** 알려진 반사율을 해 하나로 찍은 사진(볕 = 해 + 하늘, 그늘 = 하늘만). */
function photo(az: number, el: number, sun: number, sky: number): { image: Raster; shade: Raster } {
  const { line, away } = shadowLine(ground, az, el);
  const d = [Math.cos((el * Math.PI) / 180) * Math.sin((az * Math.PI) / 180), Math.sin((el * Math.PI) / 180), Math.cos((el * Math.PI) / 180) * Math.cos((az * Math.PI) / 180)];
  const shade = make(() => 0);
  const image = make(() => 0);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      const x = -320 + i * 4;
      const z = -320 + j * 4;
      const dx = (sample(ground, x + 4, z) - sample(ground, x - 4, z)) / 8;
      const dz = (sample(ground, x, z + 4) - sample(ground, x, z - 4)) / 8;
      const l = Math.hypot(dx, 1, dz);
      const ndl = Math.max(0, (-dx * d[0]! + d[1]! - dz * d[2]!) / l);
      const v = sunlit(ground.data[k]!, line.data[k]!, away.data[k]!);
      shade.data[k] = 1 - v;
      image.data[k] = rock(x, z) * (sun * ndl * v + sky);
    }
  }
  return { image, shade };
}

describe('sunScore(촬영 때 해 찾기)', () => {
  it('실제 해 자리에서 가장 높다', () => {
    const { image } = photo(60, 35, 1, 0.12);
    const log = make(() => 0);
    log.data.forEach((_, k) => (log.data[k] = Math.log(image.data[k]!)));
    const at = (az: number, el: number): number => sunScore(ground, log, az, el);
    const best = at(60, 35);
    for (const [az, el] of [[40, 35], [80, 35], [60, 25], [60, 47], [150, 35]] as const) expect(best).toBeGreaterThan(at(az, el));
    expect(best).toBeGreaterThan(0.9);
  });
});

describe('shadeMask(그늘 경계를 사진에 맞추기)', () => {
  it('계산한 경계가 어긋나 있어도 불확실한 띠 안에서는 사진의 밝고 어두움을 따른다', () => {
    // 사진의 경계는 x = 0, 계산한 경계는 x = 24.
    const log = make((x) => (x < 0 ? Math.log(0.3) : Math.log(0.03)));
    const geo = make((x) => (x < 24 ? 0 : 1));
    const band = make((x) => (Math.abs(x - 24) < 44 ? 1 : 0));
    const m = shadeMask(log, geo, band, { reach: 60 });
    expect(sample(m, -16, 0)).toBeLessThan(0.1);
    expect(sample(m, 16, 0)).toBeGreaterThan(0.9);
    expect(sample(m, 200, 0)).toBeGreaterThan(0.99);
  });
});

describe('fitCurve(같은 땅이 볕·그늘인 짝에서 배율 재기)', () => {
  const xs = Float64Array.from({ length: 6000 }, (_, i) => -4.5 + ((i * 37) % 1000) * 0.003);
  /** 어두운 바위는 크게, 그늘 속 눈은 작게 밝아지는 굽은 관계. */
  const truth = (x: number): number => 1.2 + 0.9 * x - 0.14 * (x + 3) ** 2;

  it('굽은 관계를 따라가고, 엉뚱한 짝(그사이 눈이 온 곳) 12%에 끌려가지 않는다', () => {
    const noise = (i: number): number => 0.12 * Math.sin(i * 12.9898);
    const ys = xs.map((x, i) => truth(x) + noise(i) + (i % 8 === 0 ? 2 : 0));
    const f = fitCurve(xs, ys);
    for (const x of [-4.2, -3.5, -3, -2.5, -1.9]) expect(Math.abs(evalCurve(f, x) - truth(x))).toBeLessThan(0.16);
  });

  it('두 쪽에 모두 잡음이 있어도 기울기가 눌리지 않는다(한쪽 회귀는 대비를 죽인다)', () => {
    const jit = (i: number, k: number): number => 0.45 * Math.sin(i * k) * Math.cos(i * 0.71 * k);
    const f = fitCurve(xs.map((x, i) => x + jit(i, 7.13)), xs.map((x, i) => 2 + x + jit(i, 3.77)));
    expect(evalCurve(f, -2) - evalCurve(f, -4)).toBeGreaterThan(1.8);
  });

  it('잰 범위 밖으로도 끊기지 않고 오르기만 한다', () => {
    const f = fitCurve(xs, xs.map(truth));
    let last = -Infinity;
    for (let x = -9; x < 0.5; x += 0.1) {
      const y = evalCurve(f, x);
      expect(y).toBeGreaterThan(last);
      last = y;
    }
  });
});

describe('hazeByHeight(해발마다 깔린 공기빛)', () => {
  it('낮은 골짜기일수록 큰 바닥값을 되찾고, 자료가 없는 해발은 가까운 칸을 따른다', () => {
    const y: number[] = [];
    const v: number[] = [];
    for (let k = 0; k < 20000; k++) {
      const h = (k * 7) % 2000;
      y.push(h);
      v.push(0.008 - h * 0.000003 + 0.05 * ((k * 13) % 997) / 997);
    }
    const t = hazeByHeight(y, v, { y0: 0, step: 250, bins: 12 });
    expect(t[1]!).toBeCloseTo(0.0085, 2);
    expect(t[1]! - t[6]!).toBeGreaterThan(0.002);
    expect(t[11]!).toBeCloseTo(t[9]!, 6);
  });
});

describe('photoShade(사진만 보고도 확실한 볕·그늘)', () => {
  it('푸르고 어두우면 그늘, 밝고 푸르지 않으면 볕, 나머지는 모른다', () => {
    expect(photoShade(0.008, 0.01, 0.016)).toBe(1);
    expect(photoShade(0.4, 0.4, 0.36)).toBe(0);
    expect(photoShade(0.03, 0.05, 0.02)).toBe(-1); // 볕 드는 침엽수 숲(어둡지만 푸르지 않다)
    expect(photoShade(0.15, 0.2, 0.3)).toBe(-1); // 그늘 속 눈일 수도 있다
    expect(photoShade(0.8, 0.85, 0.9)).toBe(0); // 볕 드는 눈
  });
});

describe('fitShade · cleanTint(색)', () => {
  it('푸른 하늘빛만 받은 그늘 사진에서 회색 바위와 초록 풀의 색을 되찾는다', () => {
    const sky = [0.1, 0.14, 0.22];
    const dark: number[] = [];
    const real: number[] = [];
    for (let k = 0; k < 3000; k++) {
      const v = 0.12 + 0.3 * ((k * 17) % 100) / 100;
      const c = k % 3 ? [v, v, v * 0.97] : [v * 0.7, v, v * 0.4];
      real.push(...c);
      dark.push(...c.map((q, i) => q * sky[i]!));
    }
    const fit = fitShade(dark, real);
    const out: number[] = [];
    unlight([0.3 * 0.1, 0.3 * 0.14, 0.29 * 0.22], 1, [1, 1, 1], 1, fit, out);
    expect(Math.abs(out[0]! / out[1]! - 1)).toBeLessThan(0.08);
    expect(Math.abs(out[2]! / out[1]! - 0.97)).toBeLessThan(0.08);
    unlight([0.21 * 0.1, 0.3 * 0.14, 0.12 * 0.22], 1, [1, 1, 1], 1, fit, out);
    expect(out[1]! / out[0]!).toBeGreaterThan(1.2);
    expect(out[1]! / out[2]!).toBeGreaterThan(1.7);
  });

  it('푸른 기운이 남은 바위는 회색으로, 눈은 하얗게, 풀은 그대로', () => {
    const rockC = [0.26, 0.29, 0.36];
    cleanTint(rockC);
    expect(rockC[2]! / rockC[0]!).toBeLessThan(1.12);
    const snow = [0.7, 0.85, 1];
    cleanTint(snow);
    expect(snow[2]! / snow[0]!).toBeLessThan(1.08);
    const bright = [1.4, 1.4, 1.4];
    cleanTint(bright);
    expect(bright[1]!).toBeLessThan(0.9);
    expect(bright[1]! - snow[1]!).toBeGreaterThan(0.05);
    const grass = [0.1, 0.16, 0.05];
    cleanTint(grass);
    expect(grass).toEqual([0.1, 0.16, 0.05]);
  });
});

describe('gradeRock(바위를 실제 석회암 밝기로)', () => {
  const grade = (...c: number[]): number[] => {
    gradeRock(c);
    return c;
  };
  const lum = (c: number[]): number => luminance(c[0]!, c[1]!, c[2]!);

  it('맑은 날 사진에서 잰 비율(0.3)보다 조금 낮게 — 옅은 안개와 하늘빛이 얹히므로 — 바위는 눈의 0.15~0.25배 밝기, 거의 무채색이 된다', () => {
    const rock = grade(0.33, 0.32, 0.25);
    const snow = grade(0.74, 0.75, 0.77);
    expect(lum(rock) / lum(snow)).toBeGreaterThan(0.15);
    expect(lum(rock) / lum(snow)).toBeLessThan(0.25);
    expect(rock[2]! / rock[0]!).toBeGreaterThan(0.88);
  });

  it('눈과 풀은 거의 그대로 두고, 바위의 밝고 어두운 차례는 지킨다', () => {
    expect(lum(grade(0.74, 0.75, 0.77))).toBeGreaterThan(0.72);
    const grass = grade(0.1, 0.16, 0.05);
    expect(grass[1]!).toBeCloseTo(0.16, 2);
    let last = 0;
    for (let v = 0.03; v < 0.9; v += 0.01) {
      const l = lum(grade(v, v * 0.98, v * 0.9));
      expect(l).toBeGreaterThan(last);
      last = l;
    }
  });
});

describe('gradeAlp(가파른 비탈의 풀)', () => {
  it('평평한 풀밭은 그대로, 가파를수록 어둡고 누르스름해진다', () => {
    const flat = [0.1, 0.16, 0.05];
    gradeAlp(flat, 1);
    expect(flat).toEqual([0.1, 0.16, 0.05]);
    const wall = [0.1, 0.16, 0.05];
    gradeAlp(wall, 0.5);
    expect(luminance(wall[0]!, wall[1]!, wall[2]!)).toBeLessThan(0.1);
    expect(wall[0]! / wall[1]!).toBeGreaterThan(0.75);
    const stone = [0.2, 0.2, 0.19];
    gradeAlp(stone, 0.5);
    expect(stone).toEqual([0.2, 0.2, 0.19]);
  });
});

describe('unlight(놓친 그늘)', () => {
  it('볕이라는데 숯보다 검으면 그늘에서 되찾은 다른 해를 따르게 믿음을 거의 주지 않는다', () => {
    const fit = fitShade([0.01, 0.01, 0.01, 0.02, 0.02, 0.02, 0.04, 0.04, 0.04], [0.1, 0.1, 0.1, 0.2, 0.2, 0.2, 0.4, 0.4, 0.4]);
    const out: number[] = [];
    const pit = unlight([0.01, 0.01, 0.012], 0, [0.9, 0.9, 0.9], 1, fit, out);
    const rock = unlight([0.2, 0.2, 0.2], 0, [0.9, 0.9, 0.9], 1, fit, out);
    const shaded = unlight([0.01, 0.01, 0.012], 1, [0.9, 0.9, 0.9], 1, fit, out);
    expect(pit).toBeLessThan(shaded / 10);
    expect(rock).toBeGreaterThan(shaded);
  });
});

describe('paintForest(숲)', () => {
  it('키 큰 나무가 선 곳은 그늘에서 너무 밝게 되살아난 색도 어두운 숲 색이 되고, 풀밭은 그대로다', () => {
    const tree = [0.18, 0.17, 0.12];
    paintForest(tree, 18);
    expect(tree[1]!).toBeLessThan(0.12);
    expect(tree[1]!).toBeGreaterThan(tree[0]!);
    const meadow = [0.12, 0.18, 0.06];
    paintForest(meadow, 0.4);
    expect(meadow).toEqual([0.12, 0.18, 0.06]);
  });
});

describe('unlight · mergeYears(반사율 되찾기)', () => {
  const SUN = 1;
  const SKY = 0.12;
  const a = photo(60, 35, SUN, SKY);
  const b = photo(-20, 40, SUN, SKY);
  const share = SUN / (SUN + SKY);

  /** 볕인 곳은 빛의 식으로, 그늘은 다른 해의 볕과 짝지어 잰 배율로. */
  const pairs = (dark: typeof a, lit: typeof a, litAz: number, litEl: number): ShadeFit => {
    const x: number[] = [];
    const y: number[] = [];
    for (let k = 0; k < N * N; k++) {
      if (dark.shade.data[k]! < 0.99 || lit.shade.data[k]! > 0.01) continue;
      const e = light(litAz, litEl, k);
      if (e < 0.35) continue;
      const d = dark.image.data[k]!;
      const r = lit.image.data[k]! / e;
      x.push(d, d, d);
      y.push(r, r, r);
    }
    return fitShade(x, y);
  };
  const light = (az: number, el: number, k: number): number => {
    const i = k % N;
    const j = Math.floor(k / N);
    const x = -320 + i * 4;
    const z = -320 + j * 4;
    const dx = (sample(ground, x + 4, z) - sample(ground, x - 4, z)) / 8;
    const dz = (sample(ground, x, z + 4) - sample(ground, x, z - 4)) / 8;
    const l = Math.hypot(dx, 1, dz);
    const [ca, sa] = [Math.cos((az * Math.PI) / 180), Math.sin((az * Math.PI) / 180)];
    const [ce, se] = [Math.cos((el * Math.PI) / 180), Math.sin((el * Math.PI) / 180)];
    return share * Math.max(0, (-dx * ce * sa + se - dz * ce * ca) / l) + (1 - share);
  };

  it('두 해의 그늘이 달라도 되찾은 반사율의 평균 오차 5% 안, 그늘 경계에 단차 3% 안', () => {
    const fa = pairs(a, b, -20, 40);
    const fb = pairs(b, a, 60, 35);
    const one = (p: typeof a, az: number, el: number, k: number, fit: ShadeFit): { value: number; trust: number } => {
      const v = p.image.data[k]!;
      const e = light(az, el, k);
      const rgb: number[] = [];
      const trust = unlight([v, v, v], p.shade.data[k]!, [e, e, e], 1, fit, rgb);
      return { value: rgb[1]!, trust };
    };
    let err = 0;
    let n = 0;
    let scale = 0;
    const out = make(() => 0);
    for (let k = 0; k < N * N; k++) {
      const ra = one(a, 60, 35, k, fa);
      const rb = one(b, -20, 40, k, fb);
      out.data[k] = mergeYears([ra.value, rb.value], [ra.trust, rb.trust]);
      scale += out.data[k]! / rock(-320 + (k % N) * 4, -320 + Math.floor(k / N) * 4);
    }
    scale /= N * N;
    for (let k = 0; k < N * N; k++) {
      err += Math.abs(out.data[k]! / scale / rock(-320 + (k % N) * 4, -320 + Math.floor(k / N) * 4) - 1);
      n++;
    }
    expect(err / n).toBeLessThan(0.05);
    // 그늘 경계(a의 그늘 0.5인 줄) 안팎 12m의 평균 비율.
    let inside = 0;
    let outside = 0;
    let c = 0;
    for (let j = 10; j < N - 10; j++) {
      for (let i = 10; i < N - 10; i++) {
        const k = j * N + i;
        if (!(a.shade.data[k]! < 0.5 && a.shade.data[k + 1]! >= 0.5)) continue;
        const r = (q: number): number => out.data[q]! / rock(-320 + (q % N) * 4, -320 + Math.floor(q / N) * 4);
        inside += r(k + 4);
        outside += r(k - 3);
        c++;
      }
    }
    expect(c).toBeGreaterThan(20);
    expect(Math.abs(inside / outside - 1)).toBeLessThan(0.03);
  });

  it('한 해만 눈이 덮인 곳은 눈 없는 해를 따르고, 세 해 모두 하얀 빙하는 하얗게 남는다', () => {
    expect(mergeYears([0.7, 0.2, 0.21], [1, 1, 1])).toBeLessThan(0.3);
    expect(mergeYears([0.75, 0.7, 0.72], [1, 1, 1])).toBeGreaterThan(0.69);
  });

  it('한 해만 그늘 틈에 든 어두운 화소는 밝은 해를 따른다', () => {
    expect(mergeYears([0.05, 0.3, 0.31], [1, 1, 1])).toBeGreaterThan(0.25);
  });
});
