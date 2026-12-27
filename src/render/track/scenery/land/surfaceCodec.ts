import { codeInt, IntModel, probabilities, RangeReader, RangeWriter, type Coder } from './rangeCoder.ts';

/**
 * 구운 겉면(절벽·땅)을 작게 담는 법. 잃는 것은 없다 — 풀면 삼각형마다 자리·방향·하늘이 그대로고, 차례만 바뀐다.
 * 1. 삼각형을 겉면을 따라 번지는 차례로 다시 적는다. 다음 삼각형은 열린 변에 맞닿은 것이라 「새 꼭짓점인가, 양옆의 어느 꼭짓점인가」만 적으면 된다(꼭짓점 번호를 적지 않는다).
 * 2. 새 꼭짓점은 맞닿은 삼각형을 뒤집어 놓은 자리에서 어긋난 만큼만, 방향은 이웃과 달라진 만큼만 적는다.
 * 3. 어긋남의 크기는 둘레 삼각형의 크기를 보면 짐작할 수 있다 → 그 짐작마다 확률을 따로 배우는 산술 부호(rangeCoder.ts)로 적는다.
 * 짐작은 쓰는 쪽(Node)과 읽는 쪽(브라우저)에서 비트까지 같아야 한다 → 사칙연산·제곱근·반올림만 쓴다.
 */
export interface Surface {
  /** 눈금 자리 x·y·z. 한 자리에 꼭짓점 하나다(그림 조각이 갈리는 자리도). */
  position: Uint16Array;
  /** 면 방향: 길이가 one인 정수 벡터. */
  normal: Int16Array;
  one: number;
  /** 하늘이 보이는 몫(0~127) × 2 + 표시. */
  sky: Uint8Array;
  index: Uint32Array;
  /** 삼각형마다 그림 조각의 번호(절벽만). */
  patch?: Uint16Array;
}

/** 열린 변에 맞닿은 것. */
const EDGE = 0;
const FRESH = 1;
const LEFT = 2;
const RIGHT = 3;
const OTHER = 4;

/** 값의 자릿수(0 → 0). */
const digits = (v: number): number => (v === 0 ? 0 : 32 - Math.clz32(v));
const near = (a: number, b: number): number => (a > b ? a - b : b - a);

/** 겉면에서 쓰는 확률표. */
class Models {
  readonly seat = [new IntModel(40), new IntModel(40), new IntModel(40)] as const;
  readonly lean = new IntModel(32);
  readonly crown = new IntModel(16);
  readonly open = new IntModel(12);
  readonly far = new IntModel(2);
  readonly mark = probabilities(4);
  readonly fresh = probabilities(3);
  readonly next = probabilities(10 * 10 * 5 * 3 * 4);
  readonly piece = probabilities(4);
}

/** 쓰는 쪽만 아는 것: 다음에 올 것이 무엇인지. */
interface Source {
  surface: Surface;
  /** 방향 있는 변(a → b)을 가진 삼각형(없으면 undefined). */
  edges: Map<number, number>;
}

