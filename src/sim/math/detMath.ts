/**
 * 결정론 수학: Math의 초월 함수(sin·cos·atan2·exp·pow·hypot …)는 엔진(V8·JavaScriptCore·SpiderMonkey)마다 마지막 자리가 다를 수 있어,
 * 같은 조작 기록이 브라우저마다 다른 주행을 낸다(온라인 기록판 검증이 깨진다). 여기 함수는 사칙연산·Math.sqrt·반올림류(IEEE 754가 정확한
 * 반올림을 정한다)와 비트 조작만 써서 어느 엔진에서나 비트까지 같다. 정확도(참값 대비)는 대부분 1 ulp 안, tan·atan2는 2 ulp 안,
 * pow는 exp(y·log x)라 |y·ln x|에 비례(흔한 값에서 15 ulp 안팎, 상대 2e-15) — 주행감 그대로.
 * src/sim과 시뮬레이션이 부르는 코드는 Math.sin 등 대신 이것을 쓴다 — src/sim/math/detGuard.test.ts가 지킨다.
 *
 * 알고리즘·계수·분기 경계는 FreeBSD msun(fdlibm)에서 옮겼다. sin·cos·atan·atan2·acos·exp·log는 FMA 없이(-ffp-contract=off) 컴파일한
 * 원본과 비트까지 같다(sin·cos는 |x| < 2^20·π/2, exp(1)만 원본보다 1 ulp 작은 Math.E). 원본의 고위 32비트 비교 경계는 아래 32비트가 0인
 * 경계값과의 크기 비교로 바꿔 썼다(같은 뜻).
 *   Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
 *   Developed at SunPro, a Sun Microsystems, Inc. business.
 *   Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice is preserved.
 */

const view = new DataView(new ArrayBuffer(8));
/** DataView 기본은 큰 끝(big-endian): 0번 = 상위 32비트. 플랫폼 바이트 순서와 무관하다. */
function highWord(x: number): number {
  view.setFloat64(0, x);
  return view.getInt32(0);
}
function lowWord(x: number): number {
  view.setFloat64(0, x);
  return view.getUint32(4);
}
function fromWords(hi: number, lo: number): number {
  view.setUint32(0, hi >>> 0);
  view.setUint32(4, lo >>> 0);
  return view.getFloat64(0);
}
function clearLow(x: number): number {
  view.setFloat64(0, x);
  view.setUint32(4, 0);
  return view.getFloat64(0);
}

// ── sin · cos ────────────────────────────────────────────────────────────
const S1 = -1.66666666666666324348e-1, S2 = 8.33333333332248946124e-3, S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6, S5 = -2.50507602534068634195e-8, S6 = 1.58969099521155010221e-10;
/** k_sin.c: |x| ≲ π/4, y = x의 꼬리(iy = 0이면 무시). */
function kSin(x: number, y: number, iy: 0 | 1): number {
  const z = x * x;
  const w = z * z;
  const r = S2 + z * (S3 + z * S4) + z * w * (S5 + z * S6);
  const v = z * x;
  if (iy === 0) return x + v * (S1 + z * r);
  return x - (z * (0.5 * y - v * r) - y - v * S1);
}
const C1 = 4.16666666666666019037e-2, C2 = -1.38888888888741095749e-3, C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7, C5 = 2.08757232129817482790e-9, C6 = -1.13596475577881948265e-11;
/** k_cos.c */
function kCos(x: number, y: number): number {
  const z = x * x;
  const w = z * z;
  const r = z * (C1 + z * (C2 + z * C3)) + w * w * (C4 + z * (C5 + z * C6));
  const hz = 0.5 * z;
  const v = 1 - hz;
  return v + (1 - v - hz + (z * r - x * y));
}

