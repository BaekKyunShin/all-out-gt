import { describe, expect, it } from 'vitest';
import { DMath } from './detMath';

const f64 = new Float64Array(1);
const i64 = new BigInt64Array(f64.buffer);
/** 두 배정밀도 값 사이의 ulp 수(부호 넘는 경우 포함). */
function ulps(a: number, b: number): number {
  const ord = (x: number): bigint => {
    f64[0] = x;
    const v = i64[0]!;
    return v < 0n ? -(v & 0x7fffffffffffffffn) : v;
  };
  const d = ord(a) - ord(b);
  return Number(d < 0n ? -d : d);
}
function close(got: number, want: number, maxUlps: number, abs = 1e-17): boolean {
  if (Number.isNaN(want)) return Number.isNaN(got);
  if (got === want) return true;
  return ulps(got, want) <= maxUlps || Math.abs(got - want) <= abs;
}
/** 결정론적 표본(시드 고정 선형 합동). */
function samples(n: number, lo: number, hi: number): number[] {
  let s = 12345;
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    out.push(lo + ((hi - lo) * s) / 0xffffffff);
  }
  return out;
}

describe('DMath — Math와 거의 같은 값', () => {
  const cases: [string, (x: number) => number, (x: number) => number, number, number, number][] = [
    ['sin', DMath.sin, Math.sin, -60, 60, 2],
    ['cos', DMath.cos, Math.cos, -60, 60, 2],
    ['tan', DMath.tan, Math.tan, -1.5, 1.5, 4],
    ['atan', DMath.atan, Math.atan, -50, 50, 2],
    ['acos', DMath.acos, Math.acos, -1, 1, 2],
    ['exp', DMath.exp, Math.exp, -40, 40, 2],
    ['log', DMath.log, Math.log, 1e-6, 1e6, 2],
  ];
  for (const [name, mine, ref, lo, hi, tol] of cases) {
    it(`${name}: 표본 2만 개가 ${tol} ulp 안`, () => {
      for (const x of samples(20000, lo, hi)) expect(close(mine(x), ref(x), tol), `${name}(${x})`).toBe(true);
    });
  }
  it('atan2: 네 사분면 표본', () => {
    const ys = samples(200, -30, 30);
    const xs = samples(200, -30, 30).reverse();
    for (const y of ys) for (const x of xs) expect(close(DMath.atan2(y, x), Math.atan2(y, x), 2), `atan2(${y}, ${x})`).toBe(true);
  });
  it('pow: x ≥ 0, 흔한 지수에서 상대 1e-14 안', () => {
    for (const x of samples(2000, 0, 50)) {
      for (const y of [0.25, 0.5, 1.5, 2.4, 3, -1.2]) {
        const want = Math.pow(x, y);
        expect(Math.abs(DMath.pow(x, y) - want) <= Math.abs(want) * 1e-14 + 1e-300, `pow(${x}, ${y})`).toBe(true);
      }
    }
  });
  it('hypot2·hypot3', () => {
    expect(DMath.hypot2(3, 4)).toBe(5);
    expect(DMath.hypot3(2, 3, 6)).toBe(7);
  });
  it('FreeBSD msun 원본(FMA 없이 컴파일)과 비트까지 같다 — 대표값', () => {
    // 기대값은 FreeBSD lib/msun/src를 cc -O2 -ffp-contract=off로 컴파일해 낸 값. sin·cos 앞 세 개는 π/2 조각 빼기의
    // 둘째·셋째 단계를 원본대로 나누지 않으면(늘 셋 다 돌리면) 1 ulp 어긋나는 자리, 1.6e6 근처는 2π 어림 빼기가 끼면 크게 어긋나는 자리.
    const want: [string, (x: number) => number, number, number][] = [
      ['sin', DMath.sin, -2.2099868439619215, -0.8025789144976079],
      ['sin', DMath.sin, 81842.68019102525, -0.8674094711801338],
      ['sin', DMath.sin, -1621171.7649794116, -0.000015797338750633408],
      ['sin', DMath.sin, 3.141592653589793, 1.2246467991473532e-16],
      ['cos', DMath.cos, -4.058239376047908, -0.6084846186282385],
      ['cos', DMath.cos, 468.9525430202302, -0.6560391784874409],
      ['cos', DMath.cos, -1626347.5388950102, -0.000003012111518779444],
      ['cos', DMath.cos, 4.71238898038469, -1.8369701987210297e-16],
      ['atan', DMath.atan, 3.149223515648103, 1.2633277473986717],
      ['atan', DMath.atan, -0.3, -0.2914567944778671],
      ['acos', DMath.acos, -0.5072875879529664, 2.1028307260995787],
      ['acos', DMath.acos, 0.9, 0.45102681179626236],
      ['exp', DMath.exp, -29.43078971766277, 1.6533714252347507e-13],
      ['exp', DMath.exp, -700, 9.85967654375977e-305],
      ['log', DMath.log, 1.2805169930869924, 0.24726389723474756],
      ['log', DMath.log, 0.999, -0.0010005003335835344],
      ['exp', DMath.exp, 709.7, 1.6549840276802644e308], // k = 1024 경로
      ['exp', DMath.exp, -740, 4.2e-322], // 비정규 결과
      ['log', DMath.log, 5e-324, -744.4400719213812], // 비정규 입력
      ['acos', DMath.acos, 1e-18, 1.5707963267948966], // 2^-57 아래
    ];
    for (const [name, f, x, y] of want) expect(f(x), `${name}(${x})`).toBe(y);
    expect(DMath.atan2(27.01229110241983, -10.320058126337987)).toBe(1.9357338456847082);
    expect(DMath.atan2(-3, -4)).toBe(-2.498091544796509);
    expect(DMath.atan2(1.55302519520227e-25, -1.0188847268856326e-43)).toBe(1.5707963267948968);
    expect(DMath.atan2(1e300, 1e-300)).toBe(1.5707963267948966); // |y/x| > 2^60
    expect(DMath.atan2(1e-300, -1e300)).toBe(3.141592653589793); // x < 0 · |y/x| < 2^-60
    // atan2 빠른 길(|y/x|가 2^±50 안)의 경계 앞뒤 1 ulp · 비정규 · x = −0. 기대값은 빠른 길을 넣기 전 DMath(5261f78, 원본 갈래 그대로)로 낸 값
    const atan2Want: [number, number, number][] = [
      [3377699720527871.5, 3, 1.5707963267948957], // |y/x| = 2^50 − 1 ulp
      [-3377699720527871.5, -3, -1.5707963267948977],
      [3377699720527872, 3, 1.5707963267948957], // |y/x| = 2^50, 사분면 넷
      [-3377699720527872, 3, -1.5707963267948957],
      [3377699720527872, -3, 1.5707963267948977],
      [-3377699720527872, -3, -1.5707963267948977],
      [3377699720527872.5, 3, 1.5707963267948957], // 2^50 + 1 ulp
      [-3377699720527872.5, -3, -1.5707963267948977],
      [2.6645352591003753e-15, 3, 8.881784197001251e-16], // |y/x| = 2^-50 − 1 ulp
      [-2.6645352591003753e-15, -3, -3.1415926535897922],
      [2.6645352591003757e-15, 3, 8.881784197001252e-16], // |y/x| = 2^-50, 사분면 넷
      [-2.6645352591003757e-15, 3, -8.881784197001252e-16],
      [2.6645352591003757e-15, -3, 3.1415926535897922],
      [-2.6645352591003757e-15, -3, -3.1415926535897922],
      [2.664535259100376e-15, 3, 8.881784197001254e-16], // 2^-50 + 1 ulp
      [-2.664535259100376e-15, -3, -3.1415926535897922],
      [1e-310, 5e-324, 1.5707963267948473], // 비정규
      [5e-324, 1e-310, 4.9406564584124806e-14],
      [-1e-310, -5e-324, -1.570796326794946],
      [1, -0, 1.5707963267948966],
      [-1, -0, -1.5707963267948966],
    ];
    for (const [y, x, z] of atan2Want) expect(DMath.atan2(y, x), `atan2(${y}, ${x})`).toBe(z);
    expect(DMath.exp(1)).toBe(Math.E); // 원본(1 ulp 큼)과 달리 정확히 e
  });
  it('아주 큰 x(2^20·π/2 이상, 시뮬레이션 밖)도 sin·cos가 단위원 위의 값', () => {
    for (const x of [1.7e6, -1e10, 1e15, 1e17, 2 ** 53 * 6.283185307179586, 1e300, -Number.MAX_VALUE]) {
      const s = DMath.sin(x);
      const c = DMath.cos(x);
      expect(Math.abs(s) <= 1 && Math.abs(c) <= 1, `sin·cos(${x}) = ${s}, ${c}`).toBe(true);
      expect(Math.abs(s * s + c * c - 1), `sin² + cos² (${x})`).toBeLessThan(1e-15);
    }
  });
  it('특수값', () => {
    expect(DMath.sin(0)).toBe(0);
    expect(Object.is(DMath.sin(-0), -0)).toBe(true);
    expect(DMath.cos(0)).toBe(1);
    expect(DMath.sin(Infinity)).toBeNaN();
    expect(DMath.exp(0)).toBe(1);
    expect(DMath.exp(-Infinity)).toBe(0);
    expect(DMath.exp(Infinity)).toBe(Infinity);
    expect(DMath.log(1)).toBe(0);
    expect(DMath.log(0)).toBe(-Infinity);
    expect(DMath.log(-1)).toBeNaN();
    expect(DMath.acos(1)).toBe(0);
    expect(DMath.acos(-1)).toBe(Math.PI);
    expect(DMath.acos(2)).toBeNaN();
    expect(DMath.atan2(0, -1)).toBe(Math.PI);
    expect(DMath.atan2(-0, -1)).toBe(-Math.PI);
    expect(DMath.atan2(1, 0)).toBe(Math.PI / 2);
    expect(DMath.pow(2, 0)).toBe(1);
    expect(DMath.pow(0, 2)).toBe(0);
    expect(DMath.pow(-2, 3)).toBeCloseTo(-8, 12);
    expect(DMath.pow(-2, 0.5)).toBeNaN();
  });
});

describe('DMath.sincos(같은 x의 sin·cos를 한 번의 줄이기로)', () => {
  it('sin(x)·cos(x)와 비트까지 같다 — 줄이지 않는 작은 값·π/2 배수 옆·사분면 넷·큰 값·특수값', () => {
    const near = (x: number): number[] => {
      const out: number[] = [];
      for (let k = -2; k <= 2; k++) out.push(x + k * Number.EPSILON * Math.abs(x));
      return out;
    };
    const xs = [
      0, -0, 1e-9, -1e-9, 0.5, -0.78, 0.7853984832763672, 1e6, -1647099.3291652855, 1e9, 1e300, NaN, Infinity, -Infinity, 5e-324,
      ...Array.from({ length: 40 }, (_, n) => near((n - 20) * (Math.PI / 2))).flat(),
      ...samples(5000, -60, 60),
    ];
    const out = { sin: 0, cos: 0 };
    for (const x of xs) {
      expect(DMath.sincos(x, out), `sincos(${x})`).toBe(out);
      expect(Object.is(out.sin, DMath.sin(x)), `sin(${x})`).toBe(true);
      expect(Object.is(out.cos, DMath.cos(x)), `cos(${x})`).toBe(true);
    }
  });
});
