import { Color, Mesh, type InstancedMesh, type Material } from 'three';
import { TEAMS } from '../../../data/teams';
import type { TrackDef } from '../../../data/tracks/types';
import type { Track } from '../../../sim/track/track';
import { HOUSE_SPONSOR, SPONSORS } from '../signage';
import type { BuildingSpot, CityPlan, Overpass, StandSpot } from './cityPlan';
import { buildCrowd, type Spectator } from './crowd';
import { LIGHT_PANEL } from './gantryLights';
import { EMIT, FACE, FLAT, GeoBuilder, SEAT, SIGN, type Paint, type Vec3 } from './venueGeometry';
import {
  DECK,
  GANTRY,
  STAND,
  deckFrame,
  deckLamps,
  gantryFrame,
  deckMembers,
  occupiedSeats,
  pitBays,
  railPosts,
  seatBlocks,
  seatSlots,
  sideStrip,
  standAisles,
  standBoardSponsor,
  standBoards,
  standRows,
  toWorld,
  type Frame,
} from './venueLayout';
import { LAYER, createVenueMaterial } from './venueMaterial';
import { createSignAtlas, signUv, sponsorTiles, teamUv, type SignName, type UvRect } from './venueSigns';

/**
 * 서킷 구조물: 관중석(계단식 좌석·통로·지붕 트러스·대형 화면·관중), 피트 건물(차고·유리 라운지·관제탑),
 * 출발 게이트(트러스 빔·LED·출발 신호등), 고가도로(박스 거더·방호벽·난간·교각·받침·조명).
 * 재질 하나(실사 텍스처 배열 + 정점 칠)로 그리기 3회 + 관중(실사 인물 임포스터) 1회 + 깃발 1회.
 */
export interface Venue {
  meshes: (Mesh | InstancedMesh)[];
  materials: Material[];
  dispose(): void;
}

const lin = (hex: number): Vec3 => {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
};

/**
 * 칠 모음. 텍스처 층의 color는 사진 평균(선형: 콘크리트 0.22 베이지, 거푸집 0.36, 강철 0.49, 지붕 0.31, 셔터 0.46)에
 * 곱하는 선형 배수라 최종 반사율이 실제와 비슷하게(흰 도장 강철 ≈ 0.7, 콘크리트 ≈ 0.33) 맞춘다.
 * rough·metal도 ORM 값에 곱하는 배수.
 */
const P = {
  concrete: { layer: LAYER.concrete, color: [1.35, 1.42, 1.75], rough: 1, metal: 0 },
  terrace: { layer: LAYER.concrete, color: [1.15, 1.2, 1.45], rough: 1, metal: 0 },
  formwork: { layer: LAYER.formwork, color: [1, 1.04, 1.1], rough: 1, metal: 0 },
  steelWhite: { layer: LAYER.steel, color: [1.42, 1.43, 1.45], rough: 1.4, metal: 0.3 },
  steelGrey: { layer: LAYER.steel, color: [0.5, 0.53, 0.56], rough: 1.3, metal: 0.6 },
  steelDark: { layer: LAYER.steel, color: [0.1, 0.11, 0.12], rough: 1.3, metal: 0.5 },
  roofTop: { layer: LAYER.roof, color: [1.75, 1.77, 1.8], rough: 1, metal: 0.5 },
  roofUnder: { layer: LAYER.roof, color: [1.9, 1.9, 1.92], rough: 1, metal: 0.15 },
  cladding: { layer: LAYER.shutter, color: [0.4, 0.46, 0.54], rough: 1, metal: 0.4 },
  shutter: { layer: LAYER.shutter, color: [1.2, 1.22, 1.25], rough: 1, metal: 0.5 },
  balustrade: { layer: FLAT, color: lin(0x93a3b1), rough: 0.05, metal: 0.8 },
  // 실내가 비치는 유리: 아틀라스 실내 그림 + 유리 반사(낮은 거칠기), 밤에는 실내가 밝아진다.
  lounge: { layer: SIGN, color: [0.62, 0.64, 0.68], rough: 0.05, metal: 0.18, emit: [1.5, 1.32, 1.08], emitMode: EMIT.interior },
  deckSoffit: { layer: LAYER.formwork, color: [0.72, 0.74, 0.78], rough: 1, metal: 0 },
  girder: { layer: LAYER.steel, color: [0.86, 0.95, 0.98], rough: 1.3, metal: 0.35 },
  rubber: { layer: FLAT, color: lin(0x161719), rough: 0.85, metal: 0 },
  asphalt: { layer: FLAT, color: lin(0x303235), rough: 0.95, metal: 0 },
  lineWhite: { layer: FLAT, color: lin(0xd6d6d0), rough: 0.7, metal: 0 },
  lineYellow: { layer: FLAT, color: lin(0xdcae22), rough: 0.7, metal: 0 },
  nosing: { layer: FLAT, color: lin(0xe9b820), rough: 0.6, metal: 0 },
  gravel: { layer: FLAT, color: lin(0x6c6c68), rough: 0.95, metal: 0 },
  epoxy: { layer: FLAT, color: lin(0x8d949a), rough: 0.3, metal: 0 },
  interior: { layer: FLAT, color: lin(0x5d636b), rough: 0.7, metal: 0, emit: [0.25, 0.25, 0.25], emitMode: EMIT.led },
  // 가까이서 보이는 차고 안: 이음매가 있는 벽판, 등에서 먼 만큼 어둡다.
  garageWall: { layer: LAYER.formwork, color: [0.62, 0.66, 0.72], rough: 0.8, metal: 0, emit: [0.1, 0.1, 0.1], emitMode: EMIT.led },
  lampHead: { layer: FLAT, color: lin(0x2b2d31), rough: 0.45, metal: 0.5 },
  lampLens: { layer: FLAT, color: lin(0xb8b4a8), rough: 0.3, metal: 0, emit: [9, 7.74, 5.94], emitMode: EMIT.lamp },
  flood: { layer: FLAT, color: lin(0x3a3d42), rough: 0.4, metal: 0.3, emit: [7, 7, 6.6], emitMode: EMIT.lamp },
  strip: { layer: FLAT, color: lin(0xd8d8d0), rough: 0.5, metal: 0, emit: [3, 2.8, 2.4], emitMode: EMIT.lamp },
  garageLight: { layer: FLAT, color: lin(0xffffff), rough: 0.5, metal: 0, emit: [2.2, 2.2, 2.1], emitMode: EMIT.led },
  sign: { layer: SIGN, color: [1, 1, 1], rough: 0.55, metal: 0, emit: [0.3, 0.3, 0.3], emitMode: EMIT.floodlit },
  screen: { layer: FLAT, color: lin(0x060708), rough: 0.25, metal: 0, emit: [1.5, 1.5, 1.5], emitMode: EMIT.screen },
} satisfies Record<string, Paint>;

