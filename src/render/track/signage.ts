import { LOGO_NAME, LOGO_SIZE } from '../../core/brand/logo';
import { loadLogoImage, logoImage } from '../../core/brand/logoImage';
import { sceneLoad } from '../core/pendingLoads';

/**
 * 트랙 간판 공용: 가상 후원사 목록과 자사(ALL OUT GT) 상표.
 * 자사 간판은 메뉴와 같은 로고 그림(src/core/brand, 확정 디자인 파일)을 먹색 판에 그린다.
 * 배치 계산은 순수 함수, 그리기는 캔버스(아틀라스 칸 하나에 그린다).
 */

/** 자사 판·중계 화면·계시판의 색(UI 토큰 --ink · --paper · --redline과 같은 값). */
export const HOUSE = { ink: '#0b0d11', paper: '#f4f5f1', redline: '#ff3b30' } as const;

/** 자사 로고 상자 높이 ÷ 판 높이(광고판·방호벽·출발 게이트 전광판·처마 LED 띠 공용). 로고가 3 : 1이라 판 높이를 거의 다 쓴다. */
export const HOUSE_CAP = 0.82;

/** 시설 안내판·중계 화면 제목 글꼴(UI의 --font-wide). 자사 로고는 글꼴을 쓰지 않는다. */
export const WORDMARK_FONT = '"Zalando Sans SemiExpanded Variable", "Helvetica Neue", Arial, sans-serif';
export const WORDMARK_WEIGHT = 700;
/** 다른 후원사·시설 간판 글꼴. */
export const SIGN_FONT = '"Saira Variable", "Arial Black", sans-serif';
/** 중계 화면·계시판 숫자 글꼴(UI의 --font-num). */
export const NUM_FONT = '"Barlow Semi Condensed", "Arial Narrow", Arial, sans-serif';

/** 그 글꼴(WORDMARK_FONT)의 대문자 높이 ÷ 글자 크기. */
export const CAP = 0.714;

export interface Sponsor {
  text: string;
  bg: string;
  fg: string;
  /** 판 아래 색 띠. */
  accent?: string;
  /** 자사: 먹색 바탕 + 로고 그림(drawHouseLogo). 나머지는 남의 상표라 기울임·원색 그대로 둔다. */
  house?: boolean;
}

/** 가상 후원사(방호벽 광고판·구조물 간판 공용, 순서 = 아틀라스 칸 번호). */
export const SPONSORS: readonly Sponsor[] = [
  { text: LOGO_NAME, bg: HOUSE.ink, fg: HOUSE.paper, house: true },
  { text: 'NEON CORE', bg: '#0b0d12', fg: '#34e0ff' },
  { text: 'VOLTA', bg: '#f5f5f2', fg: '#101318', accent: '#ffc542' },
  { text: 'HELIX TYRES', bg: '#ffc800', fg: '#111111' },
  { text: 'KAIROS', bg: '#1a2a6c', fg: '#ffffff' },
  { text: 'ORBITAL', bg: '#111418', fg: '#ff2a3c' },
  { text: 'TURBO-X', bg: '#2fe07a', fg: '#0b0d12' },
  { text: 'SKYWAY', bg: '#ffffff', fg: '#1d4ed8' },
];

/** 자사 판의 칸 번호. */
export const HOUSE_SPONSOR = SPONSORS.findIndex((s) => s.house);

export interface Box {
  w: number;
  h: number;
}

/**
 * 아틀라스 칸(cellW × cellH px)이 가로세로 비 boardAspect인 판에 늘어나 붙을 때,
 * 판 위에서 글자가 제 비율로 보이려면 칸 안에서 가로를 몇 배로 눌러 그려야 하는지.
 */
export function squeezeFor(cellW: number, cellH: number, boardAspect: number): number {
  return cellW / cellH / boardAspect;
}

export interface Label {
  fontSize: number;
  /** 글자 왼쪽 끝 x, 기준선 y. */
  textX: number;
  baseline: number;
}