const INV_PIO2 = 6.36619772367581382433e-1;
/** π/2를 33비트씩 나눈 조각과 꼬리(fdlibm과 같다). PIO2_1T ≈ PIO2_2 + PIO2_2T, PIO2_2T ≈ PIO2_3 + PIO2_3T. */
const PIO2_1 = 1.57079632673412561417, PIO2_1T = 6.07710050650619224932e-11;
const PIO2_2 = 6.07710050630396597660e-11, PIO2_2T = 2.02226624879595063154e-21;
const PIO2_3 = 2.02226624871116645580e-21, PIO2_3T = 8.47842766036889956997e-32;
/** 1.5·2^52: (v + 이것) − 이것 = v를 가장 가까운 정수로(짝수 쪽 반올림, |v| < 2^51). */
const RNINT = 6755399441055744;
const TAU = 6.283185307179586;
/** |x| < 이 값 ⟺ 원본의 고위 워드 ≤ 0x3fe921fb(|x| ≲ π/4, 줄이지 않는다). */
const KERNEL_MAX = 0.7853984832763672;

/**
 * 줄인 값 REM[0] + REM[1] = x − n·π/2(remPio2가 채운다). 모듈의 let 두 개보다 형식 배열이 V8에서 빠르다
 * (다른 함수에서 모듈 let을 읽고 쓸 때마다 초기화 전 접근 검사가 붙는다 — sin·cos가 1.3배쯤 느렸다).
 */
const REM = new Float64Array(2);
/**
 * e_rem_pio2.c: x → n(사분면, 정수)과 나머지(REM[0] + REM[1], |·| ≲ π/4).
 * |x| ≲ 9π/4는 n = ±1~±4를 바로 빼고(π/2 배수 바로 옆의 상쇄 구간만 일반 경로로), 나머지는 Cody–Waite로 π/2 조각을 차례로 뺀다 —
 * 앞 단계에서 자릿수가 많이 사라졌을 때만 다음 조각까지(셋째 단계는 둘째 단계의 반올림 오차가 0일 때만 맞으므로 늘 돌리면 안 된다).
 * |x| ≥ 2^20·π/2는 원본이 Payne–Hanek(k_rem_pio2.c)을 쓰지만 시뮬레이션에 나오지 않는 크기라 옮기지 않았다 —
 * 2π 배수를 먼저 빼서 결정론만 지킨다(정확도는 떨어진다). x는 유한하고 |x| ≥ KERNEL_MAX여야 한다(sin·cos가 거른다).
 */
function remPio2(x: number): number {
  const hx = highWord(x);
  const ix = hx & 0x7fffffff;
  if (ix <= 0x401c463b) {
    // |x| ≲ 9π/4
    let k = 0;
    if (ix <= 0x400f6a7a) {
      if ((ix & 0xfffff) !== 0x921fb) k = ix <= 0x4002d97c ? 1 : 2; // |x| ≈ π/2·1, π/2·2이면 일반 경로
    } else if (ix <= 0x4015fdbc) {
      if (ix !== 0x4012d97c) k = 3; // |x| ≈ 3π/2
    } else if (ix !== 0x401921fb) k = 4; // |x| ≈ 2π
    if (k > 0) {
      const n = hx > 0 ? k : -k;
      const z = x - n * PIO2_1;
      const y0 = z - n * PIO2_1T;
      REM[0] = y0;
      REM[1] = z - y0 - n * PIO2_1T;
      return n;
    }
  } else if (ix >= 0x413921fb) {
    // 2π 배수를 어림으로 빼고 다시(매번 크기가 2^-50배쯤으로 준다). 남은 값이 π/4 안이면 줄일 것이 없다 —
    // 위 지름길은 |x| > π/4를 전제한다(원본도 호출하는 쪽이 거른다).
    const xr = x - TAU * Math.round(x / TAU);
    if (Math.abs(xr) < KERNEL_MAX) {
      REM[0] = xr;
      REM[1] = 0;
      return 0;
    }
    return remPio2(xr);
  }
  const fn = x * INV_PIO2 + RNINT - RNINT;
  let r = x - fn * PIO2_1;
  let w = fn * PIO2_1T; // 첫 단계: 85비트
  const j = ix >> 20;
  let y0 = r - w;
  if (j - ((highWord(y0) >> 20) & 0x7ff) > 16) {
    // 둘째 단계: 118비트
    let t = r;
    w = fn * PIO2_2;
    r = t - w;
    w = fn * PIO2_2T - (t - r - w);
    y0 = r - w;
    if (j - ((highWord(y0) >> 20) & 0x7ff) > 49) {
      // 셋째 단계: 151비트
      t = r;
      w = fn * PIO2_3;
      r = t - w;
      w = fn * PIO2_3T - (t - r - w);
      y0 = r - w;
    }
  }
  REM[0] = y0;
  REM[1] = r - y0 - w;
  return fn;
}

