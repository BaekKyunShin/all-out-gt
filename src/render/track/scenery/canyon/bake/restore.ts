import { makeRaster, type Raster } from '../../land/bake/raster.ts';

/**
 * 레이저 점 → 땅과 바위의 겉면. USGS가 정리한 지형 자료는 「땅」만 남기느라 바위탑을 최대 45m 깎아 원뿔로 만든다.
 * 원본 점에서 칸마다 가장 높은 점을 뽑아, 지형보다 크게 솟은 덩어리(탑)와 가파른 벽만 점의 높이로 되돌린다. 나무와 덤불(5m 아래)은 지형 자료의 땅에 맡긴다.
 */

/** 칸마다 가장 높은 점(없으면 −Infinity). points = x·y·z가 이어진 것. */
export function topSurface(points: Float32Array, out: Raster): Raster {
  const { data, w, h, step } = out;
  data.fill(-Infinity);
  const x0 = out.x0 - step / 2;
  const z0 = out.z0 - step / 2;
  for (let k = 0; k < points.length; k += 3) {
    const i = Math.floor((points[k]! - x0) / step);
    const j = Math.floor((points[k + 2]! - z0) / step);
    if (i < 0 || j < 0 || i >= w || j >= h) continue;
    const c = j * w + i;
    if (points[k + 1]! > data[c]!) data[c] = points[k + 1]!;
  }
  return out;
}

/** 칸마다 가장 낮은 점(없으면 Infinity). */
export function lowSurface(points: Float32Array, out: Raster): Raster {
  topSurface(points.map((v, k) => (k % 3 === 1 ? -v : v)), out);
  for (let c = 0; c < out.data.length; c++) out.data[c] = -out.data[c]!;
  return out;
}

const RULE = {
  /** 지형보다 이만큼(m) 솟은 칸을 덩어리로 묶고, 가장 높은 곳이 tall을 넘는 덩어리만 바위다. */
  over: 1.5,
  tall: 8,
  /** 지형 자료의 이보다 가파른 땅(기울기)은 덩어리가 아니어도 점을 쓴다. */
  steep: 1.3,
  /** 바위 둘레 이만큼(m)까지 점을 쓴다: 탑 발치에 지형 자료의 원뿔이 남지 않게. */
  skirt: 7,
  /** 점과 지형을 잇는 폭(m). */
  blend: 0.8,
  /**
   * 공중의 잡티는 레이저를 막지 않아 같은 칸에 땅의 점도 찍힌다(높은 칸의 through 넘게) — 바위는 막는다.
   * 그 가운데 이웃한 칸끼리의 높이 차(중앙값)가 rough(m)를 넘거나 few칸도 안 되는 덩어리를 지운다(진짜 바위 덩어리의 차는 3.2m를 넘지 않았다).
   */
  through: 0.9,
  rough: 4,
  few: 8,
};

export interface Restored {
  height: Raster;
  /** 점에서 되살린 바위(1). */
  rock: Uint8Array;
}

/** low = 칸마다 가장 낮은 점(lowSurface). 주면 공중에 뭉쳐 뜬 잡티를 더 걸러낸다. */
export function restoreRock(top: Raster, dem: (x: number, z: number) => number, low?: Raster): Restored {
  const { w, h, step } = top;
  const n = w * h;
  const T = Float32Array.from(top.data);
  const ground = new Float32Array(n);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) ground[j * w + i] = dem(top.x0 + i * step, top.z0 + j * step);
  dropSunken(T, ground, w, h, step);
  dropLoners(T, ground, w, h);

  const over = new Uint8Array(n);
  for (let c = 0; c < n; c++) if (T[c]! - ground[c]! > RULE.over) over[c] = 1;
  if (low) dropClouds(T, over, ground, low.data, w, h);
  const rock = tallLumps(dilate(over, w, h, 1), T, ground, w, h);
  const use = Uint8Array.from(rock);
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
    const c = j * w + i;
    if (Math.hypot(ground[c + 1]! - ground[c - 1]!, ground[c + w]! - ground[c - w]!) > RULE.steep * 2 * step) use[c] = 1;
  }
  const wide = dilate(use, w, h, Math.round(RULE.skirt / step));
  fillGaps(T, wide, ground, w, h);
  shaveNeedles(T, w, h);
  const weight = blur(wide, w, h, RULE.blend / step);
  const height = makeRaster(w, h, step, top.x0, top.z0);
  for (let c = 0; c < n; c++) height.data[c] = weight[c]! > 0 ? ground[c]! + (T[c]! - ground[c]!) * weight[c]! : ground[c]!;
  return { height, rock };
}

