import { CanvasTexture, SRGBColorSpace } from 'three';
import { TEAMS } from '../../../data/teams';
import { sceneLoad } from '../../core/pendingLoads';
import { HOUSE, HOUSE_CAP, NUM_FONT, SIGN_FONT, SPONSORS, WORDMARK_FONT, boardTiles, drawHouseLogo, drawLabel, whenSignsReady } from '../signage';
import { CROWD_ATLAS, CROWD_POSE, crowdTextures } from './crowd';

/** 아틀라스 uv 사각형 [u0, v0, u1, v1](v0 = 아래). */
export type UvRect = readonly [number, number, number, number];

const W = 2048;
const H = 1280;

/** 아틀라스 칸(픽셀: x, y, 폭, 높이). */
const REGIONS = {
  banner: [0, 0, 1024, 128],
  screen: [0, 136, 1024, 576],
  lights: [0, 720, 504, 128],
  timing: [0, 856, 504, 160],
  raceControl: [512, 720, 512, 72],
  standName: [512, 800, 512, 72],
  ribbon: [512, 880, 512, 64],
  paddock: [512, 952, 512, 64],
  garage: [1032, 860, 500, 156],
  garageLit: [1540, 860, 500, 156],
  lounge: [0, 1024, 512, 256],
  loungeBlinds: [512, 1024, 512, 256],
  loungeBar: [1024, 1024, 512, 256],
  /** 관제실: 창 속 사람을 사진으로 그리는 서킷만 쓴다(그 밖에는 빈칸이다). */
  controlRoom: [1536, 1024, 512, 256],
} as const satisfies Record<string, readonly [number, number, number, number]>;

export type SignName = keyof typeof REGIONS;

/**
 * 판이 실제로 붙는 크기(가로 ÷ 세로, venue.ts): 칸과 비율이 다른 만큼 글자를 눌러 그려야 제 비율로 보인다.
 * banner = 출발 게이트 전광판 18 × 1.75m, ribbon = 관중석 처마 LED 띠 4.2 × 0.44m,
 * raceControl = 관제탑 12 × 0.9m, standName = 관중석 처마 9 × 1.04m, paddock = 피트 건물 뒷면 14 × 0.85m.
 */
const BOARD_ASPECT = { banner: 18 / 1.75, ribbon: 4.2 / 0.44, raceControl: 12 / 0.9, standName: 9 / 1.04, paddock: 14 / 0.85 } as const;

/** 자사 후원사 칸을 그리는 기준 판 비율. 실제 판은 저마다 달라서 sponsorTiles가 이 비율의 조각으로 나눠 붙인다. */
export const HOUSE_BOARD_ASPECT = 4.8;

function sponsorRect(i: number): readonly [number, number, number, number] {
  return [1032 + (i % 2) * 508, 4 + Math.floor(i / 2) * 128, 500, 120];
}

function teamRect(i: number): readonly [number, number, number, number] {
  return [1032 + (i % 2) * 508, 520 + Math.floor(i / 2) * 68, 500, 60];
}

/** 픽셀 사각형 → uv(가장자리 2px 안쪽: 밉맵 번짐 방지). CanvasTexture는 flipY라 캔버스 위쪽이 v = 1. */
function toUv([x, y, w, h]: readonly [number, number, number, number]): UvRect {
  return [(x + 2) / W, 1 - (y + h - 2) / H, (x + w - 2) / W, 1 - (y + 2) / H];
}

export function signUv(name: SignName): UvRect {
  return toUv(REGIONS[name]);
}

/** 판 위 구간(0~1, y는 아래가 0)과 거기 붙일 아틀라스 uv. */
export interface SignTile {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  uv: UvRect;
}

/**
 * 후원사 판 i를 가로세로 비 aspect인 판에 붙일 조각들.
 * 남의 상표는 한 조각으로 판에 맞춰 늘이고, 자사 판은 로고 비율이 변하지 않게 가운데 조각 + 먹색 민판으로 나눈다.
 */