/** s_sin.c */
function sin(x: number): number {
  const ax = Math.abs(x);
  if (ax < KERNEL_MAX) return ax < 1.4901161193847656e-8 ? x : kSin(x, 0, 0); // 2^-26
  if (!Number.isFinite(x)) return NaN;
  switch (remPio2(x) & 3) {
    case 0:
      return kSin(REM[0]!, REM[1]!, 1);
    case 1:
      return kCos(REM[0]!, REM[1]!);
    case 2:
      return -kSin(REM[0]!, REM[1]!, 1);
    default:
      return -kCos(REM[0]!, REM[1]!);
  }
}

/** s_cos.c */
function cos(x: number): number {
  const ax = Math.abs(x);
  if (ax < KERNEL_MAX) return ax < 1.0536709282860102e-8 ? 1 : kCos(x, 0); // 2^-27·√2
  if (!Number.isFinite(x)) return NaN;
  switch (remPio2(x) & 3) {
    case 0:
      return kCos(REM[0]!, REM[1]!);
    case 1:
      return -kSin(REM[0]!, REM[1]!, 1);
    case 2:
      return -kCos(REM[0]!, REM[1]!);
    default:
      return kSin(REM[0]!, REM[1]!, 1);
  }
}

/**
 * sin과 cos를 한 번의 줄이기로(같은 x로 둘 다 쓸 때 — 차 방향 yaw 등). out에 넣어 돌려준다(할당 없음).
 * sin(x)·cos(x)를 따로 부른 것과 비트까지 같다.
 */
function sincos(x: number, out: { sin: number; cos: number }): { sin: number; cos: number } {
  const ax = Math.abs(x);
  if (ax < KERNEL_MAX) {
    out.sin = ax < 1.4901161193847656e-8 ? x : kSin(x, 0, 0);
    out.cos = ax < 1.0536709282860102e-8 ? 1 : kCos(x, 0);
    return out;
  }
  if (!Number.isFinite(x)) {
    out.sin = NaN;
    out.cos = NaN;
    return out;
  }
  const n = remPio2(x) & 3;
  const s = kSin(REM[0]!, REM[1]!, 1);
  const c = kCos(REM[0]!, REM[1]!);
  if (n === 0) {
    out.sin = s;
    out.cos = c;
  } else if (n === 1) {
    out.sin = c;
    out.cos = -s;
  } else if (n === 2) {
    out.sin = -s;
    out.cos = -c;
  } else {
    out.sin = -c;
    out.cos = s;
  }
  return out;
}

/** 시뮬레이션은 tan을 두 번만 쓴다 — k_tan.c 대신 sin/cos로 충분하다(참값과 2 ulp 안). */
function tan(x: number): number {
  return sin(x) / cos(x);
}

// ── atan · atan2 ─────────────────────────────────────────────────────────
/** atan(0.5)·atan(1)·atan(1.5)·atan(∞)의 머리·꼬리와 다항식 계수(배열 대신 이름 — 읽을 때마다 배열 검사가 붙지 않게, atan이 1.4배 빨라졌다). */
const ATAN_HI0 = 4.63647609000806093515e-1, ATAN_HI1 = 7.85398163397448278999e-1, ATAN_HI2 = 9.82793723247329054082e-1, ATAN_HI3 = 1.57079632679489655800;
const ATAN_LO0 = 2.26987774529616870924e-17, ATAN_LO1 = 3.06161699786838301793e-17, ATAN_LO2 = 1.39033110312309984516e-17, ATAN_LO3 = 6.12323399573676603587e-17;
const AT0 = 3.33333333333329318027e-1, AT1 = -1.99999999998764832476e-1, AT2 = 1.42857142725034663711e-1, AT3 = -1.11111104054623557880e-1;
const AT4 = 9.09088713343650656196e-2, AT5 = -7.69187620504482999495e-2, AT6 = 6.66107313738753120669e-2, AT7 = -5.83357013379057348645e-2;
const AT8 = 4.97687799461593236017e-2, AT9 = -3.65315727442169155270e-2, AT10 = 1.62858201153657823623e-2;