/** 둘레 20m의 가장 낮은 땅보다도 6m 넘게 낮은 점(벽 사이에서 되튄 레이저)을 지운다. 지형 자료가 탑을 원뿔로 남긴 곳은 진짜 땅이 자료보다 낮으므로 제자리 높이와는 견주지 않는다. */
function dropSunken(T: Float32Array, ground: Float32Array, w: number, h: number, step: number): void {
  const cell = Math.max(1, Math.round(10 / step));
  const cw = Math.ceil(w / cell);
  const ch = Math.ceil(h / cell);
  const low = new Float32Array(cw * ch).fill(Infinity);
  for (let c = 0; c < T.length; c++) {
    const i = c % w;
    const k = Math.floor((c - i) / w / cell) * cw + Math.floor(i / cell);
    if (ground[c]! < low[k]!) low[k] = ground[c]!;
  }
  for (let c = 0; c < T.length; c++) {
    if (T[c] === -Infinity) continue;
    const i = c % w;
    const a = Math.floor(i / cell);
    const b = Math.floor((c - i) / w / cell);
    let floor = Infinity;
    for (let q = Math.max(0, b - 2); q <= Math.min(ch - 1, b + 2); q++) for (let p = Math.max(0, a - 2); p <= Math.min(cw - 1, a + 2); p++) floor = Math.min(floor, low[q * cw + p]!);
    if (T[c]! < floor - 6) T[c] = -Infinity;
  }
}

/** 둘레(5 × 5칸)에 비슷하게 높은 점이 거의 없이 홀로 뜬 점(새 · 잡음)을 지운다. */
function dropLoners(T: Float32Array, ground: Float32Array, w: number, h: number): void {
  const gone: number[] = [];
  for (let c = 0; c < T.length; c++) {
    const v = T[c]!;
    if (v - ground[c]! < RULE.over) continue;
    const i = c % w;
    const j = (c - i) / w;
    let friends = 0;
    let seen = 0;
    for (let b = Math.max(0, j - 2); b <= Math.min(h - 1, j + 2); b++) for (let a = Math.max(0, i - 2); a <= Math.min(w - 1, i + 2); a++) {
      const q = T[b * w + a]!;
      if (q === -Infinity) continue;
      seen++;
      if (q > v - 6) friends++;
    }
    if (friends - 1 < Math.min(6, seen * 0.25)) gone.push(c);
  }
  for (const c of gone) T[c] = -Infinity;
}

/** 어느 쪽으로든 1.5m(세 칸)보다 좁게 5m 넘게 솟은 바늘을 둘레 높이로 깎는다(진짜 바위는 이보다 굵다). */
function shaveNeedles(T: Float32Array, w: number, h: number): void {
  const pass = (src: Float32Array, pick: (a: number, b: number) => number): Float32Array => {
    const out = new Float32Array(src.length);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let v = src[j * w + i]!;
      for (let b = Math.max(0, j - 1); b <= Math.min(h - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(w - 1, i + 1); a++) v = pick(v, src[b * w + a]!);
      out[j * w + i] = v;
    }
    return out;
  };
  const open = pass(pass(T, Math.min), Math.max);
  for (let c = 0; c < T.length; c++) if (T[c]! - open[c]! > 5) T[c] = open[c]!;
}