const SEATS: Paint[] = [lin(0x1f4aa8), lin(0xb3202b)].map((color) => ({ layer: SEAT, color, rough: 0.45, metal: 0 }));

/**
 * z 평면의 간판 사각형(facing −1이면 −z 쪽을 봄). 보는 사람 기준 왼쪽에서 오른쪽으로 글자가 읽히게 u를 맞춘다
 * (−z를 보는 면은 +x가 왼쪽, 거울 좌표계면 반대).
 */
function signQuad(b: GeoBuilder, x0: number, x1: number, y0: number, y1: number, z: number, uv: UvRect, facing: 1 | -1, zTop = z): void {
  const [u0, v0, u1, v1] = uv;
  const flip = facing < 0 !== b.mirrored;
  const a = flip ? u1 : u0;
  const c = flip ? u0 : u1;
  if (facing < 0)
    b.quad([x1, y0, z], [x0, y0, z], [x0, y1, zTop], [x1, y1, zTop], [
      [c, v0],
      [a, v0],
      [a, v1],
      [c, v1],
    ]);
  else
    b.quad([x0, y0, z], [x1, y0, z], [x1, y1, zTop], [x0, y1, zTop], [
      [a, v0],
      [c, v0],
      [c, v1],
      [a, v1],
    ]);
}

/** 후원사 판 i: 남의 상표는 판에 맞춰 늘이고, 자사 판은 로고 비율을 지키는 조각으로 나눠 붙인다(sponsorTiles). */
function sponsorBoard(b: GeoBuilder, x0: number, x1: number, y0: number, y1: number, z: number, i: number, facing: 1 | -1): void {
  const [w, h] = [x1 - x0, y1 - y0];
  for (const t of sponsorTiles(i, w / h)) signQuad(b, x0 + w * t.x0, x0 + w * t.x1, y0 + h * t.y0, y0 + h * t.y1, z, t.uv, facing);
}

const INTERIORS = ['lounge', 'loungeBlinds', 'lounge', 'loungeBar'] as const;

/** 실내가 비치는 유리 벽: tile(m)마다 실내 그림을 바꿔 가며 붙인다(facing은 signQuad와 같음). */
function glazing(b: GeoBuilder, x0: number, x1: number, y0: number, y1: number, z: number, facing: 1 | -1, tile: number, seed: number, zTop = z, only?: SignName): void {
  b.paint(P.lounge);
  const n = Math.max(1, Math.round((x1 - x0) / tile));
  const w = (x1 - x0) / n;
  for (let k = 0; k < n; k++) {
    const uv = signUv(only ?? INTERIORS[(k * 5 + seed) % INTERIORS.length]!);
    // 같은 방만 이어지면(only) 하나 걸러 뒤집어 되풀이가 눈에 덜 띄게.
    signQuad(b, x0 + k * w, x0 + (k + 1) * w, y0, y1, z, only && k % 2 ? [uv[2], uv[1], uv[0], uv[3]] : uv, facing, zTop);
  }
}

/** 국소 좌표계 안에서 (x, z)를 원점으로 y축 둘레로 theta만큼 돌린 좌표계(손잡이 방향 유지). */
function subFrame(f: Frame, x: number, z: number, theta: number): Frame {
  const [ox, , oz] = toWorld(f, x, 0, z);
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return { ox, oy: f.oy, oz, ux: c * f.ux - s * f.vx, uz: c * f.uz - s * f.vz, vx: s * f.ux + c * f.vx, vz: s * f.uz + c * f.vz };
}

/** 점 (wx, wz)의 국소 x(길이 방향 거리). */
function alongOf(f: Frame, wx: number, wz: number): number {
  return (wx - f.ox) * f.ux + (wz - f.oz) * f.uz;
}