export function sponsorTiles(i: number, aspect: number): SignTile[] {
  const k = ((i % SPONSORS.length) + SPONSORS.length) % SPONSORS.length;
  const r = sponsorRect(k);
  const uv = toUv(r);
  if (!SPONSORS[k]!.house) return [{ x0: 0, x1: 1, y0: 0, y1: 1, uv }];
  const [x, , w, h] = r;
  const [, v0, , v1] = uv;
  // 세로는 위아래 2px 안쪽만 쓰므로(toUv) 판에서 그만큼 늘어난다.
  return boardTiles(aspect, (HOUSE_BOARD_ASPECT * h) / (h - 4)).map((t) => ({
    x0: t.x0,
    x1: t.x1,
    y0: t.y0,
    y1: t.y1,
    uv: [(x + t.u0 * w) / W, v0 + (v1 - v0) * t.v0, (x + t.u1 * w) / W, v0 + (v1 - v0) * t.v1],
  }));
}

export function teamUv(i: number): UvRect {
  return toUv(teamRect(((i % TEAMS.length) + TEAMS.length) % TEAMS.length));
}

/** 칸 폭에 맞춰 글자 크기를 줄여 쓴다. */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, weight = 800, italic = true, family = SIGN_FONT): void {
  let s = size;
  ctx.font = `${italic ? 'italic ' : ''}${weight} ${s}px ${family}`;
  while (ctx.measureText(text).width > maxW && s > 8) {
    s -= 2;
    ctx.font = `${italic ? 'italic ' : ''}${weight} ${s}px ${family}`;
  }
  ctx.fillText(text, x, y);
}

/** 중계 화면·계시판의 밝은 글자(UI의 --paper)와 그 흐린 단계. */
const paper = (a: number): string => `rgba(244,245,241,${a})`;

/** 칸은 가장자리 2px 안쪽만 판에 붙는다(toUv). 그 부분이 가로세로 비 board인 판을 덮을 때 칸 전체에 해당하는 비율. */
function cellAspect([, , w, h]: readonly [number, number, number, number], board: number): number {
  return (board * w * (h - 4)) / (h * (w - 4));
}

/** 출발 게이트 전광판·처마 LED 띠: 메뉴와 같은 로고(ALL OUT GT)를 먹색 판 가운데에. */
function drawHouse(ctx: CanvasRenderingContext2D): void {
  drawHouseLogo(ctx, REGIONS.banner, { aspect: cellAspect(REGIONS.banner, BOARD_ASPECT.banner), cap: HOUSE_CAP });
  drawHouseLogo(ctx, REGIONS.ribbon, { aspect: cellAspect(REGIONS.ribbon, BOARD_ASPECT.ribbon), cap: HOUSE_CAP });
}

/**
 * 대형 화면: 중계 화면(순위표 + 서킷 지도 + LIVE). UI와 같은 타이밍 모니터 차림 —
 * 먹색 바탕, 곧은 글자, 좁은 숫자, 헤어라인. 색은 팀 색 띠와 LIVE의 빨간 점뿐이다.
 */