/** s_atan.c */
function atan(x: number): number {
  if (x !== x) return x; // NaN
  const ax = Math.abs(x);
  if (ax >= 7.378697629483821e19) return x > 0 ? ATAN_HI3 + ATAN_LO3 : -ATAN_HI3 - ATAN_LO3; // 2^66
  let hi = 0;
  let lo = 0;
  let v = x;
  let reduced = true;
  if (ax < 0.4375) {
    if (ax < 7.450580596923828e-9) return x; // 2^-27
    reduced = false;
  } else if (ax < 1.1875) {
    if (ax < 0.6875) {
      hi = ATAN_HI0;
      lo = ATAN_LO0;
      v = (2 * ax - 1) / (2 + ax);
    } else {
      hi = ATAN_HI1;
      lo = ATAN_LO1;
      v = (ax - 1) / (ax + 1);
    }
  } else if (ax < 2.4375) {
    hi = ATAN_HI2;
    lo = ATAN_LO2;
    v = (ax - 1.5) / (1 + 1.5 * ax);
  } else {
    hi = ATAN_HI3;
    lo = ATAN_LO3;
    v = -1 / ax;
  }
  const z = v * v;
  const w = z * z;
  const s1 = z * (AT0 + w * (AT2 + w * (AT4 + w * (AT6 + w * (AT8 + w * AT10)))));
  const s2 = w * (AT1 + w * (AT3 + w * (AT5 + w * (AT7 + w * AT9))));
  if (!reduced) return v - v * (s1 + s2);
  const r = hi - (v * (s1 + s2) - lo - v);
  return x < 0 ? -r : r;
}

const PI = 3.141592653589793116, PI_LO = 1.2246467991473531772e-16;
const PIO2 = 1.570796326794896558, PIO4 = 7.8539816339744827900e-1;

/** 2^50 · 2^-50: |y/x|가 이 사이면 원본의 지수 차(아래 k)가 −52~51이라 ±60 갈래에 들지 않는다. */
const TWO50 = 1125899906842624, TWOM50 = 8.881784197001252e-16;

/** e_atan2.c */
function atan2(y: number, x: number): number {
  if (x !== x || y !== y) return NaN;
  if (x === 1) return atan(y);
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  // 흔한 경우(둘 다 0·무한이 아니고 |y/x|가 2^±50 안): 원본의 특수값·지수 차 갈래를 모두 지나 atan(|y/x|)에 닿는다 —
  // 고위 워드를 읽지 않고 바로 간다(시뮬레이션의 바퀴 미끄럼각 등, atan2가 1.2배 빨라졌다).
  if (y !== 0 && ay < Infinity && ax < Infinity && ay <= ax * TWO50 && ay >= ax * TWOM50) {
    const r = atan(ay / ax);
    if (x > 0) return y > 0 ? r : -r;
    return y > 0 ? PI - (r - PI_LO) : r - PI_LO - PI;
  }
  const hx = highWord(x);
  const hy = highWord(y);
  let m = ((hy >> 31) & 1) | ((hx >> 30) & 2); // 2·(x 부호) + (y 부호), −0도 음수
  if (y === 0) return m === 2 ? PI : m === 3 ? -PI : y;
  if (x === 0) return hy < 0 ? -PIO2 : PIO2;
  if (!Number.isFinite(x)) {
    if (!Number.isFinite(y)) return m === 0 ? PIO4 : m === 1 ? -PIO4 : m === 2 ? 3 * PIO4 : -3 * PIO4;
    return m === 0 ? 0 : m === 1 ? -0 : m === 2 ? PI : -PI;
  }
  if (!Number.isFinite(y)) return hy < 0 ? -PIO2 : PIO2;
  const k = ((hy & 0x7fffffff) - (hx & 0x7fffffff)) >> 20; // 지수 차
  let z: number;
  if (k > 60) {
    // |y/x| > 2^60
    z = PIO2 + 0.5 * PI_LO;
    m &= 1;
  } else if (hx < 0 && k < -60) z = 0; // x < 0 · |y/x| < 2^-60
  else z = atan(ay / ax);
  switch (m) {
    case 0:
      return z;
    case 1:
      return -z;
    case 2:
      return PI - (z - PI_LO);
    default:
      return z - PI_LO - PI;
  }
}