/** 공중에 뭉쳐 뜬 잡티(높이가 제멋대로인 점들)를 지운다. */
function dropClouds(T: Float32Array, over: Uint8Array, ground: Float32Array, low: ArrayLike<number>, w: number, h: number): void {
  eachLump(over, T, ground, w, h, (lump, peak) => {
    if (peak <= RULE.tall) return;
    let high = 0;
    let open = 0;
    const steps: number[] = [];
    for (const c of lump) {
      if (T[c]! - ground[c]! > RULE.tall) {
        high++;
        if (low[c]! - ground[c]! < RULE.over) open++;
      }
      const i = c % w;
      const j = (c - i) / w;
      for (let b = Math.max(0, j - 1); b <= Math.min(h - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(w - 1, i + 1); a++) {
        const q = b * w + a;
        if (q !== c && over[q]) steps.push(Math.abs(T[q]! - T[c]!));
      }
    }
    if (open < high * RULE.through) return;
    steps.sort((a, b) => a - b);
    if (lump.length >= RULE.few && steps[steps.length >> 1]! <= RULE.rough) return;
    for (const c of lump) {
      T[c] = -Infinity;
      over[c] = 0;
    }
  });
}

/** 이어진 덩어리마다 가장 높이 솟은 곳을 재어 바위만 남긴다. */
function tallLumps(mask: Uint8Array, T: Float32Array, ground: Float32Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  eachLump(mask, T, ground, w, h, (lump, peak) => {
    if (peak > RULE.tall) for (const c of lump) out[c] = 1;
  });
  return out;
}

/** 이어진(대각선 포함) 덩어리마다 use(칸 번호들, 가장 높이 솟은 곳). */
function eachLump(mask: Uint8Array, T: Float32Array, ground: Float32Array, w: number, h: number, use: (lump: number[], peak: number) => void): void {
  const seen = new Uint8Array(mask.length);
  const stack: number[] = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    const lump: number[] = [];
    let peak = 0;
    seen[s] = 1;
    stack.push(s);
    while (stack.length > 0) {
      const c = stack.pop()!;
      lump.push(c);
      peak = Math.max(peak, T[c]! - ground[c]!);
      const i = c % w;
      const j = (c - i) / w;
      for (let b = Math.max(0, j - 1); b <= Math.min(h - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(w - 1, i + 1); a++) {
        const q = b * w + a;
        if (!mask[q] || seen[q]) continue;
        seen[q] = 1;
        stack.push(q);
      }
    }
    use(lump, peak);
  }
}

/** 쓸 자리의 빈 칸을 가까운 점으로 메운다: 이웃 가운데 가장 높은 것(탑 위) — 벽이 바깥으로 자라지 않게 양쪽에 점이 있는 칸부터. */
function fillGaps(T: Float32Array, use: Uint8Array, ground: Float32Array, w: number, h: number): void {
  let empty: number[] = [];
  for (let c = 0; c < T.length; c++) {
    if (T[c] !== -Infinity) continue;
    if (use[c]) empty.push(c);
    else T[c] = ground[c]!;
  }
  for (let round = 0; empty.length > 0 && round < 40; round++) {
    const next: number[] = [];
    const set: [number, number][] = [];
    for (const c of empty) {
      const i = c % w;
      const j = (c - i) / w;
      const near: number[] = [];
      for (let b = Math.max(0, j - 1); b <= Math.min(h - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(w - 1, i + 1); a++) {
        const v = T[b * w + a]!;
        if (v !== -Infinity) near.push(v);
      }
      if (near.length < (round === 0 ? 3 : 1)) next.push(c);
      else set.push([c, near.sort((a, b) => a - b)[near.length >> 1]!]);
    }
    for (const [c, v] of set) T[c] = v;
    empty = next;
  }
  for (const c of empty) T[c] = ground[c]!;
}

/** r칸 넓힌다(네모). */
export function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const pass = (src: Uint8Array, count: number, stride: number, lines: number, hop: number): Uint8Array => {
    const out = new Uint8Array(src.length);
    for (let l = 0; l < lines; l++) {
      let last = -Infinity;
      for (let i = 0; i < count; i++) {
        if (src[l * hop + i * stride]) last = i;
        if (i - last <= r) out[l * hop + i * stride] = 1;
      }
      last = Infinity;
      for (let i = count - 1; i >= 0; i--) {
        if (src[l * hop + i * stride]) last = i;
        if (last - i <= r) out[l * hop + i * stride] = 1;
      }
    }
    return out;
  };
  return pass(pass(mask, w, 1, h, w), h, w, w, 1);
}

/** 가우스 흐림(σ = s칸). */
export function blur(src: ArrayLike<number>, w: number, h: number, s: number): Float32Array {
  const r = Math.max(1, Math.ceil(s * 3));
  const k = Float32Array.from({ length: r * 2 + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * s * s)));
  const total = k.reduce((a, v) => a + v, 0);
  const pass = (from: ArrayLike<number>, count: number, stride: number, lines: number, hop: number): Float32Array => {
    const out = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < count; i++) {
      let v = 0;
      for (let q = -r; q <= r; q++) v += k[q + r]! * from[l * hop + Math.min(count - 1, Math.max(0, i + q)) * stride]!;
      out[l * hop + i * stride] = v / total;
    }
    return out;
  };
  return pass(pass(src, w, 1, h, w), h, w, w, 1);
}