function drawScreen(ctx: CanvasRenderingContext2D, map: readonly (readonly [number, number])[], title: string): void {
  const [x, y, w, h] = REGIONS.screen;
  ctx.fillStyle = HOUSE.ink;
  ctx.fillRect(x, y, w, h);
  // 머리줄: 대회 이름 + LIVE
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = HOUSE.paper;
  fitText(ctx, title, x + 28, y + 38, 640, 40, 700, false, WORDMARK_FONT);
  ctx.textAlign = 'right';
  fitText(ctx, 'LIVE', x + w - 28, y + 38, 110, 34, 600, false, NUM_FONT);
  ctx.fillStyle = HOUSE.redline;
  ctx.beginPath();
  ctx.arc(x + w - 28 - ctx.measureText('LIVE').width - 20, y + 36, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = paper(0.24);
  ctx.fillRect(x + 28, y + 70, w - 56, 2);
  // 순위표
  const top = y + 88;
  for (let k = 0; k < 10; k++) {
    const ry = top + k * 47;
    ctx.fillStyle = paper(k % 2 ? 0.04 : 0.08);
    ctx.fillRect(x + 24, ry, 420, 42);
    ctx.fillStyle = TEAMS[k]!.color;
    ctx.fillRect(x + 80, ry + 6, 8, 30);
    ctx.fillStyle = paper(k === 0 ? 1 : 0.62);
    ctx.textAlign = 'center';
    fitText(ctx, String(k + 1), x + 52, ry + 23, 40, 32, 600, false, NUM_FONT);
    ctx.fillStyle = HOUSE.paper;
    ctx.textAlign = 'left';
    fitText(ctx, TEAMS[k]!.code, x + 104, ry + 23, 120, 32, 700, false, NUM_FONT);
    ctx.textAlign = 'right';
    ctx.fillStyle = paper(k === 0 ? 1 : 0.62);
    fitText(ctx, k === 0 ? 'LEADER' : `+${(k * 1.873 + (k % 3) * 0.41).toFixed(3)}`, x + 430, ry + 23, 190, 30, 600, false, NUM_FONT);
  }
  // 서킷 지도
  if (map.length > 2) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [px, pz] of map) {
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minZ = Math.min(minZ, pz);
      maxZ = Math.max(maxZ, pz);
    }
    const bx = x + 500;
    const by = y + 100;
    const bw = 480;
    const bh = 400;
    const s = Math.min(bw / (maxX - minX), bh / (maxZ - minZ));
    const ox = bx + (bw - (maxX - minX) * s) / 2;
    const oy = by + (bh - (maxZ - minZ) * s) / 2;
    // 북쪽(+z)이 위, 동쪽(+x)이 오른쪽.
    const P = (px: number, pz: number): [number, number] => [ox + (px - minX) * s, oy + (maxZ - pz) * s];
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';
    for (const [lw, col] of [
      [24, paper(0.1)],
      [9, HOUSE.paper],
    ] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.beginPath();
      map.forEach(([px, pz], k) => {
        const [qx, qy] = P(px, pz);
        if (k === 0) ctx.moveTo(qx, qy);
        else ctx.lineTo(qx, qy);
      });
      ctx.closePath();
      ctx.stroke();
    }
    // 출발선: 트랙을 가로지르는 짧은 눈금(UI 트랙 지도와 같은 표시).
    const [sx, sy] = P(map[0]![0], map[0]![1]);
    const [nx, ny] = P(map[1]![0], map[1]![1]);
    const len = Math.hypot(nx - sx, ny - sy) || 1;
    const [tx, ty] = [(-(ny - sy) / len) * 17, ((nx - sx) / len) * 17];
    for (const [lw, col] of [
      [14, HOUSE.ink],
      [6, HOUSE.paper],
    ] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(sx - tx, sy - ty);
      ctx.lineTo(sx + tx, sy + ty);
      ctx.stroke();
    }
  }
  ctx.fillStyle = paper(0.62);
  ctx.textAlign = 'right';
  fitText(ctx, 'LAP', x + w - 118, y + h - 36, 80, 30, 600, false, NUM_FONT);
  ctx.fillStyle = HOUSE.paper;
  fitText(ctx, '1 / 3', x + w - 30, y + h - 36, 120, 40, 600, false, NUM_FONT);
}