/** 관중석: x = 진행 방향, z = 벽에서 바깥쪽, y = 절대 높이. S = 그림자 드리우는 구조, D = 디테일. */
function buildStand(S: GeoBuilder, D: GeoBuilder, track: Track, st: StandSpot, startS: number, seed: number, people: Spectator[]): void {
  const f = sideStrip(track, st.index0, st.index1, st.side);
  const L = f.length;
  const floor = Math.max(f.y0, f.y1) - 0.06;
  const low = Math.min(f.y0, f.y1) - 0.9;
  const Y = (h: number) => floor + h;
  S.setFrame(f);
  D.setFrame(f);
  const rows = standRows();
  const last = rows[rows.length - 1]!;
  const zRows = last.z1;
  const deckTop = last.y + STAND.rise;
  const zBack = zRows + STAND.concourse;
  const zOut = zBack + STAND.backWall;
  const pz = STAND.walkway - 0.25;
  // 지붕: 뒤(zA)에서 앞(zB)으로 조금 올라가는 캔틸레버.
  const zA = zOut + 0.6;
  const zB = 0.6;
  const roofB = 13.6;
  const roofF = 14.9;
  const roofAt = (z: number) => Y(roofB + ((roofF - roofB) * (zA - z)) / (zA - zB));
  const th = 0.16;

  // 앞벽(난간 높이까지) — 앞면에 광고판.
  S.paint(P.concrete).box(0, L, low, Y(STAND.podium + 0.6), pz, STAND.walkway, FACE.nz | FACE.py | FACE.pz);
  // 계단식 줄: 디딤판(윗면) + 챌판(앞면). 줄마다 길게 한 장.
  rows.forEach((r, k) => {
    S.paint(P.terrace).quad([0, Y(r.y), r.z1], [L, Y(r.y), r.z1], [L, Y(r.y), r.z0], [0, Y(r.y), r.z0]);
    if (k > 0) S.paint(P.concrete).quad([L, Y(rows[k - 1]!.y), r.z0], [0, Y(rows[k - 1]!.y), r.z0], [0, Y(r.y), r.z0], [L, Y(r.y), r.z0]);
  });
  // 뒤 통로.
  S.paint(P.concrete).quad([L, Y(last.y), zRows], [0, Y(last.y), zRows], [0, Y(deckTop), zRows], [L, Y(deckTop), zRows]);
  S.paint(P.terrace).quad([0, Y(deckTop), zBack], [L, Y(deckTop), zBack], [L, Y(deckTop), zRows], [0, Y(deckTop), zRows]);
  // 뒷벽: 안쪽 콘크리트, 바깥 외장재.
  const wallTop = roofAt(zBack);
  S.paint(P.concrete).box(0, L, Y(deckTop), wallTop, zBack, zOut, FACE.nz);
  S.paint(P.cladding).box(0, L, low, wallTop, zBack, zOut, FACE.pz | FACE.py);
  // 바깥 벽: 통로 높이의 띠창 + 땅 쪽 출입구.
  glazing(D, 0.6, L - 0.6, Y(deckTop + 0.5), Y(deckTop + 2.3), zOut + 0.02, 1, 3.6, 1);
  for (let x = 14; x < L - 10; x += 26) D.paint(P.interior).quad([x - 2, low + 0.9, zOut + 0.02], [x + 2, low + 0.9, zOut + 0.02], [x + 2, Y(3.2), zOut + 0.02], [x - 2, Y(3.2), zOut + 0.02]);
  // 양 끝 옆벽(경사 윗변).
  const cheek: [number, number][] = [
    [pz, low],
    [zOut, low],
    [zOut, Y(deckTop + 1.15)],
    [zRows, Y(deckTop + 1.15)],
    [pz, Y(STAND.podium + 0.6)],
  ];
  S.paint(P.concrete).extrudeX(cheek, 0, 0.35, true).extrudeX(cheek, L - 0.35, L, true);

  // 지붕: 기둥 + 캔틸레버 트러스 + 도리 + 지붕판 + 앞 처마.
  const nT = Math.max(2, Math.round(L / 11));
  const zCol = zBack - 0.35;
  const top = (z: number) => roofAt(z) - 0.17;
  const yColTop = roofAt(zCol) - 2.6;
  const bot = (z: number) => yColTop + ((roofAt(zB + 0.3) - 0.55 - yColTop) * (zCol - z)) / (zCol - zB - 0.3);
  const panels = 8;
  const pzAt = (j: number) => zCol + ((zB + 0.3 - zCol) * j) / panels;
  for (let k = 0; k <= nT; k++) {
    const x = Math.min(L - 0.8, Math.max(0.8, (k * L) / nT));
    S.paint(P.steelWhite).beam([x, low + 0.6, zCol], [x, yColTop + 0.2, zCol], 0.45, 0.45, false);
    S.beam([x, top(zA), zA], [x, top(zB), zB], 0.24, 0.3);
    S.beam([x, bot(zCol), zCol], [x, bot(zB + 0.3), zB + 0.3], 0.2, 0.26);
    for (let j = 0; j <= panels; j++) {
      const z = pzAt(j);
      S.beam([x, bot(z), z], [x, top(z), z], 0.12, 0.12, false);
      if (j < panels) S.beam([x, bot(z), z], [x, top(pzAt(j + 1)), pzAt(j + 1)], 0.1, 0.1, false);
    }
    // 처마 아래 투광등(밤에 켜짐).
    if (k > 0 && k < nT) S.paint(P.flood).box(x - 1.1, x + 1.1, roofAt(zB) - 1.75, roofAt(zB) - 1.35, zB + 0.2, zB + 0.75, FACE.all & ~FACE.py);
  }
  for (let j = 0; j <= panels; j++) {
    const z = pzAt(j);
    D.paint(P.steelWhite).beam([0, top(z) - 0.12, z], [L, top(z) - 0.12, z], 0.12, 0.2, false);
    if (j === 2 || j === 6) D.paint(P.strip).quad([0, top(z) - 0.225, z - 0.07], [L, top(z) - 0.225, z - 0.07], [L, top(z) - 0.225, z + 0.07], [0, top(z) - 0.225, z + 0.07]);
  }
  S.paint(P.roofTop).quad([0, roofAt(zA) + th, zA], [L, roofAt(zA) + th, zA], [L, roofAt(zB) + th, zB], [0, roofAt(zB) + th, zB]);
  S.paint(P.roofUnder).quad([0, roofAt(zB), zB], [L, roofAt(zB), zB], [L, roofAt(zA), zA], [0, roofAt(zA), zA]);
  S.paint(P.steelWhite).quad([0, roofAt(zA), zA], [L, roofAt(zA), zA], [L, roofAt(zA) + th, zA], [0, roofAt(zA) + th, zA]);
  S.quad([0, roofAt(zB), zB], [0, roofAt(zA), zA], [0, roofAt(zA) + th, zA], [0, roofAt(zB) + th, zB]);
  S.quad([L, roofAt(zA), zA], [L, roofAt(zB), zB], [L, roofAt(zB) + th, zB], [L, roofAt(zA) + th, zA]);
  // 앞 처마(흰 강철) + 후원사 판 + LED 띠.
  const fy0 = roofAt(zB) - 1.25;
  const fy1 = roofAt(zB) + th + 0.3;
  S.paint(P.steelWhite).box(0, L, fy0, fy1, zB - 0.32, zB + 0.05, FACE.all & ~FACE.pz);
  const xStart = alongOf(f, track.px[Math.round(startS / track.spacing) % track.count]!, track.pz[Math.round(startS / track.spacing) % track.count]!);
  for (let x = 6, k = 0; x + 9 < L - 2; x += 12, k++) {
    const name = Math.abs(x + 4.5 - xStart) < 6;
    D.paint(P.sign);
    if (name) signQuad(D, x, x + 9, fy0 + 0.55, fy1 - 0.12, zB - 0.33, signUv('standName'), -1);
    else sponsorBoard(D, x, x + 8.6, fy0 + 0.55, fy1 - 0.12, zB - 0.33, k + 3, -1);
  }
  for (let x = 1.2; x + 4.2 < L - 1; x += 4.4) {
    D.paint(P.screen);
    signQuad(D, x, x + 4.2, fy0 + 0.06, fy0 + 0.5, zB - 0.33, signUv('ribbon'), -1);
  }

  // 대형 화면(16 × 9m): 북쪽 끝 지붕 앞쪽 위로 높이 올려(트랙에서 처마 너머로 보이게) 출발선 쪽으로 돌린다.
  {
    const zs = 6.5;
    const sf = subFrame(f, L - 21, zs, 0.32);
    const yr = roofAt(zs) + th;
    const y0 = yr + 3.6;
    const [w, h] = [8, 9];
    S.setFrame(sf);
    D.setFrame(sf);
    S.paint(P.steelDark).box(-w - 0.35, w + 0.35, y0 - 0.35, y0 + h + 0.35, -0.25, 0.45, FACE.all & ~FACE.ny);
    S.box(-w - 0.35, w + 0.35, y0 - 0.55, y0 - 0.35, -0.6, 0.45, FACE.all);
    for (const lx of [-5.6, 5.6]) {
      S.paint(P.steelGrey).beam([lx, yr - 0.3, 0.1], [lx, y0 - 0.55, 0.1], 0.42, 0.42, false);
      S.beam([lx, yr - 0.3, 4.2], [lx, y0 + 2.2, 0.45], 0.24, 0.24, false);
      S.beam([lx, yr + 1.6, 0.1], [lx, yr + 1.6, 3.2], 0.16, 0.16, false);
    }
    D.paint(P.screen);
    signQuad(D, -w, w, y0, y0 + h, -0.26, signUv('screen'), -1);
    D.paint(P.sign);
    sponsorBoard(D, -w, w, y0 + 2, y0 + h - 2, 0.46, 0, 1);
    S.setFrame(f);
    D.setFrame(f);
  }

  // 좌석(블록별 띠, 좌석 칸 무늬는 셰이더) + 통로 계단·손잡이 + 앞 난간.
  const blocks = seatBlocks(L);
  blocks.forEach(([bx0, bx1]) => {
    const n = Math.floor((bx1 - bx0) / STAND.seatPitch + 1e-9);
    const pad = (bx1 - bx0 - n * STAND.seatPitch) / 2;
    const [x0, x1] = [bx0 + pad, bx1 - pad];
    const u = (x: number) => x - x0;
    const red = Math.abs((bx0 + bx1) / 2 - xStart) < (bx1 - bx0) * 1.2;
    D.paint(SEATS[red ? 1 : 0]!);
    for (const r of rows) {
      const zb = r.z1 - 0.12;
      const [ya, yb, yc] = [Y(r.y + 0.34), Y(r.y + 0.42), Y(r.y + 0.86)];
      D.quad([x1, yb, zb], [x0, yb, zb], [x0, yc, zb + 0.03], [x1, yc, zb + 0.03], [
        [u(x1), 0],
        [u(x0), 0],
        [u(x0), 1],
        [u(x1), 1],
      ]);
      D.quad([x0, yc, zb + 0.09], [x1, yc, zb + 0.09], [x1, yc, zb + 0.03], [x0, yc, zb + 0.03], [
        [u(x0), 1],
        [u(x1), 1],
        [u(x1), 1],
        [u(x0), 1],
      ]);
      D.quad([x0, yb, zb], [x1, yb, zb], [x1, yb, zb - 0.4], [x0, yb, zb - 0.4], [
        [u(x0), 0.35],
        [u(x1), 0.35],
        [u(x1), 0.2],
        [u(x0), 0.2],
      ]);
      D.quad([x1, ya, zb - 0.4], [x0, ya, zb - 0.4], [x0, yb, zb - 0.4], [x1, yb, zb - 0.4], [
        [u(x1), 0.1],
        [u(x0), 0.1],
        [u(x0), 0.2],
        [u(x1), 0.2],
      ]);
    }
  });
  const hw = STAND.aisleWidth / 2;
  for (const a of standAisles(L)) {
    rows.forEach((r) => {
      const zm = (r.z0 + r.z1) / 2;
      D.paint(P.terrace).box(a - hw, a + hw, Y(r.y), Y(r.y + STAND.rise / 2), zm, r.z1, FACE.nz | FACE.py);
      D.paint(P.nosing).quad([a - hw, Y(r.y) + 0.004, r.z0 + 0.07], [a + hw, Y(r.y) + 0.004, r.z0 + 0.07], [a + hw, Y(r.y) + 0.004, r.z0], [a - hw, Y(r.y) + 0.004, r.z0]);
      D.quad([a - hw, Y(r.y + STAND.rise / 2) + 0.004, zm + 0.07], [a + hw, Y(r.y + STAND.rise / 2) + 0.004, zm + 0.07], [a + hw, Y(r.y + STAND.rise / 2) + 0.004, zm], [a - hw, Y(r.y + STAND.rise / 2) + 0.004, zm]);
    });
    const r0 = rows[0]!;
    D.paint(P.steelGrey).beam([a, Y(r0.y + 1.0), r0.z0 + 0.3], [a, Y(last.y + 1.0), last.z0 + 0.3], 0.06, 0.06);
    for (let k = 0; k < rows.length; k += 3) D.beam([a, Y(rows[k]!.y), rows[k]!.z0 + 0.3], [a, Y(rows[k]!.y + 1.0), rows[k]!.z0 + 0.3], 0.05, 0.05, false);
  }
  D.paint(P.balustrade).quad([L - 0.4, Y(STAND.podium + 0.6), pz + 0.12], [0.4, Y(STAND.podium + 0.6), pz + 0.12], [0.4, Y(STAND.podium + 1.12), pz + 0.12], [L - 0.4, Y(STAND.podium + 1.12), pz + 0.12]);
  D.paint(P.steelGrey).beam([0.4, Y(STAND.podium + 1.14), pz + 0.12], [L - 0.4, Y(STAND.podium + 1.14), pz + 0.12], 0.07, 0.07);
  for (let x = 0.4; x < L; x += 4.8) D.beam([x, Y(STAND.podium + 0.6), pz + 0.12], [x, Y(STAND.podium + 1.12), pz + 0.12], 0.05, 0.05, false);
  // 앞벽 광고판.
  D.paint(P.sign);
  standBoards(L).forEach((b, k) => sponsorBoard(D, b.x0, b.x1, Y(0.75), Y(2.15), pz - 0.01, standBoardSponsor(k, (b.x0 + b.x1) / 2 - xStart, SPONSORS.length, HOUSE_SPONSOR), -1));

  // 관중: 좌석 앞쪽(등받이에 기대어) 트랙을 본다.
  const yaw = Math.atan2(-f.vx, -f.vz);
  for (const s of occupiedSeats(seatSlots(L), L, xStart, seed)) {
    const r = rows[s.row]!;
    const [wx, , wz] = toWorld(f, s.x, 0, r.z1 - 0.3);
    people.push({ x: wx, y: Y(r.y), z: wz, yaw });
  }
}

