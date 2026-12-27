import type { CarClass, CarSpec } from '../../../sim/vehicle/types';
import { capLabel, isLowest, isOverCap } from '../../online/classLimit';
import { CLASS_LABEL, CLASS_ORDER, carSpecCells, type Cell } from '../model';

/**
 * 차고 화면의 순수 계산: 둘러보기/결정 상태, 등급 건너뛰기, 썸네일 띠 밀기, 긴 모델명 맞추기.
 * DOM을 모른다(화면은 garage.ts, 띠는 garageStrip.ts).
 */

// ── 둘러보기와 결정 ────────────────────────────────────────────────────────
// 띠에서 옮겨 다니는 것은 둘러보기(배경 차와 정보만 바뀐다)이고, Enter로 결정해야 타는 차가 바뀌어 저장된다.

export interface GarageFlow {
  /** 지금 타는 차(저장된 차)의 번호. */
  owned: number;
  /** 화면에 띄워 보고 있는 차의 번호. */
  viewing: number;
}

/** Enter가 하는 일: 보던 차로 바꾸기, 또는(이미 타는 차면) 설정 화면(레이스 설정·기록 도전 중 준비하던 것)으로. */
export type GarageAction = 'switch' | 'setup';

export function isBrowsing(flow: GarageFlow): boolean {
  return flow.viewing !== flow.owned;
}

export function primaryAction(flow: GarageFlow): GarageAction {
  return isBrowsing(flow) ? 'switch' : 'setup';
}

/**
 * 차고에 들어오면 보고 있는 차: 지금 타는 차. cap = 방의 등급 상한 — 타는 차가 걸리면 고를 수 있는 가장 높은 등급의 마지막 차를 둘러본다
 * (못 고르는 등급 바로 앞이다). 그 차가 좋으면 Enter 한 번이면 된다.
 */
export function enterGarage(owned: number, cars: readonly CarSpec[], cap: CarClass | null = null): GarageFlow {
  const over = isOverCap(cap, cars[owned]!.carClass);
  return { owned, viewing: over ? cars.findLastIndex((c) => c.carClass === cap) : owned };
}

/** 다른 차를 본다(타는 차는 그대로). 없는 번호면 그대로 돌려준다. */
export function browse(flow: GarageFlow, index: number, count: number): GarageFlow {
  if (!Number.isInteger(index) || index < 0 || index >= count) return flow;
  return { owned: flow.owned, viewing: index };
}

/** 결정: 보던 차가 타는 차가 된다. */
export function decide(flow: GarageFlow): GarageFlow {
  return { owned: flow.viewing, viewing: flow.viewing };
}

export interface CarStatus {
  browsing: boolean;
  /** 보고 있는 차의 상태("지금 타는 차" / "둘러보는 중"), 방에서 고를 수 없는 차면 그 까닭. */
  state: string;
  /** Enter가 하는 일. 고를 수 없는 차면 없다(null). */
  action: string | null;
  /** 스탯 차이(부호 숫자)의 기준. 둘러보는 중이 아니면 빈 글자. 모델명 뒤에 조사를 붙이지 않는다(라틴 글자라 와/과를 고를 수 없다). */
  compare: string;
}

/** 방에서 온 차고가 돌아가는 곳(타는 차의 Enter · Esc). */
export const TO_LOBBY = '대기실로';
/** 타는 차에서 Enter로 갈 곳: 준비하던 것의 설정 화면, 방에서 왔으면 대기실. */
const NEXT = { race: '레이스 설정', challenge: '기록 도전', room: TO_LOBBY } as const;

/** 방의 등급 제한에 걸리는 차를 가리키는 말(띠의 등급 이름표 · 읽어 주는 이름). */
export const OFF_LIMITS = '고를 수 없음';