function drawLights(ctx: CanvasRenderingContext2D): void {
  const [x, y, w, h] = REGIONS.lights;
  ctx.fillStyle = '#0b0c0e';
  ctx.fillRect(x, y, w, h);
  for (let c = 0; c < 5; c++) {
    const cx = x + 52 + c * 100;
    ctx.fillStyle = '#16181c';
    ctx.fillRect(cx - 44, y + 8, 88, h - 16);
    for (let r = 0; r < 2; r++) {
      const g = ctx.createRadialGradient(cx - 8, y + 38 + r * 52 - 8, 2, cx, y + 38 + r * 52, 22);
      g.addColorStop(0, '#6a1214');
      g.addColorStop(1, '#2a0607');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, y + 38 + r * 52, 21, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** 게이트 기둥의 계시판: 가장 빠른 랩(UI의 "전체 최고" 보라) + 팀 색 띠·약칭. */
function drawTiming(ctx: CanvasRenderingContext2D): void {
  const [x, y, w, h] = REGIONS.timing;
  const team = TEAMS[0]!;
  ctx.fillStyle = '#040506';
  ctx.fillRect(x, y, w, h);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = paper(0.62);
  fitText(ctx, 'FASTEST LAP', x + 22, y + 36, w - 44, 36, 600, false, NUM_FONT);
  ctx.fillStyle = '#b45cff';
  fitText(ctx, '1:28.416', x + 22, y + 104, 300, 84, 700, false, NUM_FONT);
  ctx.fillStyle = HOUSE.paper;
  ctx.textAlign = 'right';
  fitText(ctx, team.code, x + w - 22, y + 104, 120, 60, 700, false, NUM_FONT);
  ctx.fillStyle = team.color;
  ctx.fillRect(x + w - 22 - ctx.measureText(team.code).width - 22, y + 78, 10, 52);
}

/** 서킷 시설 안내판(관제탑·관중석·패독): 색 띠 없이 먹색·밝은 판에 곧은 글자. */
function drawFacility(ctx: CanvasRenderingContext2D, name: 'raceControl' | 'standName' | 'paddock', text: string, bg: string, fg: string): void {
  drawLabel(ctx, REGIONS[name], text, { aspect: cellAspect(REGIONS[name], BOARD_ASPECT[name]), bg, fg });
}

function drawPlate(ctx: CanvasRenderingContext2D, r: readonly [number, number, number, number], text: string, bg: string, fg: string, stripe?: string): void {
  const [x, y, w, h] = r;
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  if (stripe) {
    ctx.fillStyle = stripe;
    ctx.fillRect(x, y + h - Math.max(6, h * 0.12), w, Math.max(6, h * 0.12));
  }
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, text, x + w / 2, y + h * 0.47, w - 36, h * 0.62);
}

/** 차고 안쪽 벽(팀 색 띠 + 공구 선반 느낌의 어두운 칸). lit: 문 열린 차고(밝은 조명). */
function drawGarage(ctx: CanvasRenderingContext2D, r: readonly [number, number, number, number], lit: boolean): void {
  const [x, y, w, h] = r;
  ctx.fillStyle = lit ? '#d9dde2' : '#30343a';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = lit ? '#1b1e23' : '#15171a';
  ctx.fillRect(x, y + h * 0.18, w, h * 0.34);
  for (let k = 0; k < 6; k++) {
    ctx.fillStyle = lit ? `hsl(${(k * 47) % 360} 10% ${30 + (k % 3) * 8}%)` : '#24272c';
    ctx.fillRect(x + 12 + k * (w / 6), y + h * 0.58, w / 6 - 18, h * 0.3);
  }
  ctx.fillStyle = lit ? '#e10b1f' : '#5a1a20';
  ctx.fillRect(x, y + h * 0.1, w, h * 0.05);
}

/** 창 속에 세울 사람 사진(실내 그늘만큼 어둡게 한 관중 스캔의 선 모습). 오기 전에는 빈 방이다. */
interface Guests {
  photo?: CanvasImageSource;
}

/** 관중 스캔에서 선 모습 다섯 방향만 떼어 실내처럼 어둡게 한다. */
async function shadedGuests(): Promise<HTMLCanvasElement> {
  const [color] = await crowdTextures();
  const [fw, fh] = CROWD_ATLAS.frame as [number, number];
  const [w, h] = [fw * CROWD_ATLAS.views.length, fh * CROWD_ATLAS.rows];
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d')!;
  g.drawImage(color.image as ImageBitmap, CROWD_POSE.stand * w, 0, w, h, 0, 0, w, h);
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = 'rgba(26, 22, 19, 0.5)';
  g.fillRect(0, 0, w, h);
  return c;
}

/** 창 너머에 선 사람들. at = 가운데 자리(m, 칸의 왼쪽에서), span = 이 칸이 덮는 유리의 폭 · 높이(m), floor = 바닥(칸 위 끝에서, 0~1). */
function drawGuests(ctx: CanvasRenderingContext2D, [x, y, w, h]: readonly [number, number, number, number], photo: CanvasImageSource, at: readonly number[], span: readonly [number, number], floor: number, seed: number): void {
  const [fw, fh] = CROWD_ATLAS.frame as [number, number];
  const { w: wide, y0, y1 } = CROWD_ATLAS.rect.stand;
  const [sx, sy] = [w / span[0], h / span[1]];
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  at.forEach((m, k) => {
    // 유리(트랙) 쪽을 보는 세 방향에서.
    const view = 1 + ((k * 2 + seed) % 3);
    const person = (k * 3 + seed) % CROWD_ATLAS.rows;
    ctx.drawImage(photo, view * fw, person * fh, fw, fh, x + (m - wide / 2) * sx, y + h * floor - y1 * sy, wide * sx, (y1 - y0) * sy);
  });
  ctx.restore();
}

/** 관제실(유리 6m × 4.8m): 어두운 방, 벽을 채운 화면, 책상, 선 사람들. */
function drawControlRoom(ctx: CanvasRenderingContext2D, r: readonly [number, number, number, number], guests: Guests): void {
  const [x, y, w, h] = r;
  const wall = ctx.createLinearGradient(x, y, x, y + h);
  wall.addColorStop(0, '#15161a');
  wall.addColorStop(0.3, '#33363d');
  wall.addColorStop(1, '#17181b');
  ctx.fillStyle = wall;
  ctx.fillRect(x, y, w, h);
  // 천장의 길쭉한 등.
  ctx.fillStyle = '#c9cdd2';
  for (let k = 0; k < 3; k++) ctx.fillRect(x + 40 + k * 165, y + h * 0.09, 104, 4);
  // 벽의 화면들: 서킷 여기저기를 비추는 화면과 숫자판.
  for (let k = 0; k < 10; k++) {
    const [sx, sy, sw, sh] = [x + 22 + (k % 5) * 95, y + h * 0.22 + Math.floor(k / 5) * 45, 86, 38];
    const feed = ctx.createLinearGradient(sx, sy, sx, sy + sh);
    const data = (k * 7) % 3 === 0;
    feed.addColorStop(0, data ? '#0d1620' : '#6d8aa3');
    feed.addColorStop(0.5, data ? '#0f1b27' : '#8b7f6c');
    feed.addColorStop(1, data ? '#0b131b' : '#4b4a4c');
    ctx.fillStyle = feed;
    ctx.fillRect(sx, sy, sw, sh);
    if (!data) continue;
    ctx.fillStyle = '#5f7f95';
    for (let line = 0; line < 5; line++) ctx.fillRect(sx + 6, sy + 6 + line * 6, 24 + ((line * 17 + k * 11) % 46), 2);
  }
  if (guests.photo) drawGuests(ctx, r, guests.photo, [0.9, 2.5, 3.4, 5.1], [6, 4.8], 0.9, 2);
  // 창가의 책상과 화면 뒷모습.
  ctx.fillStyle = '#0c0d0f';
  ctx.fillRect(x, y + h * 0.8, w, h * 0.2);
  for (let k = 0; k < 7; k++) ctx.fillRect(x + 18 + k * 71, y + h * 0.71, 46, h * 0.1);
}

/**
 * 유리 너머 실내(라운지·관제실): 천장 조명 줄, 안쪽 벽, 사람 실루엣, 탁자. 한 칸 = 유리 7.2m × 3.75m.
 * kind 0 라운지, 1 블라인드 반쯤 내림, 2 바(카운터·화면). guests = 사람을 사진으로 세운다(없으면 그린 실루엣).
 */
function drawInterior(ctx: CanvasRenderingContext2D, r: readonly [number, number, number, number], kind: number, guests?: Guests): void {
  const [x, y, w, h] = r;
  const wall = ctx.createLinearGradient(x, y, x, y + h);
  wall.addColorStop(0, '#2a2622');
  wall.addColorStop(0.25, '#6b6157');
  wall.addColorStop(0.8, '#4a433c');
  wall.addColorStop(1, '#1e1b18');
  ctx.fillStyle = wall;
  ctx.fillRect(x, y, w, h);
  // 천장: 어두운 띠 + 따뜻한 매입등
  ctx.fillStyle = '#16140f';
  ctx.fillRect(x, y, w, h * 0.16);
  for (let k = 0; k < 8; k++) {
    const g = ctx.createRadialGradient(x + 32 + k * 64, y + h * 0.13, 1, x + 32 + k * 64, y + h * 0.12, 11);
    g.addColorStop(0, '#fff3d6');
    g.addColorStop(0.4, '#ffcf8a');
    g.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x + 20 + k * 64, y + h * 0.05, 24, h * 0.14);
  }
  // 안쪽 벽 장식: 팀 색 띠·화면
  ctx.fillStyle = kind === 2 ? '#0e2a4a' : '#3a2f28';
  ctx.fillRect(x + w * 0.58, y + h * 0.3, w * 0.3, h * 0.24);
  if (kind === 2) {
    ctx.fillStyle = '#3d7bd6';
    ctx.fillRect(x + w * 0.6, y + h * 0.32, w * 0.26, h * 0.2);
    ctx.fillStyle = '#2b2520';
    ctx.fillRect(x, y + h * 0.66, w, h * 0.16);
  }
  // 사람 실루엣(서 있거나 앉음)
  const tones = ['#1c1d21', '#2e3440', '#5d6470', '#7a3a34', '#2c4a6e', '#d8d5cf', '#3b3b3b'];
  if (guests?.photo) drawGuests(ctx, r, guests.photo, [[0.8, 1.5, 3.3, 5.2, 6.4], [1.2, 4.1, 5.9], [0.7, 2.6, 3.4, 4.6, 6.5]][kind]!, [7.2, 3.75], 0.89, kind * 3 + 1);
  for (let k = 0; k < (guests ? 0 : 7); k++) {
    const px = x + 30 + ((k * 71) % (w - 60));
    const tall = (k * 37) % 3 !== 0;
    const top = y + h * (tall ? 0.42 : 0.55);
    ctx.fillStyle = tones[k % tones.length]!;
    ctx.beginPath();
    ctx.roundRect(px - 13, top + 18, 26, y + h * 0.86 - top - 18, 9);
    ctx.fill();
    ctx.fillStyle = '#c9a283';
    ctx.beginPath();
    ctx.arc(px, top + 9, 9, 0, Math.PI * 2);
    ctx.fill();
  }
  // 탁자
  ctx.fillStyle = '#171513';
  for (let k = 0; k < 3; k++) ctx.fillRect(x + 60 + k * 160, y + h * 0.72, 70, 8);
  // 바닥
  ctx.fillStyle = '#121110';
  ctx.fillRect(x, y + h * 0.86, w, h * 0.14);
  if (kind === 1) {
    // 블라인드: 위쪽 절반을 연한 회색 살로 덮는다.
    for (let k = 0; k < 14; k++) {
      ctx.fillStyle = k % 2 ? '#b9b5ae' : '#a9a59e';
      ctx.fillRect(x, y + h * 0.16 + k * 7, w, 7);
    }
  }
}

function draw(ctx: CanvasRenderingContext2D, map: readonly (readonly [number, number])[], title: string, guests?: Guests): void {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#202227';
  ctx.fillRect(0, 0, W, H);
  drawHouse(ctx);
  drawScreen(ctx, map, title);
  drawLights(ctx);
  drawTiming(ctx);
  drawFacility(ctx, 'raceControl', 'RACE CONTROL', HOUSE.ink, HOUSE.paper);
  drawFacility(ctx, 'standName', 'MAIN GRANDSTAND', HOUSE.ink, HOUSE.paper);
  drawFacility(ctx, 'paddock', 'PADDOCK CLUB', HOUSE.paper, HOUSE.ink);
  drawGarage(ctx, REGIONS.garage, false);
  drawGarage(ctx, REGIONS.garageLit, true);
  drawInterior(ctx, REGIONS.lounge, 0, guests);
  drawInterior(ctx, REGIONS.loungeBlinds, 1, guests);
  drawInterior(ctx, REGIONS.loungeBar, 2, guests);
  if (guests) drawControlRoom(ctx, REGIONS.controlRoom, guests);
  SPONSORS.forEach((sp, i) => {
    if (sp.house) drawHouseLogo(ctx, sponsorRect(i), { aspect: HOUSE_BOARD_ASPECT, cap: HOUSE_CAP });
    else drawPlate(ctx, sponsorRect(i), sp.text, sp.bg, sp.fg, sp.accent);
  });
  TEAMS.forEach((t, i) => drawPlate(ctx, teamRect(i), t.name, t.color, t.fg));
}

/**
 * 구조물 간판·LED 아틀라스(2048×1280 캔버스). map = 대형 화면에 그릴 서킷 지도(xz 점들).
 * 글꼴(시설 안내판 Zalando, 후원사 Saira, 숫자 Barlow)과 자사 로고 그림이 늦게 오면 다시 그린다.
 */
/** title = 대형 화면 머리줄의 대회 이름. photoPeople = 창 속 사람을 그림 대신 관중 스캔으로. */
export function createSignAtlas(map: readonly (readonly [number, number])[], title: string, photoPeople = false): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const guests: Guests | undefined = photoPeople ? {} : undefined;
  draw(ctx, map, title, guests);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  const redraw = (): void => {
    draw(ctx, map, title, guests);
    t.needsUpdate = true;
  };
  whenSignsReady(redraw);
  if (guests)
    void sceneLoad(
      shadedGuests().then((photo) => {
        guests.photo = photo;
        redraw();
      }, () => {}),
    );
  return t;
}