/** 피트 건물: x = 남쪽 끝에서 진행 방향, z = 트랙 쪽 정면에서 바깥쪽, y = 절대 높이. */
function buildPit(S: GeoBuilder, D: GeoBuilder, track: Track, spot: BuildingSpot, startS: number, { openEnds = false, closeUp = false }: Pick<VenueOptions, 'openEnds' | 'closeUp'>): void {
  const tx = Math.sin(spot.yaw);
  const tz = Math.cos(spot.yaw);
  const lx = Math.cos(spot.yaw);
  const lz = -Math.sin(spot.yaw);
  const f: Frame = {
    ox: spot.x - (tx * spot.d) / 2 - (lx * spot.w) / 2,
    oy: 0,
    oz: spot.z - (tz * spot.d) / 2 - (lz * spot.w) / 2,
    ux: tx,
    uz: tz,
    vx: lx,
    vz: lz,
  };
  S.setFrame(f);
  D.setFrame(f);
  const L = spot.d;
  const W = spot.w;
  const g0 = spot.y + 0.6;
  const low = spot.y - 0.3;
  const [gT, sT, uT, rT] = [g0 + 4.5, g0 + 4.85, g0 + 8.6, g0 + 9.9];

  // 몸체: 뒷면·양 끝(외장재), 지붕(자갈).
  S.paint(P.cladding).box(0, L, low, rT, 0.6, W, FACE.pz | FACE.px | FACE.nx);
  S.paint(P.gravel).box(0, L, low, rT - 0.4, 0.6, W, FACE.py);
  // 1층 차고: 기둥 + 셔터(닫힘) 또는 안이 보이는 열린 차고.
  const bays = pitBays(L, 9.2, 1.6);
  // 차고 안벽과 천장이 시작하는 깊이: 기둥(0.6까지)의 옆면 · 인방의 밑면과 겹치면 두 면이 번갈아 비쳐 깜빡인다.
  const back = closeUp ? 0.6 : 0.35;
  const edges = [bays[0]![0], ...bays.map((b) => b[1])];
  for (const e of edges) S.paint(P.concrete).box(e - 0.35, e + 0.35, low, gT, -0.15, 0.6, FACE.nz | FACE.px | FACE.nx);
  S.paint(P.concrete).box(0, edges[0]! - 0.35, low, gT, 0.0, 0.6, FACE.nz | FACE.nx);
  S.box(edges[edges.length - 1]! + 0.35, L, low, gT, 0.0, 0.6, FACE.nz | FACE.px);
  bays.forEach(([a0, a1], k) => {
    const [x0, x1] = [a0 + 0.35, a1 - 0.35];
    const open = k % 3 === 1 || k === 6;
    if (open) {
      const zb = 8;
      D.paint(P.sign);
      signQuad(D, x0, x1, g0, g0 + 3.9, zb, signUv(k % 2 ? 'garageLit' : 'garage'), -1);
      D.paint(closeUp ? P.garageWall : P.interior).quad([x0, g0, zb], [x0, g0, back], [x0, g0 + 3.9, back], [x0, g0 + 3.9, zb]);
      D.quad([x1, g0, back], [x1, g0, zb], [x1, g0 + 3.9, zb], [x1, g0 + 3.9, back]);
      D.quad([x0, g0 + 3.9, back], [x1, g0 + 3.9, back], [x1, g0 + 3.9, zb], [x0, g0 + 3.9, zb]);
      D.paint(P.epoxy).quad([x0, g0 + 0.02, zb], [x1, g0 + 0.02, zb], [x1, g0 + 0.02, 0.35], [x0, g0 + 0.02, 0.35]);
      for (const zl of [2.2, 5.4]) D.paint(P.garageLight).quad([x0 + 0.8, g0 + 3.88, zl - 0.12], [x1 - 0.8, g0 + 3.88, zl - 0.12], [x1 - 0.8, g0 + 3.88, zl + 0.12], [x0 + 0.8, g0 + 3.88, zl + 0.12]);
    } else {
      S.paint(P.shutter).quad([x1, g0, 0.35], [x0, g0, 0.35], [x0, g0 + 3.9, 0.35], [x1, g0 + 3.9, 0.35]);
    }
    D.paint(P.sign);
    const team = (k * 7 + 3) % TEAMS.length;
    const mid = (x0 + x1) / 2;
    signQuad(D, mid - 3, mid + 3, g0 + 3.98, g0 + 4.4, -0.07, teamUv(team), -1);
  });
  // 문턱: 셔터와 차고 바닥은 땅보다 높다 → 그 밑이 비어 뒤의 흙이 보이지 않게.
  if (closeUp) S.paint(P.concrete).box(edges[0]! + 0.35, edges[edges.length - 1]! - 0.35, low, g0 + 0.01, 0.3, 0.6, FACE.nz | FACE.py);
  // 차고 문 위 인방 + 차양(위층 바닥) + 차양 밑 조명.
  S.paint(P.concrete).box(0, L, g0 + 3.9, gT, -0.06, 0.6, FACE.nz | FACE.ny);
  S.paint(P.steelWhite).box(-0.2, L + 0.2, gT, sT, -1.25, 0.6, FACE.all & ~FACE.pz);
  for (let x = 2.3; x < L - 1; x += 4.6) D.paint(P.lampLens).quad([x - 0.3, gT - 0.01, -0.85], [x + 0.3, gT - 0.01, -0.85], [x + 0.3, gT - 0.01, -0.55], [x - 0.3, gT - 0.01, -0.55]);
  // 2층 라운지: 유리 벽 + 멀리언 + 발코니 유리 난간.
  glazing(S, 0, L, sT, uT, 0.6, -1, 7.2, 0);
  D.paint(P.steelGrey);
  for (let x = 0.9; x < L; x += 1.8) D.box(x - 0.05, x + 0.05, sT, uT, 0.48, 0.6, FACE.nz | FACE.px | FACE.nx);
  D.beam([0, sT + 2.2, 0.54], [L, sT + 2.2, 0.54], 0.12, 0.08, false);
  D.paint(P.balustrade).quad([L, sT, -1.18], [0, sT, -1.18], [0, sT + 1.05, -1.18], [L, sT + 1.05, -1.18]);
  D.paint(P.steelWhite).beam([0, sT + 1.08, -1.16], [L, sT + 1.08, -1.16], 0.07, 0.07);
  // 지붕 처마 띠 + 후원사 판.
  S.paint(P.steelWhite).box(-0.2, L + 0.2, uT, rT, -0.3, 0.6, FACE.all & ~FACE.pz);
  D.paint(P.sign);
  for (let x = 4, k = 0; x + 8 < L - 3; x += 12, k++) sponsorBoard(D, x, x + 5.4, uT + 0.2, rT - 0.2, -0.31, k + 1, -1);
  // 관제탑(출발선 위).
  const si = Math.round(startS / track.spacing) % track.count;
  const xs = Math.min(L - 12, Math.max(12, alongOf(f, track.px[si]!, track.pz[si]!)));
  const [cy0, cy1] = [rT, rT + 6.6];
  S.paint(P.steelWhite).box(xs - 9, xs + 9, cy0, cy1, 1.6, 13, FACE.px | FACE.nx | FACE.pz | FACE.py);
  S.quad([xs + 9, cy0, 1.6], [xs - 9, cy0, 1.6], [xs - 9, cy0 + 0.6, 1.6], [xs + 9, cy0 + 0.6, 1.6]);
  S.quad([xs + 9, cy1 - 1.2, 1.6], [xs - 9, cy1 - 1.2, 1.6], [xs - 9, cy1, 1.6], [xs + 9, cy1, 1.6]);
  glazing(S, xs - 9, xs + 9, cy0 + 0.6, cy1 - 1.2, 1.9, -1, 6, 3, 1.3, closeUp ? 'controlRoom' : undefined);
  D.paint(P.steelGrey);
  for (let x = xs - 7.5; x < xs + 8; x += 3) D.beam([x, cy0 + 0.6, 1.88], [x, cy1 - 1.2, 1.28], 0.08, 0.12, false);
  D.paint(P.sign);
  signQuad(D, xs - 6, xs + 6, cy1 - 1.05, cy1 - 0.15, 1.59, signUv('raceControl'), -1);
  D.paint(P.steelGrey).cylinder([xs + 6, cy1, 8], [xs + 6, cy1 + 6, 8], 0.07, 6);
  D.cylinder([xs - 6, cy1, 10], [xs - 6, cy1 + 4, 10], 0.07, 6);
  // 뒷면(패독 쪽): 라운지 띠창 + 간판.
  glazing(D, 2, L - 2, sT + 0.4, uT - 0.4, W + 0.02, 1, 7.2, 2);
  D.paint(P.sign);
  signQuad(D, xs - 7, xs + 7, uT + 0.2, rT - 0.25, W + 0.03, signUv('paddock'), 1);
  // 옥상 설비.
  S.paint(P.steelGrey);
  for (let x = 14; x < L - 10; x += 26) if (Math.abs(x - xs) > 14) S.box(x - 1.6, x + 1.6, rT - 0.4, rT + 1.5, 13, 16.5, FACE.all & ~FACE.ny);
  if (!openEnds) return;
  // 양 끝 벽: 라운지 창 띠 + 간판 + 처마 띠.
  for (const [k, end] of [subFrame(f, 0, W, Math.PI / 2), subFrame(f, L, 0, -Math.PI / 2)].entries()) {
    D.setFrame(end);
    glazing(D, 1.6, W - 1.6, sT + 0.3, uT - 0.5, -0.03, -1, 7.2, k);
    D.paint(P.steelGrey);
    for (let x = 1.6; x < W - 1.5; x += (W - 3.2) / 10) D.box(x - 0.05, x + 0.05, sT + 0.3, uT - 0.5, -0.1, 0, FACE.nz | FACE.px | FACE.nx);
    D.paint(P.steelWhite).box(0, W, uT, rT, -0.08, 0, FACE.nz | FACE.ny);
    D.paint(P.sign);
    sponsorBoard(D, W / 2 - 6.5, W / 2 + 6.5, g0 + 0.8, g0 + 3.4, -0.04, k * 3, -1);
  }
}

