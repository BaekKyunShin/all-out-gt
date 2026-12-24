import { CARS } from '../data/cars';
import { SURFACE_GRIP } from '../data/challenge';
import { TRACKS } from '../data/tracks';
import type { TrackDef } from '../data/tracks/types';
import { DEFAULT_STEERING } from '../input/steeringFilter';
import { soloStart } from './race/soloStart';
import { MARK_M, SIM_STEP } from './step';
import { SURFACES } from './track/surfaces';
import { buildTrack } from './track/track';
import { ASSIST_LEVELS, assistsFor } from './vehicle/assistLevels';
import { calibrate } from './vehicle/calibrate';

/**
 * 값의 지문(시험 도구): 물리 입력 지문(simFingerprint.test.ts)과 엔진 간 결정론 시험(determinism.engines.test.ts)이 같이 쓴다.
 * 해시는 순수 TS SHA-256이라 Node·크로미움·WebKit·파이어폭스 어디서나 같은 바이트면 같은 값이다(node:crypto와도 같다 — 옮기기 전 지문 그대로).
 */

const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const utf8 = new TextEncoder();

/** SHA-256(FIPS 180-4), 조각내어 넣을 수 있다. 문자열은 UTF-8로. */
export class Sha256 {
  private readonly h = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  private readonly block = new Uint8Array(64);
  private readonly w = new Int32Array(64);
  private filled = 0;
  /** 넣은 바이트 수. */
  private length = 0;

  update(data: string | Uint8Array): this {
    const bytes = typeof data === 'string' ? utf8.encode(data) : data;
    this.length += bytes.length;
    let i = 0;
    while (i < bytes.length) {
      const n = Math.min(64 - this.filled, bytes.length - i);
      this.block.set(bytes.subarray(i, i + n), this.filled);
      this.filled += n;
      i += n;
      if (this.filled === 64) {
        this.compress();
        this.filled = 0;
      }
    }
    return this;
  }

  /** 끝내고 16진수 64자. 이 뒤로는 쓰지 않는다. */
  hex(): string {
    const bits = this.length * 8;
    const tail = new Uint8Array((this.filled < 56 ? 64 : 128) - this.filled);
    tail[0] = 0x80;
    const d = new DataView(tail.buffer);
    d.setUint32(tail.length - 8, Math.floor(bits / 0x100000000));
    d.setUint32(tail.length - 4, bits >>> 0);
    this.update(tail);
    let out = '';
    for (const x of this.h) out += (x >>> 0).toString(16).padStart(8, '0');
    return out;
  }

  private compress(): void {
    const w = this.w;
    const b = this.block;
    for (let t = 0; t < 16; t++) w[t] = (b[t * 4]! << 24) | (b[t * 4 + 1]! << 16) | (b[t * 4 + 2]! << 8) | b[t * 4 + 3]!;
    for (let t = 16; t < 64; t++) {
      const x = w[t - 15]!;
      const y = w[t - 2]!;
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[t] = (w[t - 16]! + s0 + w[t - 7]! + s1) | 0;
    }
    const h = this.h;
    let a = h[0]!, bb = h[1]!, c = h[2]!, dd = h[3]!, e = h[4]!, f = h[5]!, g = h[6]!, hh = h[7]!;
    for (let t = 0; t < 64; t++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + K[t]! + w[t]!) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      hh = g;
      g = f;
      f = e;
      e = (dd + t1) | 0;
      dd = c;
      c = bb;
      bb = a;
      a = (t1 + t2) | 0;
    }
    h[0] = (h[0]! + a) | 0;
    h[1] = (h[1]! + bb) | 0;
    h[2] = (h[2]! + c) | 0;
    h[3] = (h[3]! + dd) | 0;
    h[4] = (h[4]! + e) | 0;
    h[5] = (h[5]! + f) | 0;
    h[6] = (h[6]! + g) | 0;
    h[7] = (h[7]! + hh) | 0;
  }
}

const num = new DataView(new ArrayBuffer(8));
const numBytes = new Uint8Array(num.buffer);
/** NaN의 비트는 엔진이 마음대로 고를 수 있다 → 한 모양(V8이 쓰는 0x7ff8…, 리틀 엔디언)으로 넣는다. */
const NAN_BYTES = new Uint8Array([0, 0, 0, 0, 0, 0, 0xf8, 0x7f]);