// ── acos ─────────────────────────────────────────────────────────────────
const PIO2_HI = 1.57079632679489655800, PIO2_LO = 6.12323399573676603587e-17;
const PS0 = 1.66666666666666657415e-1, PS1 = -3.25565818622400915405e-1, PS2 = 2.01212532134862925881e-1;
const PS3 = -4.00555345006794114027e-2, PS4 = 7.91534994289814532176e-4, PS5 = 3.47933107596021167570e-5;
const QS1 = -2.40339491173441421878, QS2 = 2.02094576023350569471, QS3 = -6.88283971605453293030e-1, QS4 = 7.70381505559019352791e-2;
const pOf = (z: number): number => z * (PS0 + z * (PS1 + z * (PS2 + z * (PS3 + z * (PS4 + z * PS5)))));
const qOf = (z: number): number => 1 + z * (QS1 + z * (QS2 + z * (QS3 + z * QS4)));

/** e_acos.c */
function acos(x: number): number {
  const ax = Math.abs(x);
  if (ax >= 1) {
    if (ax === 1) return x > 0 ? 0 : PI + 2 * PIO2_LO;
    return NaN;
  }
  if (ax < 0.5) {
    if (ax < 6.938900521352129e-18) return PIO2_HI + PIO2_LO; // 고위 워드 ≤ 0x3c600000(≈ 2^-57)
    const z = x * x;
    const r = pOf(z) / qOf(z);
    return PIO2_HI - (x - (PIO2_LO - x * r));
  }
  if (x < 0) {
    const z = (1 + x) * 0.5;
    const s = Math.sqrt(z);
    const w = (pOf(z) / qOf(z)) * s - PIO2_LO;
    return PI - 2 * (s + w);
  }
  const z = (1 - x) * 0.5;
  const s = Math.sqrt(z);
  const df = clearLow(s);
  const c = (z - df * df) / (s + df);
  const w = (pOf(z) / qOf(z)) * s + c;
  return 2 * (df + w);
}

// ── exp · log · pow ──────────────────────────────────────────────────────
const LN2_HI = 6.93147180369123816490e-1, LN2_LO = 1.90821492927058770002e-10, INV_LN2 = 1.44269504088896338700;
const P1 = 1.66666666666666019037e-1, P2 = -2.77777777770155933842e-3, P3 = 6.61375632143793436117e-5;
const P4 = -1.65339022054652515390e-6, P5 = 4.13813679705723846039e-8;
const E = 2.718281828459045;
const TWO1023 = 8.98846567431158e307;
const TWOM1000 = 9.332636185032189e-302;