/** 출발 게이트: x = 가로(왼쪽 +), z = 진행 방향, y = 노면 기준. */
function buildGantry(S: GeoBuilder, D: GeoBuilder, track: Track, startS: number): void {
  const g = gantryFrame(track, startS);
  S.setFrame(g);
  D.setFrame(g);
  const half = g.span / 2;
  const yB = GANTRY.clearance;
  const yT = yB + GANTRY.beamDepth;
  const w = GANTRY.beamWidth / 2;
  const pr = GANTRY.pillar / 2;
  for (const sx of [-1, 1]) {
    const cx = sx * half;
    // 기초는 벽 뒷면(벽 + 0.35m) 바깥에서 시작한다.
    S.paint(P.concrete).box(cx - 0.68, cx + 0.68, -0.7, 0.3, -0.9, 0.9, FACE.all & ~FACE.ny);
    S.paint(P.steelWhite).box(cx - pr, cx + pr, 0.3, yT + 0.35, -pr, pr, FACE.all & ~FACE.ny);
    // 기둥 앞 시간 표시판(트랙 바깥쪽으로 치우쳐 단다).
    const bx = cx + sx * 0.55;
    S.paint(P.steelDark).box(bx - 1.05, bx + 1.05, 2.6, 3.4, -pr - 0.22, -pr, FACE.all & ~FACE.pz);
    D.paint(P.screen);
    signQuad(D, bx - 0.97, bx + 0.97, 2.66, 3.34, -pr - 0.23, signUv('timing'), -1);
  }
  // 상자 트러스 빔: 모서리 현재 4개 + 수직·수평·대각 부재.
  S.paint(P.steelWhite);
  const x0 = -half + pr;
  const x1 = half - pr;
  for (const y of [yB, yT]) for (const z of [-w, w]) S.beam([x0, y, z], [x1, y, z], 0.18, 0.18);
  const n = Math.round((x1 - x0) / 1.5);
  for (let j = 0; j <= n; j++) {
    const x = x0 + ((x1 - x0) * j) / n;
    for (const z of [-w, w]) S.beam([x, yB, z], [x, yT, z], 0.09, 0.09, false);
    S.beam([x, yT, -w], [x, yT, w], 0.08, 0.08, false);
    S.beam([x, yB, -w], [x, yB, w], 0.08, 0.08, false);
    if (j < n) {
      const xn = x0 + ((x1 - x0) * (j + 1)) / n;
      for (const z of [-w, w]) S.beam(j % 2 ? [x, yB, z] : [x, yT, z], j % 2 ? [xn, yT, z] : [xn, yB, z], 0.07, 0.07, false);
    }
  }
  // LED 배너(트러스 위) + 출발 신호등(아래) + 후원사 판.
  S.paint(P.steelDark).box(-9.2, 9.2, yT + 0.1, yT + 2.05, -0.38, 0.38, FACE.all);
  D.paint(P.screen);
  signQuad(D, -9, 9, yT + 0.2, yT + 1.95, -0.39, signUv('banner'), -1);
  D.paint(P.sign);
  sponsorBoard(D, -9, 9, yT + 0.2, yT + 1.95, 0.39, 4, 1);
  // 출발 신호등 판: 렌즈 자리에 카운트다운과 함께 켜지는 등은 gantryLights.ts가 같은 사각형 위에 얹는다.
  const lp = LIGHT_PANEL;
  S.paint(P.steelDark).box(lp.x0 - 0.1, lp.x1 + 0.1, yB + lp.y0 - 0.05, yB + lp.y1 + 0.05, lp.z + 0.01, 0.22, FACE.all);
  D.paint({ ...P.sign, emitMode: EMIT.none });
  signQuad(D, lp.x0, lp.x1, yB + lp.y0, yB + lp.y1, lp.z, signUv('lights'), -1);
  D.paint(P.sign);
  for (const sx of [-1, 1]) {
    const a = sx * 10.2;
    const b = sx * Math.min(half - 2, 16.6);
    sponsorBoard(D, Math.min(a, b), Math.max(a, b), yB + 0.18, yT - 0.18, -w - 0.12, sx > 0 ? 3 : 2, -1);
    sponsorBoard(D, Math.min(a, b), Math.max(a, b), yB + 0.18, yT - 0.18, w + 0.12, sx > 0 ? 5 : 6, 1);
  }
}