/**
 * 값을 해시에 넣는다: 숫자는 float64 비트(리틀 엔디언, 반올림 없이), 배열·형식 배열은 길이와 함께, 객체(클래스 인스턴스 포함)는 키 순서로.
 * 형식 배열은 바이트 그대로(이 기기의 바이트 순서 — 지금 쓰는 모든 기기가 리틀 엔디언. 그 안의 NaN 비트는 고르지 않는다).
 */
function feed(h: Sha256, v: unknown): void {
  if (typeof v === 'number') {
    num.setFloat64(0, v, true);
    h.update('n').update(Number.isNaN(v) ? NAN_BYTES : numBytes);
  } else if (typeof v === 'string') h.update(`s${v.length}:${v}`);
  else if (typeof v === 'boolean') h.update(v ? 'T' : 'F');
  else if (v === undefined) h.update('u');
  else if (v === null) h.update('z');
  else if (ArrayBuffer.isView(v)) {
    h.update(`a${v.constructor.name}${v.byteLength}:`).update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  } else if (Array.isArray(v)) {
    h.update(`[${v.length}`);
    for (const x of v) feed(h, x);
    h.update(']');
  } else if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).sort();
    h.update(`{${keys.length}`);
    for (const k of keys) {
      feed(h, k);
      feed(h, o[k]);
    }
    h.update('}');
  } else throw new Error(`지문에 넣을 수 없는 값: ${typeof v}`);
}

/** 값의 SHA-256(16진수 64자). */
export function digest(v: unknown): string {
  const h = new Sha256();
  feed(h, v);
  return h.hex();
}

/** 트랙의 공개 표본 배열 전부(형식 배열인 필드)와 길이·간격 + 기록 도전 출발선·시작 자리·시작 부스트(soloStart). */
function trackSamples(def: TrackDef): { samples: Record<string, unknown>; startS: number; grid: unknown; nitro: number } {
  const track = buildTrack(def.layout);
  const samples: Record<string, unknown> = { length: track.length, count: track.count, spacing: track.spacing };
  for (const [k, v] of Object.entries(track)) if (ArrayBuffer.isView(v)) samples[k] = v;
  const start = soloStart({ trackId: def.id, carId: CARS[0]!.id, surface: 'dry', assists: 0 }, track);
  return { samples, startS: start.env.startS, grid: start.grid, nitro: start.nitro };
}

/**
 * 물리 입력: 저장된 조작 기록이 같은 주행을 내는 데 쓰는 데이터 전부를 부분마다(이름 → 값).
 * - car:<id> — 12종 calibrate 결과(차 스펙·목표 성능·엔진 데이터·게임 배수가 모두 여기로 모인다)
 * - surfaceGrip — 노면 접지(SURFACE_GRIP) · assists — 보조 단계마다의 묶음(assistsFor)
 * - track:<id> — trackSamples
 * - constants — SIM_STEP · MARK_M · 키보드 조향 필터(DEFAULT_STEERING) · 노면 종류 표(아스팔트·잔디… 마찰·구름저항)
 */
export function physicsInputs(): Record<string, unknown> {
  const parts: Record<string, unknown> = {};
  for (const spec of CARS) {
    // 차끼리 부딪히는 모양은 뺀다: 혼자 달리는 기록 도전에는 쓰이지 않는다(친구 방은 ROOM_RULES와 방 기준값이 지킨다)
    const { outline: _, ...params } = calibrate(spec);
    parts[`car:${spec.id}`] = params;
  }
  parts.surfaceGrip = SURFACE_GRIP;
  parts.assists = ASSIST_LEVELS.map((level) => [level, assistsFor(level)]);
  for (const def of TRACKS) parts[`track:${def.id}`] = trackSamples(def);
  parts.constants = { SIM_STEP, MARK_M, steering: DEFAULT_STEERING, tireSurfaces: SURFACES };
  return parts;
}

/** physicsInputs의 부분마다 digest. */
export function physicsParts(): Record<string, string> {
  const parts: Record<string, string> = {};
  for (const [name, v] of Object.entries(physicsInputs())) parts[name] = digest(v);
  return parts;
}