/** next = 준비하던 것(MenuContext.preparing) · cap = 방의 등급 상한. */
export function carStatus(flow: GarageFlow, cars: readonly CarSpec[], next: keyof typeof NEXT = 'race', cap: CarClass | null = null): CarStatus {
  const browsing = isBrowsing(flow);
  const status = browsing
    ? { browsing, state: '둘러보는 중', action: '이 차로 바꾸기', compare: `지금 타는 ${cars[flow.owned]?.model ?? '차'} 대비` }
    : { browsing, state: '지금 타는 차', action: NEXT[next], compare: '' };
  if (cap === null || !isOverCap(cap, cars[flow.viewing]!.carClass)) return status;
  // 「이 방에서는」이 없으면 잠긴(사야 하는) 차로 읽힌다
  return { ...status, state: `이 방에서는 ${isLowest(cap) ? CLASS_LABEL[cap] : capLabel(cap)} 차만 고를 수 있습니다.`, action: null };
}

/**
 * 마우스로 올려 두기만 한(아직 고르지 않은) 것. 그때 Enter는 그 차를 보거나 그 색을 고르는 일을 먼저 한다.
 * 방향키로 옮기면 바로 고르므로, 키보드만 쓸 때는 언제나 null이다.
 */
export type Hovered = 'car' | 'paint' | null;

/** Enter 안내 두 곳에 찍는 말. 한 번에 같이 받아 같이 찍는다(따로 계산하면 어긋난다). */
export interface EnterLabels {
  /** 이름 아래 버튼: 언제나 위에 적힌 차(보고 있는 차)에 하는 일. 포인터가 어디에 올라가 있든 바뀌지 않는다. */
  button: string;
  /** 조작 안내 줄의 Enter 칸: 지금 Enter 키가 하는 일(없으면 null). 올려 두기만 한 차·색이 있으면 그것을 먼저 고른다. */
  bar: string | null;
}

export function enterLabels(status: CarStatus, hovered: Hovered): EnterLabels {
  const bar = hovered === 'car' ? '이 차 보기' : hovered === 'paint' ? '이 색 고르기' : status.action;
  return { button: status.action ?? '', bar };
}

/** 띠의 차 이름표를 읽어 주는 이름: 브랜드 모델, 등급(, 지금 타는 차)(, 고를 수 없음). */
export function carLabel(car: CarSpec, owned: boolean, cap: CarClass | null = null): string {
  return [`${car.brand} ${car.model}`, CLASS_LABEL[car.carClass], ...(owned ? ['지금 타는 차'] : []), ...(isOverCap(cap, car.carClass) ? [OFF_LIMITS] : [])].join(', ');
}

// ── 배경 차 미리보기 ───────────────────────────────────────────────────────

/**
 * 배경 차를 바꾸는 일은 무겁다(차를 새로 만든다). 잇달아 옮길 때 이만큼(ms) 멈춰야 바꾼다.
 * 키 반복 간격(30~50ms)보다 길고, 한 번씩 누르는 간격보다 짧다.
 */
export const PREVIEW_REST = 90;

/**
 * 지금(now) 배경 차를 바꾸려 할 때 기다릴 시간(ms). last = 마지막으로 바꾼 시각.
 * 쉬다가 옮기면 0(바로), 방금 바꿨는데 또 옮기면 rest(그 사이 또 옮기면 다시 기다린다 → 키를 누르고 있으면 뗀 뒤에 한 번만).
 */
export function previewDelay(now: number, last: number, rest = PREVIEW_REST): number {
  return now - last >= rest ? 0 : rest;
}

// ── 등급 건너뛰기(Q/E) ─────────────────────────────────────────────────────

/**
 * index의 차에서 이전(-1)/다음(1) 등급의 첫 차 번호. 끝에서는 반대쪽 끝 등급으로 돌고, 차가 없는 등급은 건너뛴다.
 * classes = 차 목록 순서대로의 등급.
 */
export function jumpClass(classes: readonly CarClass[], index: number, dir: 1 | -1, order: readonly CarClass[] = CLASS_ORDER): number {
  if (index < 0 || index >= classes.length) return index;
  const present = order.filter((c) => classes.includes(c));
  const at = present.indexOf(classes[index]!);
  if (at < 0) return index;
  return classes.indexOf(present[(at + dir + present.length) % present.length]!);
}