/** 고가도로: x = 시작점에서 길이 방향, z = 가로, y = 절대 높이. B = 그림자 드리우는 구조, D = 디테일. */
function buildOverpass(B: GeoBuilder, D: GeoBuilder, track: Track, piers: CityPlan['piers'], o: Overpass): void {
  const d = deckFrame(o);
  B.setFrame(d);
  D.setFrame(d);
  const L = d.length;
  const hw = d.width / 2;
  const top = o.deckY;
  // 상판: 콘크리트 슬래브 + 양쪽 가장자리 보(처마) + 강판 거더(웹·아래 플랜지).
  const members = deckMembers(d);
  for (const m of members) {
    const [y0, y1] = [top + m.y0, top + m.y1];
    if (m.kind === 'slab') B.paint(P.deckSoffit).box(0, L, y0, y1, m.z0, m.z1, FACE.ny | FACE.px | FACE.nx);
    else if (m.kind === 'edge') B.paint(P.formwork).box(0, L, y0, y1, m.z0, m.z1, FACE.all & ~FACE.py);
    else B.paint(P.girder).box(0, L, y0, y1, m.z0, m.z1, m.kind === 'web' ? FACE.pz | FACE.nz | FACE.px | FACE.nx : FACE.all & ~FACE.py);
  }
  // 가로보(다이어프램): 16m마다 이웃한 거더 사이(교각 위는 코핑이 받치므로 비운다).
  const girderZ = members.filter((m) => m.kind === 'web').map((m) => (m.z0 + m.z1) / 2);
  const pierX = piers.map((p) => alongOf(d, p.x, p.z));
  B.paint(P.girder);
  for (let x = 8; x < L; x += 16) {
    if (pierX.some((px) => Math.abs(px - x) < 3)) continue;
    for (let g = 0; g + 1 < girderZ.length; g++) B.box(x - 0.015, x + 0.015, top - DECK.depth + 0.22, top - DECK.slab - 0.08, girderZ[g]! + DECK.webT / 2, girderZ[g + 1]! - DECK.webT / 2, FACE.px | FACE.nx | FACE.ny);
  }
  // F형 방호벽(양쪽).
  const parapet = (s: number): [number, number][] => [
    [s * hw, top],
    [s * hw, top + DECK.parapetH],
    [s * (hw - 0.24), top + DECK.parapetH],
    [s * (hw - 0.3), top + 0.33],
    [s * (hw - 0.5), top + 0.08],
    [s * (hw - 0.55), top],
  ];
  B.paint(P.concrete).extrudeX(parapet(1), 0, L, true).extrudeX(parapet(-1), 0, L, true);
  // 노면·차선.
  const inner = hw - 0.55;
  D.paint(P.asphalt).quad([0, top + 0.02, inner], [L, top + 0.02, inner], [L, top + 0.02, -inner], [0, top + 0.02, -inner]);
  for (const [z, wl, paint] of [
    [inner - 0.45, 0.15, P.lineWhite],
    [-inner + 0.45, 0.15, P.lineWhite],
    [0.12, 0.1, P.lineYellow],
    [-0.12, 0.1, P.lineYellow],
  ] as const)
    D.paint(paint).quad([0, top + 0.03, z + wl / 2], [L, top + 0.03, z + wl / 2], [L, top + 0.03, z - wl / 2], [0, top + 0.03, z - wl / 2]);
  // 강철 난간(방호벽 위): 가로대 2줄 + 기둥.
  const ry = top + DECK.parapetH;
  D.paint(P.steelGrey);
  for (const s of [1, -1]) {
    const z = s * (hw - DECK.postInset);
    D.beam([0, ry + DECK.railH, z], [L, ry + DECK.railH, z], 0.1, 0.08, false);
    D.beam([0, ry + DECK.railH * 0.5, z], [L, ry + DECK.railH * 0.5, z], 0.06, 0.05, false);
  }
  for (const p of railPosts(d, 2.5)) D.box(p.x - 0.04, p.x + 0.04, ry, ry + DECK.railH, p.z - 0.04, p.z + 0.04, FACE.pz | FACE.nz);
  // 교각: 원기둥 2개 + 해머헤드 코핑 + 거더마다 받침(콘크리트 좌대 + 고무 패드). 3개마다 신축 이음.
  const capTop = top - DECK.depth - 0.25;
  const capBot = capTop - 1.4;
  const cap: [number, number][] = [
    [-9.5, capTop],
    [-9.5, capTop - 0.5],
    [-6.8, capBot],
    [6.8, capBot],
    [9.5, capTop - 0.5],
    [9.5, capTop],
  ];
  const slabEdge = hw - DECK.edgeW;
  piers.forEach((pier, k) => {
    const x = alongOf(d, pier.x, pier.z);
    B.paint(P.concrete);
    for (const cz of [-5.2, 5.2]) B.cylinder([x, pier.y - 0.5, cz], [x, capBot + 0.15, cz], 0.85, 12);
    B.paint(P.formwork).extrudeX(cap, x - 1.1, x + 1.1, true);
    for (const gz of girderZ) {
      B.paint(P.concrete).box(x - 0.45, x + 0.45, capTop, capTop + 0.1, gz - 0.45, gz + 0.45, FACE.all & ~FACE.ny);
      B.paint(P.rubber).box(x - 0.32, x + 0.32, capTop + 0.1, capTop + 0.25, gz - 0.32, gz + 0.32, FACE.px | FACE.nx | FACE.pz | FACE.nz);
    }
    if (k % 3 === 1) {
      // 신축 이음: 처마·방호벽 바깥면의 고무 줄 + 슬래브 밑 줄 + 노면 강판.
      D.paint(P.rubber);
      for (const s of [1, -1]) D.box(x - 0.04, x + 0.04, top - DECK.edgeH, top + DECK.parapetH, s * hw - 0.01, s * hw + 0.01, s > 0 ? FACE.pz : FACE.nz);
      D.quad([x - 0.05, top - DECK.slab - 0.006, -slabEdge], [x + 0.05, top - DECK.slab - 0.006, -slabEdge], [x + 0.05, top - DECK.slab - 0.006, slabEdge], [x - 0.05, top - DECK.slab - 0.006, slabEdge]);
      D.paint(P.steelGrey).quad([x - 0.25, top + 0.035, inner], [x + 0.25, top + 0.035, inner], [x + 0.25, top + 0.035, -inner], [x - 0.25, top + 0.035, -inner]);
    }
    if (k % 2 === 0) {
      // 배수관: 슬래브 밑 → 코핑 끝 바깥으로 내려와 → 코핑 밑을 지나 → 기둥을 따라 땅까지.
      const xp = x + 1;
      const yb = capBot - 0.25;
      D.paint(P.steelDark).cylinder([xp, top - DECK.slab, 10], [xp, yb, 10], 0.09, 6);
      D.cylinder([xp, yb, 10], [xp, yb, 5.2], 0.09, 6);
      D.cylinder([xp, yb, 5.2], [xp, Math.max(pier.y, -1.2) + 0.2, 5.2], 0.09, 6);
    }
  });
  // 가로등(방호벽 위, 좌우 번갈아).
  for (const l of deckLamps(d, 36)) {
    const z = l.side * (hw - 0.14);
    const zh = l.side * (hw - 2.3);
    D.paint(P.steelGrey).cylinder([l.x, ry, z], [l.x, ry + 7.6, z], 0.1, 6, false, 0.07);
    D.beam([l.x, ry + 7.5, z], [l.x, ry + 7.85, zh], 0.08, 0.1);
    D.paint(P.lampHead).box(l.x - 0.36, l.x + 0.36, ry + 7.72, ry + 7.92, zh - 0.2, zh + 0.2, FACE.all & ~FACE.ny);
    D.paint(P.lampLens).box(l.x - 0.3, l.x + 0.3, ry + 7.7, ry + 7.72, zh - 0.15, zh + 0.15, FACE.ny);
  }
  // 트랙과 만나는 곳: 방호벽 바깥면에 후원사 판(양쪽).
  const n = track.count;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const za = (track.px[i]! - d.ox) * d.vx + (track.pz[i]! - d.oz) * d.vz;
    const zb = (track.px[j]! - d.ox) * d.vx + (track.pz[j]! - d.oz) * d.vz;
    if (za * zb > 0 || za === zb) continue;
    const xc = alongOf(d, track.px[i]!, track.pz[i]!);
    D.paint(P.sign);
    for (let b = -2; b < 2; b++) {
      const x0 = xc + b * 3.3 + 0.1;
      sponsorBoard(D, x0, x0 + 3.1, top + 0.1, top + DECK.parapetH - 0.12, hw + 0.012, k + b + 2, 1);
      sponsorBoard(D, x0, x0 + 3.1, top + 0.1, top + DECK.parapetH - 0.12, -hw - 0.012, k - b + 5, -1);
    }
    k += 3;
  }
}