/** e_exp.c */
function exp(x: number): number {
  if (Number.isNaN(x)) return x;
  if (x > 7.09782712893383973096e2) return Infinity;
  if (x < -7.45133219101941108420e2) return 0;
  const ax = Math.abs(x);
  let hi = 0;
  let lo = 0;
  let k = 0;
  if (ax >= 0.3465735912322998) {
    // 고위 워드 > 0x3fd62e42(|x| > ln2/2)
    if (ax < 1.0397205352783203) {
      // 고위 워드 < 0x3ff0a2b2(|x| < 1.5·ln2)
      if (x === 1) return E;
      if (x > 0) {
        hi = x - LN2_HI;
        lo = LN2_LO;
        k = 1;
      } else {
        hi = x + LN2_HI;
        lo = -LN2_LO;
        k = -1;
      }
    } else {
      k = Math.trunc(INV_LN2 * x + (x > 0 ? 0.5 : -0.5));
      hi = x - k * LN2_HI; // k·LN2_HI는 정확하다
      lo = k * LN2_LO;
    }
    x = hi - lo;
  } else if (ax < 3.725290298461914e-9) {
    return 1 + x; // 2^-28
  }
  const t = x * x;
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - ((x * c) / (c - 2) - x);
  const y = 1 - (lo - (x * c) / (2 - c) - hi);
  // 2^k를 곱한다(비트로 만든 2의 거듭제곱 — 정확)
  if (k >= -1021) {
    if (k === 1024) return y * 2 * TWO1023;
    return y * fromWords(0x3ff00000 + (k << 20), 0);
  }
  return y * fromWords(0x3ff00000 + ((k + 1000) << 20), 0) * TWOM1000;
}

const TWO54 = 1.8014398509481984e16;
const LG1 = 6.666666666666735130e-1, LG2 = 3.999999999940941908e-1, LG3 = 2.857142874366239149e-1;
const LG4 = 2.222219843214978396e-1, LG5 = 1.818357216161805012e-1, LG6 = 1.531383769920937332e-1, LG7 = 1.479819860511658591e-1;

/** e_log.c */
function log(x: number): number {
  if (Number.isNaN(x) || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return x;
  let k = 0;
  let hx = highWord(x);
  if (hx < 0x00100000) {
    // 아주 작은 수(비정규): 2^54를 곱해 정규로
    k -= 54;
    x *= TWO54;
    hx = highWord(x);
  }
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  const i = (hx + 0x95f64) & 0x100000;
  x = fromWords(hx | (i ^ 0x3ff00000), lowWord(x)); // x 또는 x/2를 [√2/2, √2)로
  k += i >> 20;
  const f = x - 1;
  const dk = k;
  if ((0x000fffff & (2 + hx)) < 3) {
    // −2^-20 ≤ f < 2^-20
    if (f === 0) return k === 0 ? 0 : dk * LN2_HI + dk * LN2_LO;
    const R = f * f * (0.5 - 0.33333333333333333 * f);
    return k === 0 ? f - R : dk * LN2_HI - (R - dk * LN2_LO - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  const w = z * z;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  const R = t2 + t1;
  if (((hx - 0x6147a) | (0x6b851 - hx)) > 0) {
    const hfsq = 0.5 * f * f;
    return k === 0 ? f - (hfsq - s * (hfsq + R)) : dk * LN2_HI - (hfsq - (s * (hfsq + R) + dk * LN2_LO) - f);
  }
  return k === 0 ? f - s * (f - R) : dk * LN2_HI - (s * (f - R) - dk * LN2_LO - f);
}

/**
 * x^y. 시뮬레이션은 x ≥ 0, 크지 않은 y로만 부른다 → exp(y·log x)(상대 오차 |y·log x|·2^-53 안팎).
 * 음수 x는 정수 y만(나머지 NaN). fdlibm pow의 모든 구석까지 따르지는 않는다.
 */
function pow(x: number, y: number): number {
  if (y === 0) return 1;
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  if (y === 1) return x;
  if (x === 1) return 1;
  if (x === 0) return y > 0 ? 0 : Infinity;
  if (x < 0) {
    if (!Number.isInteger(y)) return NaN;
    const r = exp(y * log(-x));
    return y % 2 === 0 ? r : -r;
  }
  return exp(y * log(x));
}

/** Math.hypot은 엔진마다 계산법이 다르다 → 제곱합의 제곱근(시뮬레이션 값은 넘침 걱정이 없는 크기). */
const hypot2 = (a: number, b: number): number => Math.sqrt(a * a + b * b);
const hypot3 = (a: number, b: number, c: number): number => Math.sqrt(a * a + b * b + c * c);

export const DMath = { sin, cos, sincos, tan, atan, atan2, acos, exp, log, pow, hypot2, hypot3 } as const;