// ── 썸네일 띠 밀기 ─────────────────────────────────────────────────────────

export interface StripView {
  /** 보이는 폭(px). */
  viewport: number;
  /** 띠 전체 폭(px). */
  content: number;
  /** 포커스한 칸 양옆으로 이만큼은 더 보이게 한다(옆 차가 걸쳐 보여 더 있다는 것을 안다). */
  peek: number;
}

/** 띠를 밀 수 있는 범위(0 ~ 띠 폭 − 보이는 폭) 안으로 자른다. 정수 픽셀. */
export function clampStripOffset(offset: number, view: StripView): number {
  const max = Math.max(0, view.content - view.viewport);
  return Math.round(Math.min(max, Math.max(0, offset)));
}

/**
 * 포커스한 칸(start~end, 띠 좌표)이 여유(peek)를 두고 보이도록 민 위치. 이미 보이면 지금 위치 그대로다
 * (칸을 옮길 때마다 띠가 출렁이지 않는다).
 */
export function stripOffset(offset: number, item: { start: number; end: number }, view: StripView): number {
  let next = offset;
  next = Math.max(next, item.end + view.peek - view.viewport);
  // 왼쪽이 우선: 칸이 화면보다 넓으면 칸의 앞쪽을 보여 준다.
  next = Math.min(next, item.start - view.peek);
  return clampStripOffset(next, view);
}

/** 가려진 차가 있는 쪽(그쪽 가장자리를 흐린다). */
export function stripEdges(offset: number, view: StripView): { left: boolean; right: boolean } {
  const max = Math.max(0, view.content - view.viewport);
  return { left: offset > 0.5, right: offset < max - 0.5 };
}

// ── 긴 모델명 ──────────────────────────────────────────────────────────────

export interface NameFit {
  /** 한 줄 또는 두 줄. */
  lines: string[];
  /** 글자 크기 배수(1 = 기본 크기). */
  scale: number;
}

/** 한 줄을 지키려고 줄여도 되는 한계. 이보다 더 줄여야 하면 두 줄로 나눈다. */
const KEEP_ONE_LINE = 0.86;
/** 이 아래로는 줄이지 않는다. */
const MIN_SCALE = 0.5;

/**
 * 모델명을 폭 avail(px) 안에 넣는다. measure = 기본 크기에서 글자 폭(px)을 재는 함수.
 * 들어가면 그대로, 조금 넘치면 한 줄을 지키며 살짝 줄이고, 많이 넘치면 긴 쪽이 가장 짧아지는 낱말 경계에서 두 줄로 나눈다.
 * most = 쓸 수 있는 줄 수(낮은 창은 한 줄 — garage.css --name-lines): 1이면 많이 넘쳐도 나누지 않고 줄인다.
 */
export function fitName(name: string, avail: number, measure: (text: string) => number, most = 2): NameFit {
  const full = measure(name);
  if (!(avail > 0) || !(full > 0) || full <= avail) return { lines: [name], scale: 1 };
  const words = name.split(' ').filter((w) => w !== '');
  if (full * KEEP_ONE_LINE <= avail || words.length < 2 || most < 2) return { lines: [name], scale: Math.max(MIN_SCALE, avail / full) };
  let lines: string[] = [name];
  let widest = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const w = Math.max(measure(a), measure(b));
    if (w < widest) {
      widest = w;
      lines = [a, b];
    }
  }
  return { lines, scale: Math.min(1, Math.max(MIN_SCALE, avail / widest)) };
}

// ── 제원 ───────────────────────────────────────────────────────────────────

/** 제원 4칸: 구동·엔진·출력·무게(등급은 이름 옆에 따로 보여 준다). */
export function specCells(car: CarSpec): Cell[] {
  return carSpecCells(car).filter((c) => c.k !== '등급');
}