/** 대형 화면에 그릴 서킷 지도(출발선부터 12m 간격). */
function mapPoints(track: Track, startS: number): [number, number][] {
  const n = track.count;
  const si = Math.round(startS / track.spacing) % n;
  const out: [number, number][] = [];
  for (let k = 0; k < n; k += 12) {
    const i = (si + k) % n;
    out.push([track.px[i]!, track.pz[i]!]);
  }
  return out;
}

/** 벽과 구조물 사이의 포장(도시에서는 보도가 맡는다): 구간의 벽 바깥 depth(m)까지. */
export interface Apron {
  index0: number;
  index1: number;
  side: 1 | -1;
  depth: number;
}

function buildApron(D: GeoBuilder, track: Track, a: Apron): void {
  D.setFrame({ ox: 0, oy: 0, oz: 0, ux: 1, uz: 0, vx: 0, vz: 1 });
  D.paint(P.asphalt);
  const n = track.count;
  const steps = Math.ceil((((a.index1 - a.index0 + n) % n) * track.spacing) / 5);
  const edge = (k: number, out: number): Vec3 => {
    const i = (a.index0 + Math.round((((a.index1 - a.index0 + n) % n) * k) / steps)) % n;
    const d = ((a.side > 0 ? track.wallLeft : track.wallRight)[i]! + out) * a.side;
    return [track.px[i]! + track.lx[i]! * d, track.py[i]! + 0.02, track.pz[i]! + track.lz[i]! * d];
  };
  for (let k = 0; k < steps; k++) {
    const q = [edge(k, 0.36), edge(k + 1, 0.36), edge(k + 1, a.depth), edge(k, a.depth)] as const;
    if (a.side > 0) D.quad(q[0], q[1], q[2], q[3]);
    else D.quad(q[3], q[2], q[1], q[0]);
  }
}