export interface FitOptions {
  /** 글자(시설 간판은 대문자, 로고는 그림 상자) 높이 ÷ 판 높이(자리가 모자라면 더 작아진다). */
  cap?: number;
  /** 글자·로고 폭 ÷ 판 폭의 상한. 기본 0.9. */
  fill?: number;
}

export interface LogoFit {
  /** 로고 단위 1의 크기(판 좌표). */
  scale: number;
  /** 로고 왼쪽 위(판 왼쪽 위가 원점). */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 로고(폭 w × 높이 h, 로고 단위)를 판 한가운데에 놓는다: 로고 높이 = 판 높이의 cap 배(기본 0.5),
 * 폭이 판 폭의 fill 배를 넘으면 줄인다. 위아래로 판 높이의 3%씩은 늘 비운다.
 */
export function logoFit(box: Box, logo: { w: number; h: number }, opts: FitOptions = {}): LogoFit {
  const scale = Math.min(((opts.cap ?? 0.5) * box.h) / logo.h, ((opts.fill ?? 0.9) * box.w) / logo.w, (0.94 * box.h) / logo.h);
  const width = logo.w * scale;
  const height = logo.h * scale;
  return { scale, x: (box.w - width) / 2, y: (box.h - height) / 2, width, height };
}

/** 마크 없는 곧은 글자 한 줄(시설 간판)을 판 가운데에 놓는다. 기본: 대문자 높이 = 판 높이의 0.4, 폭 상한 0.9. */
export function labelLayout(box: Box, textEm: number, opts: FitOptions = {}): Label {
  const fs = Math.min(((opts.cap ?? 0.4) * box.h) / CAP, ((opts.fill ?? 0.9) * box.w) / textEm);
  return { fontSize: fs, textX: (box.w - textEm * fs) / 2, baseline: (box.h + CAP * fs) / 2 };
}

export interface BoardTile {
  /** 판 위 구간(0~1, y는 아래가 0). */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** 칸 안 구간(0~1, v는 아래가 0). */
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

/**
 * 가로세로 비 boardAspect인 판에 칸(cellAspect)을 제 비율로 붙이는 조각들(늘 좌우·상하 대칭).
 * 판이 더 길쭉하면 가운데 조각 + 양옆 민판, 더 뭉툭하면 가운데 띠 + 위아래 민판. 민판은 칸 가장자리 한 줄을 늘여 쓴다.
 * margin = 칸 양옆에서 쓰지 않는 폭(멀리서 밉맵이 옆 칸과 섞이는 자리)이자 민판이 읽는 줄의 위치.
 */
export function boardTiles(boardAspect: number, cellAspect: number, margin = 0.03): BoardTile[] {
  const [u0, u1] = [margin, 1 - margin];
  const used = cellAspect * (u1 - u0);
  const full = { x0: 0, x1: 1, y0: 0, y1: 1, u0, u1, v0: 0, v1: 1 };
  const side = (1 - Math.min(used / boardAspect, boardAspect / used)) / 2;
  if (side < 1e-9) return [full];
  if (boardAspect > used) {
    return [
      { ...full, x1: side, u1: u0 },
      { ...full, x0: side, x1: 1 - side },
      { ...full, x0: 1 - side, u0: u1 },
    ];
  }
  return [
    { ...full, y1: side, v0: margin, v1: margin },
    { ...full, y0: side, y1: 1 - side },
    { ...full, y0: 1 - side, v0: 1 - margin, v1: 1 - margin },
  ];
}

/**
 * 긴 판(가로세로 비 pitchAspect)을 tiles구획으로 나눠 구획마다 칸을 한 번씩 놓을 때,
 * 칸이 제 비율로 보이는 구획 안 확대율(1이면 칸이 구획을 꽉 채운다).
 */
export function tileZoom(pitchAspect: number, cellAspect: number, tiles: number): number {
  return pitchAspect / (cellAspect * tiles);
}

/** 판 가로 위치 u(0~1) → 칸 가로 좌표. 구획 가운데에 칸을 놓고 그 바깥은 칸 가장자리(inset)로 고정한다(셰이더와 같은 식). */
export function tileU(u: number, tiles: number, zoom: number, inset = 0): number {
  const t = u * tiles - Math.floor(u * tiles);
  return Math.min(1 - inset, Math.max(inset, (t - 0.5) * zoom + 0.5));
}

type Rect = readonly [number, number, number, number];

/** 칸 [x, y, w, h]을 바탕색으로 칠하고, 판 비율(aspect)에 맞춰 가로를 누른 좌표계(원점 = 칸 왼쪽 위)에서 그린다. */
function inCell(ctx: CanvasRenderingContext2D, [x, y, w, h]: Rect, aspect: number | undefined, bg: string, paint: (box: Box) => void): void {
  const s = aspect ? squeezeFor(w, h, aspect) : 1;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  ctx.translate(x, y);
  ctx.scale(s, 1);
  paint({ w: w / s, h });
  ctx.restore();
}

/** 넓은 글꼴(WORDMARK_FONT)로 쓴 글자의 폭 ÷ 글자 크기. */
function wordmarkEm(ctx: CanvasRenderingContext2D, text: string): number {
  ctx.font = `${WORDMARK_WEIGHT} 100px ${WORDMARK_FONT}`;
  return ctx.measureText(text).width / 100;
}

function fillWordmark(ctx: CanvasRenderingContext2D, text: string, l: Label, color: string): void {
  ctx.font = `${WORDMARK_WEIGHT} ${l.fontSize}px ${WORDMARK_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  ctx.fillText(text, l.textX, l.baseline);
}

export interface FitDraw extends FitOptions {
  /** 칸이 붙는 판의 가로세로 비. 없으면 칸과 같다(누르지 않음). */
  aspect?: number;
}

/**
 * 아틀라스 칸에 자사 상표를 그린다: 먹색 바탕 + 로고 그림.
 * 그림은 따로 받아 오므로(loadLogoImage) 아직이면 먹색 판만 칠한다 — 아틀라스는 whenSignsReady에서 다시 그린다.
 */
export function drawHouseLogo(ctx: CanvasRenderingContext2D, rect: Rect, o: FitDraw = {}): void {
  inCell(ctx, rect, o.aspect, HOUSE.ink, (box) => {
    const img = logoImage();
    if (!img) return;
    const f = logoFit(box, LOGO_SIZE, o);
    ctx.drawImage(img, f.x, f.y, f.width, f.height);
  });
}

export interface LabelDraw extends FitDraw {
  bg: string;
  fg: string;
}

/** 아틀라스 칸에 시설 간판(바탕색 + 곧은 글자 한 줄)을 그린다. 서킷 자체의 안내판이라 UI의 넓은 글꼴(--font-wide)을 쓴다. */
export function drawLabel(ctx: CanvasRenderingContext2D, rect: Rect, text: string, o: LabelDraw): void {
  inCell(ctx, rect, o.aspect, o.bg, (box) => fillWordmark(ctx, text, labelLayout(box, wordmarkEm(ctx, text), o), o.fg));
}

/**
 * 간판 글꼴(시설 안내판 Zalando, 후원사 Saira 곧은·기울임, 숫자 Barlow)이 다 오면 한 번, 자사 로고 그림이 오면 한 번 redraw를 부른다.
 * 캔버스 글자는 글꼴이 오기 전에 그리면 시스템 글꼴로 남고 로고는 빈 판으로 남으므로, 먼저 그려 두고 도착하면 다시 그린다.
 * 둘을 따로 기다려서 한쪽이 늦거나 실패해도 다른 쪽은 그려진다.
 */
export function whenSignsReady(redraw: () => void): void {
  if (typeof document === 'undefined' || !document.fonts) return;
  const faces = [`${WORDMARK_WEIGHT} 48px ${WORDMARK_FONT}`, `italic 800 48px ${SIGN_FONT}`, `800 48px ${SIGN_FONT}`, `600 48px ${NUM_FONT}`, `700 48px ${NUM_FONT}`];
  void sceneLoad(Promise.allSettled(faces.map((f) => document.fonts.load(f))).then(redraw));
  void sceneLoad(loadLogoImage().then(redraw, () => {}));
}
