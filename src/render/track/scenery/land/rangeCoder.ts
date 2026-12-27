/**
 * 구운 자료를 잃는 것 없이 가장 작게 담는 산술 부호: 비트마다 「0일 확률」을 배워 가며 그만큼만 자리를 쓴다(LZMA의 범위 부호와 같은 원리).
 * deflate는 되풀이를 찾지만 구운 땅의 차이값에는 되풀이가 없다 → 값마다 어떤 크기일지 아는 만큼(문맥) 짧게 적는 쪽이 훨씬 작다.
 * 쓰는 쪽(굽기)과 읽는 쪽(게임)이 같은 함수를 지나며 같은 차례로 배운다: 쓰는 쪽은 받은 값을 적고 그대로 돌려주고, 읽는 쪽은 받은 값을 무시하고 읽은 값을 돌려준다.
 */
export interface Coder {
  /** 비트 하나. p = 확률표, k = 그 안의 자리(문맥). */
  bit(p: Uint16Array, k: number, v: number): number;
  /** 고른 n비트(n ≤ 24). */
  raw(n: number, v: number): number;
}

const TOP = 2 ** 24;
/** 확률을 배우는 두 빠르기: 바뀌는 자리는 빨리, 고른 자리는 꼼꼼히. 둘의 평균을 쓴다. */
const QUICK = 4;
const SLOW = 7;

/** 문맥 n개의 확률표(자리마다 두 값, 처음에는 반반). */
export const probabilities = (n: number): Uint16Array => new Uint16Array(n * 2).fill(32768);

/** 0일 몫(1~4094 / 4096). */
const zeroShare = (p: Uint16Array, o: number): number => Math.min(4094, Math.max(1, (p[o]! + p[o + 1]!) >>> 5));

function learn(p: Uint16Array, o: number, v: number): void {
  if (v) {
    p[o]! -= p[o]! >> QUICK;
    p[o + 1]! -= p[o + 1]! >> SLOW;
  } else {
    p[o]! += (65535 - p[o]!) >> QUICK;
    p[o + 1]! += (65535 - p[o + 1]!) >> SLOW;
  }
}

export class RangeWriter implements Coder {
  private low = 0;
  private range = 0xffffffff;
  private held = 0;
  private waiting = 1;
  private readonly out: number[] = [];

  bit(p: Uint16Array, k: number, v: number): number {
    const o = k * 2;
    const bound = (this.range >>> 12) * zeroShare(p, o);
    if (v) {
      this.low += bound;
      this.range -= bound;
    } else this.range = bound;
    learn(p, o, v);
    this.settle();
    return v;
  }

  raw(n: number, v: number): number {
    for (let k = n - 1; k >= 0; k--) {
      this.range >>>= 1;
      if ((v >>> k) & 1) this.low += this.range;
      this.settle();
    }
    return v;
  }

  finish(): Uint8Array {
    for (let k = 0; k < 5; k++) this.shift();
    return Uint8Array.from(this.out);
  }

  private settle(): void {
    while (this.range < TOP) {
      this.range *= 256;
      this.shift();
    }
  }

  /** 맨 위 바이트를 내보낸다. 0xff가 이어지는 동안은 올림이 번질 수 있어 미룬다. */
  private shift(): void {
    if (this.low < 0xff000000 || this.low >= 2 ** 32) {
      const carry = this.low >= 2 ** 32 ? 1 : 0;
      for (let b = this.held; this.waiting > 0; this.waiting--, b = 255) this.out.push((b + carry) & 255);
      this.held = Math.floor(this.low / TOP) & 255;
    }
    this.waiting++;
    this.low = (this.low % TOP) * 256;
  }
}

export class RangeReader implements Coder {
  private readonly bytes: Uint8Array;
  private at = 1;
  private code = 0;
  private range = 0xffffffff;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    for (let k = 0; k < 4; k++) this.code = ((this.code << 8) | bytes[this.at++]!) >>> 0;
  }

  // 비트마다 불리므로 풀어 적는다(zeroShare·learn과 같은 셈).
  bit(p: Uint16Array, k: number, _v: number): number {
    const o = k * 2;
    const a = p[o]!;
    const b = p[o + 1]!;
    let share = (a + b) >>> 5;
    if (share < 1) share = 1;
    else if (share > 4094) share = 4094;
    const bound = (this.range >>> 12) * share;
    let v: number;
    if (this.code < bound) {
      this.range = bound;
      p[o] = a + ((65535 - a) >> QUICK);
      p[o + 1] = b + ((65535 - b) >> SLOW);
      v = 0;
    } else {
      this.code -= bound;
      this.range -= bound;
      p[o] = a - (a >> QUICK);
      p[o + 1] = b - (b >> SLOW);
      v = 1;
    }
    while (this.range < TOP) this.next();
    return v;
  }

  raw(n: number, _v: number): number {
    let v = 0;
    for (let k = 0; k < n; k++) {
      this.range >>>= 1;
      v *= 2;
      if (this.code >= this.range) {
        this.code -= this.range;
        v++;
      }
      while (this.range < TOP) this.next();
    }
    return v;
  }

  private next(): void {
    // 온전한 파일은 끝 바이트까지 꼭 맞게 읽는다. 더 읽으면 받다가 잘린 것이다: 0으로 메우면 엉터리 땅이 서므로 알려서 다시 받게 한다.
    if (this.at >= this.bytes.length) throw new Error('파일이 잘렸다');
    this.range = (this.range << 8) >>> 0;
    this.code = ((this.code << 8) | this.bytes[this.at++]!) >>> 0;
  }
}

/** 자릿수의 상한(0이면 값 0, 17 = 16비트를 넘는 차이까지). */
const DIGITS = 20;

/** 0 가까이 몰린 정수를 적는 표: 자릿수(하나씩 세어) · 부호 · 위 두 자리는 문맥마다 배우고 나머지는 그대로 적는다. */
export class IntModel {
  readonly digits: Uint16Array;
  readonly sign: Uint16Array;
  readonly lead: Uint16Array;

  constructor(contexts: number) {
    this.digits = probabilities(contexts * DIGITS);
    this.sign = probabilities(contexts);
    this.lead = probabilities(contexts * DIGITS * 3);
  }
}

/** 부호 있는 정수 하나(|v| < 2^19). 읽을 때 v는 쓰지 않는다. */
export function codeInt(io: Coder, m: IntModel, context: number, v: number): number {
  const size = v < 0 ? -v : v;
  const want = size === 0 ? 0 : 32 - Math.clz32(size);
  const row = context * DIGITS;
  let n = 0;
  while (n < DIGITS - 1 && io.bit(m.digits, row + n, want > n ? 1 : 0)) n++;
  if (n === 0) return 0;
  const minus = io.bit(m.sign, context, v < 0 ? 1 : 0);
  let out = 1;
  if (n > 1) {
    const o = (row + n) * 3;
    const a = io.bit(m.lead, o, (size >> (n - 2)) & 1);
    out = 2 + a;
    if (n > 2) out = out * 2 + io.bit(m.lead, o + 1 + a, (size >> (n - 3)) & 1);
    if (n > 3) out = out * 2 ** (n - 3) + io.raw(n - 3, size & (2 ** (n - 3) - 1));
  }
  return minus ? -out : out;
}