export interface VenueOptions {
  startS: number;
  /** 대형 화면의 대회 이름. */
  title: string;
  overpass?: Overpass | undefined;
  aprons?: readonly Apron[];
  /** 피트가 홀로 서서 양 끝 벽이 보인다(도시는 옆 건물이 가린다). */
  openEnds?: boolean;
  /** 메뉴와 출발 전 영상이 피트를 또렷하게 가까이 본다: 창 속 사람을 사진으로, 차고 안과 문턱을 제대로. */
  closeUp?: boolean;
}

/** 대회 이름: 서킷 이름의 'Circuit' 자리에 Grand Prix. */
export function venueTitle(def: Pick<TrackDef, 'name'>): string {
  return def.name.en.replace(/ Circuit$/, ' Grand Prix').toUpperCase();
}

export function buildVenue(track: Track, opts: VenueOptions, plan: Pick<CityPlan, 'grandstands' | 'pit'> & Partial<Pick<CityPlan, 'piers'>>, seed: number): Venue {
  const { startS, overpass } = opts;
  const sign = typeof document !== 'undefined' ? createSignAtlas(mapPoints(track, startS), opts.title, opts.closeUp) : null;
  const { material, textures } = createVenueMaterial(sign);
  const S = new GeoBuilder();
  const B = new GeoBuilder();
  const D = new GeoBuilder();
  const people: Spectator[] = [];
  for (const st of plan.grandstands) buildStand(S, D, track, st, startS, seed, people);
  if (plan.pit) buildPit(S, D, track, plan.pit, startS, opts);
  for (const a of opts.aprons ?? []) buildApron(D, track, a);
  buildGantry(S, D, track, startS);
  if (overpass) buildOverpass(B, D, track, plan.piers ?? [], overpass);
  const mesh = (b: GeoBuilder, name: string, cast: boolean): Mesh => {
    const m = new Mesh(b.build(), material);
    m.name = name;
    m.castShadow = cast;
    m.receiveShadow = true;
    return m;
  };
  // 관중: 실사 인물 스캔 임포스터(인스턴싱 1회) + 환호할 때 흔드는 깃발(인스턴싱 1회). 둘 다 그림자는 받기만.
  const crowd = buildCrowd(people, seed);
  return {
    meshes: [
      mesh(S, 'venue:start', true),
      ...(overpass ? [mesh(B, 'venue:overpass', true)] : []),
      mesh(D, 'venue:detail', false),
      crowd.mesh,
      ...(crowd.flags ? [crowd.flags] : []),
    ],
    materials: [material, ...crowd.materials],
    dispose() {
      for (const t of textures()) t.dispose();
    },
  };
}