/** 쓰는 쪽과 읽는 쪽이 같이 걷는 길. src가 있으면 적고, 없으면 읽는다. */
function walk(io: Coder, n: number, count: number, one: number, pieces: boolean, src?: Source): Surface {
  const out: Surface = { position: new Uint16Array(n * 3), normal: new Int16Array(n * 3), one, sky: new Uint8Array(n), index: new Uint32Array(count * 3), ...(pieces && { patch: new Uint16Array(count) }) };
  const { position: P, normal: N, sky: S, index } = out;
  const m = new Models();
  /** 쓰는 쪽: 원래 번호 ↔ 나온 차례. */
  const place = src && new Int32Array(n).fill(-1);
  const from = src && new Int32Array(n);
  const done = src && new Uint8Array(count);
  let made = 0;
  let built = 0;

  // 열린 변: 시작·끝·맞은편·삼각형. 꼭짓점마다 시작하는 것과 끝나는 것을 꿰어 둔다.
  const cap = count * 3;
  const [gA, gB, gO, gT, byStart, byEnd] = Array.from({ length: 6 }, () => new Int32Array(cap)) as [Int32Array, Int32Array, Int32Array, Int32Array, Int32Array, Int32Array];
  const shut = new Uint8Array(cap);
  const starts = new Int32Array(n).fill(-1);
  const ends = new Int32Array(n).fill(-1);
  let gates = 0;
  /** 닿은 삼각형 수(9까지)와, 겉면의 가장자리에 놓였는지. */
  const deg = new Uint8Array(n);
  const rim = new Uint8Array(n);

  const openGate = (a: number, b: number, o: number, t: number): void => {
    for (let g = starts[b]!; g >= 0; g = byStart[g]!) if (!shut[g] && gB[g] === a) {
      shut[g] = 1;
      return;
    }
    const g = gates++;
    gA[g] = a;
    gB[g] = b;
    gO[g] = o;
    gT[g] = t;
    byStart[g] = starts[a]!;
    starts[a] = g;
    byEnd[g] = ends[b]!;
    ends[b] = g;
  };
  /** 열린 변을 따라 v의 앞·뒤에 있는 꼭짓점. */
  const before = (v: number): number => {
    for (let g = ends[v]!; g >= 0; g = byEnd[g]!) if (!shut[g]) return gA[g]!;
    return -1;
  };
  const after = (v: number): number => {
    for (let g = starts[v]!; g >= 0; g = byStart[g]!) if (!shut[g]) return gB[g]!;
    return -1;
  };

  /** 새 꼭짓점. a·b = 맞닿은 변, o = 그 맞은편(없으면 −1). real = 쓰는 쪽의 원래 번호. */
  const vertex = (a: number, b: number, o: number, real: number): number => {
    const v = made++;
    const q = v * 3;
    const r = real * 3;
    const s = src?.surface;
    if (place) {
      place[real] = v;
      from![v] = real;
    }
    const [A, B, O] = [a * 3, b * 3, o * 3];
    // 방향: 두 이웃의 가운데에서 어긋난 만큼. 가장 긴 성분은 나머지 둘에서 나온다.
    let [px, py, pz, rough] = [0, one, 0, 0];
    if (b >= 0) {
      px = N[A]! + N[B]!;
      py = N[A + 1]! + N[B + 1]!;
      pz = N[A + 2]! + N[B + 2]!;
      rough = 1 + Math.min(12, digits(Math.round(((near(N[A]!, N[B]!) + near(N[A + 1]!, N[B + 1]!) + near(N[A + 2]!, N[B + 2]!)) * 254) / one)));
    } else if (a >= 0 || v > 0) {
      const k = a >= 0 ? A : q - 3;
      [px, py, pz] = [N[k]!, N[k + 1]!, N[k + 2]!];
    }
    const l = one / (Math.sqrt(px * px + py * py + pz * pz) || 1);
    const p = [px * l, py * l, pz * l] as const;
    const [ax, ay, az] = [Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])];
    const main = ax > ay ? (ax > az ? 0 : 2) : ay > az ? 1 : 2;
    const [i, j] = main === 0 ? [1, 2] : main === 1 ? [0, 2] : [0, 1];
    const [gi, gj] = [Math.round(p[i]!), Math.round(p[j]!)];
    const di = codeInt(io, m.lean, rough, s ? s.normal[r + i]! - gi : 0);
    const ni = gi + di;
    const nj = gj + codeInt(io, m.lean, 14 + Math.min(8, digits(Math.abs(di))) + (rough > 6 ? 9 : 0), s ? s.normal[r + j]! - gj : 0);
    const rest = Math.round(Math.sqrt(Math.max(0, one * one - ni * ni - nj * nj)));
    const gm = p[main]! < 0 ? -rest : rest;
    const nm = gm + codeInt(io, m.crown, Math.min(15, Math.floor((rest * 16) / one)), s ? s.normal[r + main]! - gm : 0);
    N[q + i] = ni;
    N[q + j] = nj;
    N[q + main] = nm;
    // 자리: 맞닿은 삼각형을 뒤집어 놓은 곳에서 어긋난 만큼.
    for (let c = 0; c < 3; c++) {
      let guess = 0;
      let ctx = 0;
      if (o >= 0) {
        const [x, y, z] = [P[A + c]!, P[B + c]!, P[O + c]!];
        guess = x + y - z;
        ctx = 20 + digits(Math.max(near(x, y), near(x, z), near(y, z)));
      } else if (b >= 0) {
        guess = (P[A + c]! + P[B + c]!) >> 1;
        ctx = 1 + digits(near(P[A + c]!, P[B + c]!));
      } else if (a >= 0) guess = P[A + c]!;
      else if (v > 0) guess = P[q - 3 + c]!;
      P[q + c] = guess + codeInt(io, m.seat[c as 0 | 1 | 2], ctx, s ? s.position[r + c]! - guess : 0);
    }
    // 하늘: 두 이웃의 가운데에서.
    const sa = a >= 0 ? S[a]! : v > 0 ? S[v - 1]! : 0;
    const sb = b >= 0 ? S[b]! : sa;
    const mid = ((sa >> 1) + (sb >> 1) + 1) >> 1;
    const part = mid + codeInt(io, m.open, digits(near(sa >> 1, sb >> 1)), s ? (s.sky[real]! >> 1) - mid : 0);
    S[v] = part * 2 + io.bit(m.mark, (sa & 1) * 2 + (sb & 1), s ? s.sky[real]! & 1 : 0);
    return v;
  };

  // 그림 조각: 맞닿은 삼각형과 같거나, 처음 나온 조각이거나, 앞에 나온 조각이다.
  const order: number[] = [];
  const known = new Map<number, number>();
  const piece = (t: number, beside: number, real: number): void => {
    if (!out.patch) return;
    const want = src ? src.surface.patch![real]! : 0;
    if (beside >= 0) {
      const side = out.patch[beside]!;
      if (!io.bit(m.piece, 0, want === side ? 0 : 1)) {
        out.patch[t] = side;
        return;
      }
    }
    const seen = known.get(want);
    if (io.bit(m.piece, 1, seen === undefined ? 1 : 0)) {
      const id = src ? want : io.raw(16, 0);
      if (src) io.raw(16, id);
      known.set(id, order.length);
      order.push(id);
      out.patch[t] = id;
    } else out.patch[t] = order[io.raw(digits(order.length - 1), seen ?? 0)]!;
  };

  const add = (a: number, b: number, c: number): number => {
    const t = built++;
    index[t * 3] = a;
    index[t * 3 + 1] = b;
    index[t * 3 + 2] = c;
    for (const v of [a, b, c]) if (deg[v]! < 9) deg[v]!++;
    return t;
  };

  let seed = 0;
  let head = 0;
  while (built < count) {
    // 덩어리마다 첫 삼각형.
    if (src) while (done![seed]) seed++;
    const got = [-1, -1, -1];
    for (let e = 0; e < 3; e++) {
      const real = src ? src.surface.index[seed * 3 + e]! : 0;
      const at = place ? place[real]! : 0;
      if (io.bit(m.fresh, e, at < 0 ? 1 : 0)) got[e] = vertex(got[0]!, e === 2 ? got[1]! : -1, -1, real);
      else got[e] = made - codeInt(io, m.far, 0, made - at);
    }
    const [a, b, c] = got as [number, number, number];
    if (src) done![seed] = 1;
    const first = add(a, b, c);
    piece(first, -1, seed);
    openGate(a, b, c, first);
    openGate(b, c, a, first);
    openGate(c, a, b, first);
    let last = FRESH;
    for (; head < gates; head++) {
      if (shut[head]) continue;
      shut[head] = 1;
      const [u, w] = [gA[head]!, gB[head]!];
      const [left, right] = [before(u), after(w)];
      let kind = EDGE;
      let real = 0;
      let tri = 0;
      let at = -1;
      if (src) {
        const [ru, rw] = [from![u]!, from![w]!];
        const t = src.edges.get(rw * n + ru);
        if (t !== undefined && !done![t]) {
          tri = t;
          const ix = src.surface.index;
          real = [0, 1, 2].map((e) => ix[t * 3 + e]!).find((v) => v !== ru && v !== rw)!;
          at = place![real]!;
          kind = at < 0 ? FRESH : at === left ? LEFT : at === right ? RIGHT : OTHER;
          done![t] = 1;
        }
      }
      const row = (((deg[u]! * 10 + deg[w]!) * 5 + last) * 3 + rim[u]! + rim[w]!) * 4;
      if (io.bit(m.next, row, kind === FRESH ? 1 : 0)) kind = FRESH;
      else if (io.bit(m.next, row + 1, kind === LEFT ? 1 : 0)) kind = LEFT;
      else if (io.bit(m.next, row + 2, kind === RIGHT ? 1 : 0)) kind = RIGHT;
      else kind = io.bit(m.next, row + 3, kind === OTHER ? 1 : 0) ? OTHER : EDGE;
      last = kind;
      if (kind === EDGE) {
        rim[u] = 1;
        rim[w] = 1;
        continue;
      }
      const v = kind === FRESH ? vertex(u, w, gO[head]!, real) : kind === LEFT ? left : kind === RIGHT ? right : made - codeInt(io, m.far, 1, made - at);
      const t = add(w, u, v);
      piece(t, gT[head]!, tri);
      openGate(u, v, w, t);
      openGate(v, w, u, t);
    }
  }
  return out;
}

const HEAD = 11;

export function encodeSurface(s: Surface): Uint8Array {
  const n = s.sky.length;
  const count = s.index.length / 3;
  const edges = new Map<number, number>();
  for (let t = 0; t < count; t++) for (let e = 0; e < 3; e++) {
    const k = s.index[t * 3 + e]! * n + s.index[t * 3 + ((e + 1) % 3)]!;
    if (!edges.has(k)) edges.set(k, t);
  }
  const io = new RangeWriter();
  walk(io, n, count, s.one, s.patch !== undefined, { surface: s, edges });
  const body = io.finish();
  const out = new Uint8Array(HEAD + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, n, true);
  view.setUint32(4, count, true);
  view.setUint16(8, s.one, true);
  view.setUint8(10, s.patch ? 1 : 0);
  out.set(body, HEAD);
  return out;
}

export function decodeSurface(bytes: Uint8Array): Surface {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return walk(new RangeReader(bytes.subarray(HEAD)), view.getUint32(0, true), view.getUint32(4, true), view.getUint16(8, true), view.getUint8(10) === 1);
}
