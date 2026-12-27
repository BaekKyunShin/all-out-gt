import { DEG, TAU, angleDelta, clamp, damp, lerp, smoothstep } from '../core/math';
import type { CamPose, CarPose } from '../render/camera/cinematic';
import { newEye, partyFar, rowsBehind, solveParty, type Eye, type PartyCar } from './room/roomShot';

/**
 * 메뉴 뒤 배경 장면의 카메라 구도(순수 계산). 화면마다 "차가 화면 어디에 얼마나 크게 놓이는지"(구도 영역)와
 * 카메라 방위각·높이·화각만 정해 두고, 거리와 시선은 차 치수·화면비에 맞춰 푼다 → 어느 차든 같은 구도가 나온다.
 * - 좌표: 차 상자 가운데의 노면 점이 원점, 앞(ahead)·왼쪽(left)·위(up). 방위각은 차 앞 0에서 왼쪽으로 +.
 * - 화면 좌표: 왼쪽 위 (0, 0) → 오른쪽 아래 (1, 1).
 * - 화면이 바뀌면 차를 중심으로 호를 그리며 새 구도로 옮겨 가고, 머무는 동안은 몇 도 범위를 아주 느리게 오간다.
 * - 움직임 줄이기(prefers-reduced-motion)에서는 전환도 숨쉬기도 없이 화면마다 멈춘 구도로 바로 바뀐다(MenuStage.setReducedMotion).
 */
export type StageScreen = 'title' | 'main' | 'garage' | 'setup' | 'records' | 'settings' | 'credits' | 'leaderboard';

export const STAGE_SCREENS: readonly StageScreen[] = ['title', 'main', 'garage', 'setup', 'records', 'settings', 'credits', 'leaderboard'];

/** 구도가 있는 화면인지(일시정지·결과는 레이스 장면 위라 메뉴 카메라와 무관). */
export function isStageScreen(screen: string): screen is StageScreen {
  return (STAGE_SCREENS as readonly string[]).includes(screen);
}

/**
 * 배경 구도. 'room'(친구 방 대기실)은 혼자 쓰는 화면들과 달리 내 차 하나가 아니라 출발 자리에 선 모두를 담는다(room/roomShot.ts).
 */
export type StageView = StageScreen | 'room';

/** 다른 화면의 구도를 빌려 쓰는 화면: 기록 도전 설정은 레이스 설정과 같은 틀(왼쪽 단·시간대·날씨 실시간 배경)이다. 친구 방에 들어가기 전(초대 코드)은 메인. */
const BORROWED: Readonly<Record<string, StageView>> = { challenge: 'setup', friends: 'main', room: 'room' };

/** 그 메뉴 화면의 배경 구도. 구도가 없는 화면(일시정지·결과·품질 안내)이면 null — 카메라는 그대로 둔다. */
export function stageFor(screen: string): StageView | null {
  if (isStageScreen(screen)) return screen;
  return BORROWED[screen] ?? null;
}

/**
 * 그 메뉴 화면의 배경에 상대 차(출발 그리드)를 세우는가. 기록 도전 설정은 레이스 설정 구도를 빌리지만 혼자 달리는 모드라
 * 그리드의 상대 차를 숨긴다(상대와 겨루는 줄로 읽히지 않게). 기록 도전의 랭킹 화면도 같다.
 * 차 뒤에서 앞을 보는 구도 중에도 앞줄의 차가 로고나 글자 뒤에 걸리는 것(alone)은 숨긴다.
 */
export function stageShowsRivals(screen: string, trackId?: string): boolean {
  if (screen === 'challenge' || screen === 'leaderboard') return false;
  const view = stageFor(screen);
  return view === null || view === 'room' || trackShot(view, trackId).alone !== true;
}

/**
 * 그 화면으로 옮긴 뒤 배경에 상대 차를 세우는가. 구도가 없는 화면(품질 안내·일시정지·결과)은 카메라도 그대로라
 * 지금 값(shown)을 그대로 둔다 — 기록 도전 설정에서 품질 안내로 넘어가도 뒤에 숨겨 둔 그리드가 튀어나오지 않게.
 */
export function stageRivalsAfter(screen: string, shown: boolean, trackId?: string): boolean {
  return stageFor(screen) ? stageShowsRivals(screen, trackId) : shown;
}

export const STAGE = {
  /** 화면 전환 시간(초). */
  move: 0.9,
  /** 대기실: 차가 들고 나 구도가 넓어지거나 좁아지는 시간(초). 굴러오는 차(5초)보다 먼저 자리를 잡는다. */
  regroup: 1.8,
  /**
   * 첫 등장(장면이 처음 밝아질 때, firstReveal.ts): 그 화면 구도보다 radius배 물러나고 azimuth도 앞쪽으로 비켜난 데서,
   * 조금 높은(rise m) 데서 출발해 duration초 동안 천천히 다가가며 옆으로 돈다. 밝아지는 동안 대부분 움직이고 길게 감속한다.
   */
  arrive: { duration: 3.4, azimuth: 11, radius: 1.28, rise: 0.12 },
  /**
   * UI가 놓이는 곳(화면 폭 비율, 16:9 기준): 왼쪽 단 본문은 uiBody에서 끝나고 그 가림막은 uiScrim에서 완전히 풀린다.
   * 차는 uiLeft 오른쪽에만 놓인다. 글만 읽는 화면(기록·설정)은 가림막이 풀리는 곳까지 조용해야 한다(노면뿐).
   */
  uiBody: 0.33,
  uiLeft: 0.4,
  uiScrim: 0.52,
  /** 차고 화면 아래 썸네일 띠 높이 비율. 차는 여기 들어가지 않는다. */
  garageStrip: 0.22,
  /**
   * 랭킹 판을 비켜 둘 때(boardShot): 판 끝과 차 상자 사이 여유(화면 폭 비율), 그리고 민 폭의 몇 배만큼 영역 폭을 줄이는가 —
   * 아주 좁은 창(1024×768)에서도 차가 반 넘게 화면 밖으로 나가지 않게 조금 작게 한다.
   */
  boardGap: 0.02,
  boardShrink: 0.37,
  /** 화면 가장자리 여백(차가 잘리지 않게). */
  edge: 0.03,
  /**
   * 차 상자 여유(m). 실제 모델은 치수보다 거울만큼 넓고 날개만큼 높으며, 차체 가운데가 어림값에서 ±0.13m 벗어난다
   * (12종 실측: 길이 = 치수, 폭 +0.16, 높이 최대 +0.19).
   */
  pad: { ahead: 0.2, side: 0.1, up: 0.2 },
  /** 카메라 최소 높이(노면 위 m). */
  minHeight: 0.3,
  /** 열린 쪽 벽 앞에 남기는 여유(m). */
  wallGap: 1.5,
  /** 차에서 이보다 멀어지지 않는다(m). 모자라면 화각을 넓힌다. */
  maxRadius: 20,
  /** 열린 쪽이 아무리 좁아도 이만큼은 떨어진다(m): 벽을 넘더라도 차에 파묻히는 것보다 낫다. */
  minRadius: 6,
  /** 화각을 넓혀도 여기까지(도). 이보다 넓으면 화면 가장자리의 차가 늘어져 구도를 풀 수 없다. */
  maxFov: 72,
  /** 차를 바꿨을 때 새 치수로 따라가는 빠르기(1/초). */
  carEase: 6,
  /** 달리 인 주기 = 좌우 왕복 주기 × 이 값(두 움직임이 같은 박자로 되풀이되지 않게). */
  dollyRatio: 1.37,
  /**
   * 메뉴에서 숨기는 AI 차의 자리: 카메라가 다니는 곳(열린 쪽으로 near m보다 바깥, 앞뒤 along m 안쪽)과
   * 같은 줄 바로 뒤(behind m 안쪽 — 앞 3/4 숏의 화면 가장자리에 코만 걸린다).
   */
  zone: { near: 2, along: 14, behind: 20 },
  /** 레이스 설정의 시간대·날씨 미리보기: 마지막으로 고른 뒤 이만큼(초) 지나 적용한다. */
  previewDelay: 0.15,
  /** 차고에서 차를 고른 뒤, 더 바꾸지 않고 이만큼(초) 지나면 배경의 상대 그리드를 그 차에 맞춰 바꾼다(차를 넘길 때마다 바꾸지 않는다). */
  gridDelay: 0.8,
  /**
   * 메뉴에서 전조등이 노면에 떨구는 빛(스포트라이트 세기, 레이스는 320). 끈다: 차 코가 UI 쪽(화면 왼쪽)을 향해
   * 빛 웅덩이가 메뉴 글자·로고 바로 뒤에 고인다. 램프 자체의 발광(차 재질)은 시간대에 맞춰 그대로 켠다.
   */
  roadLight: 0,
  /**
   * 얕은 피사계 심도(render/core/focusBlur.ts): 차 상자의 가장 먼 꼭짓점 뒤 margin(m)부터 흐려지기 시작해
   * range(m) 더 가면 완전히 흐리다. 차 전체는 늘 또렷하고, 그 너머 벽·간판·관중은 글자로 읽히지 않을 만큼 부드러워진다.
   */
  focus: { margin: 0.5, range: 14 },
  /**
   * 대기실의 배경 흐림: 여러 대라 카메라가 멀어, 같은 부드러움이면 더 길게 풀린다. 뒤에 줄이 있으면 높은 데서 보므로 덜 흐린다(rows — 많이 흐리면
   * 장난감처럼 보인다). follow = 사람이 늘 때 초점이 따라가는 빠르기(1/초).
   */
  roomFocus: { range: 46, strength: 0.5, rows: 0.3, follow: 3 },
} as const;

/** 구도 계산에 쓰는 차 치수(m). centerAhead = 차 원점(무게중심)에서 차체 가운데까지 앞쪽 거리. */
export interface StageCar {
  length: number;
  width: number;
  height: number;
  centerAhead: number;
}

/** 차 원점은 무게중심이고 바퀴는 축거에 맞춰 놓이므로, 차체 가운데는 축거 가운데(앞축 하중이 적을수록 앞쪽)로 어림한다. */
export function stageCar(spec: { dims: { length: number; width: number; height: number; wheelbase: number }; weightFront: number }): StageCar {
  const d = spec.dims;
  return { length: d.length, width: d.width, height: d.height, centerAhead: (0.5 - spec.weightFront) * d.wheelbase };
}

export interface ScreenRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface StageShot {
  /** 카메라 방위각(도): 차 앞 0, 열린 쪽(보통 왼쪽)으로 +. 90 = 옆, 180 = 뒤. */
  azimuth: number;
  /** 카메라 높이(노면 위 m). */
  height: number;
  /** 세로 화각(도). */
  fov: number;
  /** 구도 영역: 차 상자(여유 포함)의 투영이 이 가운데에, 가로나 세로를 꽉 채워 놓인다. */
  frame: ScreenRect;
  /** 숨쉬기: 방위각 왕복 폭(±도)과 주기(초). */
  sway: number;
  period: number;
  /** 숨쉬기: 달리 인 폭(차 크기 비율). 가장 물러났을 때 차가 구도 영역의 (1 − dolly)배. */
  dolly: number;
  /** 배경 흐림 세기(0~1, 얕은 피사계 심도). 0이면 장면 전체가 또렷하다. */
  blur: number;
  /** 상대 차를 세우지 않는다. */
  alone?: true;
  /** 차를 뒤로 돌려 세운다: 볼 풍경이 레이스가 향하는 쪽에만 있어도 차의 앞모습을 보인다. */
  turned?: true;
}

/**
 * 화면별 구도. 카메라는 늘 차의 열린 쪽(도심 그리드에서는 왼쪽 = 트랙 가운데)에 있어 차 코가 화면 왼쪽(UI 쪽)을 향한다.
 * 앞·옆에서 낮게 보면 차 너머로 관중석이(얕은 피사계 심도로 부드럽게), 뒤에서 보면 출발 게이트와 도심이 깔린다.
 * 위에서 내려다보면 배경이 노면뿐이다: 글만 읽는 화면(기록·설정)은 이 구도로 왼쪽 단 뒤를 비운다.
 * UI는 왼쪽(본문 33%, 가림막 52%까지)과(차고는) 아래 22%에 놓이므로 차는 오른쪽에 둔다.
 */
export const MENU_SHOTS: Record<StageScreen, StageShot> = {
  // 낮은 앞 3/4 영웅 숏, 긴 렌즈. 차는 오른쪽 2/3 지점, 로고가 놓일 왼쪽 아래는 노면. 관중석 지붕 조명이 차로 모여든다.
  title: { azimuth: 30, height: 0.45, fov: 28, frame: { x0: 0.4, y0: 0.36, x1: 0.97, y1: 0.78 }, sway: 2.5, period: 28, dolly: 0.05, blur: 1 },
  // 타이틀에서 옆으로 더 돌아간 3/4. 오른쪽 아래 "다음 레이스" 카드 위로 차를 올린다.
  main: { azimuth: 50, height: 0.62, fov: 30, frame: { x0: 0.4, y0: 0.22, x1: 0.97, y1: 0.62 }, sway: 2.5, period: 30, dolly: 0.04, blur: 1 },
  // 차 전체가 보이는 옆 3/4. 아래 썸네일 띠 위.
  garage: { azimuth: 64, height: 1.15, fov: 30, frame: { x0: 0.4, y0: 0.2, x1: 0.97, y1: 0.72 }, sway: 3, period: 32, dolly: 0.03, blur: 1 },
  // 차 뒤 높은 곳에서 메인 직선·출발 게이트·도심·하늘을 넓게(시간대·날씨가 잘 읽힌다). 차는 오른쪽 아래. 장면이 주인공이라 흐리지 않는다.
  setup: { azimuth: 168, height: 3.8, fov: 50, frame: { x0: 0.64, y0: 0.73, x1: 0.88, y1: 0.96 }, sway: 1.2, period: 34, dolly: 0.04, blur: 0 },
  // 앞 3/4을 높은 데서 내려다본다: 표 뒤는 노면뿐(게이트 전광판·앞쪽 그리드·관중석이 화면에 들지 않는다). 차는 가림막 밖 오른쪽.
  records: { azimuth: 40, height: 7.5, fov: 36, frame: { x0: 0.54, y0: 0.16, x1: 0.95, y1: 0.64 }, sway: 2, period: 30, dolly: 0.04, blur: 1 },
  // 옆 3/4을 조금 낮은 데서 내려다본다: 값 칸 뒤는 노면뿐. 더 뒤로 돌면 같은 줄 앞차가 화면 왼쪽 끝에 걸린다.
  settings: { azimuth: 70, height: 6.5, fov: 36, frame: { x0: 0.53, y0: 0.18, x1: 0.96, y1: 0.6 }, sway: 2, period: 36, dolly: 0.04, blur: 1 },
  // 기록과 같은 숏(메인에서만 오가므로 겹쳐도 된다): 긴 목록 뒤는 노면뿐.
  credits: { azimuth: 40, height: 7.5, fov: 36, frame: { x0: 0.54, y0: 0.16, x1: 0.95, y1: 0.64 }, sway: 2, period: 30, dolly: 0.04, blur: 1 },
  // 랭킹: 기록과 같은 숏(확정 시안 — 판 오른쪽에 차가 온전히). 판이 차 자리를 덮는 좁은 창에서는 창 크기에 맞춰 차를 민다(shotFor).
  leaderboard: { azimuth: 40, height: 7.5, fov: 36, frame: { x0: 0.54, y0: 0.16, x1: 0.95, y1: 0.64 }, sway: 2, period: 30, dolly: 0.04, blur: 1 },
};

/** 알프스의 글만 읽는 화면(기록·설정·크레딧·랭킹): 차를 작게 오른쪽 아래에 두고 산을 흐린다. 더 뒤로 돌면 출발 게이트의 검은 간판이 글 옆으로 삐져나온다. */
const READING: StageShot = { azimuth: 134, height: 2, fov: 44, frame: { x0: 0.54, y0: 0.6, x1: 0.94, y1: 0.92 }, sway: 1.5, period: 32, dolly: 0.04, blur: 1, alone: true };

/** 레드 캐니언의 글만 읽는 화면: 같은 짜임으로 붉은 절벽을 흐린다. */
const READING_CANYON: StageShot = { ...READING, azimuth: 146 };

/** 관중석이 한 층인 두 서킷의 레이스 설정: 조금 더 뒤로 돌아, 관중석의 전광판이 맨 위 서킷 이름 줄 뒤가 아니라 그 오른쪽에 선다(숨쉬기로 흔들려도). */
const SETUP_LAND: StageShot = { ...MENU_SHOTS.setup, azimuth: 173 };

/**
 * 트랙마다 다른 구도(없는 화면은 MENU_SHOTS 그대로).
 * 알프스는 출발 직선 정면(동쪽)의 베터호른이 주인공이다: 앞에서 보면 피트 벽뿐이라 차 뒤 비스듬히 서서 산을 함께 담는다.
 * 뒤로 돌수록(180) 산이 넓어지고 옆으로 설수록(90) 피트 건물이 산을 가린다. 차고는 차를 고르는 화면이라 앞모습 그대로다.
 * 레드 캐니언은 출발 직선 오른쪽 앞의 큰 절벽이다: 135도보다 옆에 서면 피트 건물이 절벽을 다 가린다. 차고도 절벽을 담느라 차의 뒤 옆모습이다.
 */
export const TRACK_SHOTS: Readonly<Record<string, Partial<Record<StageScreen, StageShot>>>> = {
  alpine: {
    // 산이 왼쪽 위에서 가운데까지, 차는 오른쪽 아래. 장면이 주인공이라 흐리지 않는다.
    title: { azimuth: 143, height: 0.85, fov: 42, frame: { x0: 0.46, y0: 0.55, x1: 0.95, y1: 0.88 }, sway: 1.6, period: 28, dolly: 0.05, blur: 0, alone: true },
    // 타이틀보다 조금 더 뒤, 더 낮은 데서. 오른쪽 아래 「다음 레이스」 카드 위로 차를 올린다(1280×720에서도 겹치지 않게).
    main: { azimuth: 151, height: 0.5, fov: 42, frame: { x0: 0.48, y0: 0.32, x1: 0.95, y1: 0.595 }, sway: 1.6, period: 30, dolly: 0.04, blur: 0 },
    setup: SETUP_LAND,
    // 글만 읽는 화면들: 같은 산을 배경 흐림으로 가라앉힌다(글자 뒤가 조용하게).
    records: READING,
    credits: READING,
    leaderboard: READING,
    settings: READING,
  },
  canyon: {
    title: { azimuth: 143, height: 0.85, fov: 42, frame: { x0: 0.46, y0: 0.55, x1: 0.95, y1: 0.88 }, sway: 1.6, period: 28, dolly: 0.05, blur: 0, alone: true },
    main: { azimuth: 151, height: 0.5, fov: 44, frame: { x0: 0.48, y0: 0.32, x1: 0.95, y1: 0.595 }, sway: 1.6, period: 30, dolly: 0.04, blur: 0 },
    setup: SETUP_LAND,
    // 차가 주인공이라 절벽은 알아볼 만큼만 부드럽게. 차를 고르는 화면이라 돌려 세워 앞모습을 보인다.
    garage: { azimuth: 140, height: 0.85, fov: 40, frame: { x0: 0.45, y0: 0.34, x1: 0.96, y1: 0.73 }, sway: 2, period: 32, dolly: 0.03, blur: 0.35, alone: true, turned: true },
    records: READING_CANYON,
    credits: READING_CANYON,
    leaderboard: READING_CANYON,
    settings: READING_CANYON,
  },
};

/**
 * 그 트랙에서 그 화면의 구도. soft = 배경을 흐릴 수 있나 — 품질 「낮음」에는 흐림이 없어, 풍경을 다 흐려 깔던 글 화면은 뒤가 노면뿐인
 * 공통 구도로 돌아간다(안 그러면 출발 게이트의 전광판이 숫자 바로 뒤에 또렷하게 선다).
 */
function trackShot(screen: StageScreen, trackId?: string, soft = true): StageShot {
  const own = trackId !== undefined ? TRACK_SHOTS[trackId]?.[screen] : undefined;
  return own && (soft || own.blur < 1) ? own : MENU_SHOTS[screen];
}

/**
 * 랭킹 판이 끝나는 곳(화면 폭 비율): src/ui/online/leaderboard.css의 `.ol-lb`(왼쪽 정렬선 96u에서 폭 max(710px, 840u), 화면 폭 − 양쪽 여백까지)와
 * tokens.css의 `--px`(min(1px, 100vw / 960, 100vh / 640)) · `--u`(clamp(0.75 × --px, min(0.0521vw, 0.0926vh), 2px))를 그대로 옮긴 것 —
 * CSS를 바꾸면 여기도(순위 화면 브라우저 시험이 실제 판과 견준다).
 * 판이 최소 폭에서 멈춰 작은 창일수록 화면을 더 덮는다: 1920×1080 0.49 · 1280×720 0.61 · 1024×768 0.76. width·height = 창 CSS px.
 */
export function boardEdge(width: number, height: number): number {
  const px = Math.min(1, width / 960, height / 640);
  const u = clamp(Math.min(0.000521 * width, 0.000926 * height), 0.75 * px, 2);
  const left = 96 * u;
  return (left + Math.min(Math.max(710 * px, 840 * u), width - 2 * left)) / width;
}

/** 랭킹 구도의 영역을 판 끝 오른쪽으로 민다(민 만큼 조금 작게, 위아래는 그대로). 판이 영역에 닿지 않으면 그대로. */
function clearOfBoard(f: ScreenRect, edge: number, out: ScreenRect): ScreenRect {
  const x0 = Math.max(f.x0, edge + STAGE.boardGap);
  const push = x0 - f.x0;
  out.x0 = x0;
  out.x1 = x0 + (f.x1 - f.x0) - push * STAGE.boardShrink;
  out.y0 = f.y0;
  out.y1 = f.y1;
  return out;
}

const boardShot: StageShot = { ...MENU_SHOTS.leaderboard, frame: { ...MENU_SHOTS.leaderboard.frame } };

/**
 * 창 크기(CSS px)에 맞춘 그 화면의 구도. 랭킹만 창에 따라 다르다: 넓은 창은 기록 화면과 같은 구도(차가 판 오른쪽에 온전히),
 * 판이 최소 폭에서 멈춰 차 자리를 덮는 좁은 창(1280×720부터)은 차를 판 끝 오른쪽으로 민다. 나머지 화면은 그 트랙의 구도 그대로(같은 객체).
 * 랭킹 구도의 답은 고쳐 쓰는 같은 객체다(프레임마다 새로 만들지 않는다).
 */
export function shotFor(screen: StageScreen, width: number, height: number, trackId?: string, soft = true): StageShot {
  const base = trackShot(screen, trackId, soft);
  if (screen !== 'leaderboard') return base;
  const edge = boardEdge(width, height);
  if (edge + STAGE.boardGap <= base.frame.x0) return base;
  const frame = clearOfBoard(base.frame, edge, boardShot.frame);
  Object.assign(boardShot, base);
  boardShot.frame = frame;
  return boardShot;
}

/** 카메라가 설 수 있는 쪽(1 = 차 왼쪽, −1 = 오른쪽)과 그쪽으로 나갈 수 있는 거리(m). */
export interface StageRoom {
  side: 1 | -1;
  reach: number;
}

/**
 * 열린 쪽: 차(트랙 가운데에서 왼쪽으로 lateral)에서 벽까지 더 먼 쪽. 카메라는 벽 앞 wallGap까지만 나간다.
 * wallLeft·wallRight = 트랙 가운데에서 벽 안쪽 면까지 거리.
 */
export function openSide(lateral: number, wallLeft: number, wallRight: number): StageRoom {
  const left = wallLeft - lateral;
  const right = wallRight + lateral;
  return left >= right ? { side: 1, reach: left - STAGE.wallGap } : { side: -1, reach: right - STAGE.wallGap };
}

/**
 * 플레이어 차 기준 (앞 along, 왼쪽 lateral)에 선 AI 차를 메뉴 배경에서 숨길지:
 * 카메라가 다니는 자리인 열린 쪽 옆줄의 바로 앞뒤 차, 그리고 구도 가장자리에 어색하게 걸리는 같은 줄 바로 뒤차.
 * 앞쪽 그리드는 남아 뒤에서 보는 숏(기록·레이스 설정)의 배경이 된다.
 */
export function inCameraZone(room: StageRoom, along: number, lateral: number): boolean {
  const z = STAGE.zone;
  if (room.side * lateral > z.near) return Math.abs(along) < z.along;
  return Math.abs(lateral) <= z.near && along < 0 && along > -z.behind;
}

/**
 * 카메라 자세(차 상자 가운데 기준 극좌표). pan·tilt = 차 상자 가운데(높이 절반)를 겨눈 시선에서 벗어난 각:
 * pan + = 왼쪽으로, tilt + = 위로. 차를 화면 가운데가 아닌 곳에 두는 만큼 시선이 비켜난다.
 */
export interface StagePose {
  /** 방위각(rad): 차 앞 0, 왼쪽 +. */
  azimuth: number;
  /** 수평 거리(m). */
  radius: number;
  /** 노면 위 높이(m). */
  height: number;
  pan: number;
  tilt: number;
  /** 세로 화각(도). */
  fov: number;
  /** 배경 흐림 세기(0~1). */
  blur: number;
  /** 차를 제자리에서 돌린 각(rad). 방위각은 돌리기 전의 차를 기준으로 한다. */
  spin: number;
}

export function newStagePose(): StagePose {
  return { azimuth: 0, radius: 12, height: 1, pan: 0, tilt: 0, fov: 30, blur: 0, spin: 0 };
}

/** 차를 spin만큼 돌린 뒤의 원점: 상자의 가운데(원점에서 앞으로 centerAhead)가 제자리에 있게. */
export function turnedOrigin(car: { x: number; z: number; yaw: number }, spin: number, centerAhead: number): { x: number; z: number } {
  return {
    x: car.x + (Math.sin(car.yaw) - Math.sin(car.yaw + spin)) * centerAhead,
    z: car.z + (Math.cos(car.yaw) - Math.cos(car.yaw + spin)) * centerAhead,
  };
}

function copyPose(out: StagePose, p: StagePose): StagePose {
  out.azimuth = p.azimuth;
  out.radius = p.radius;
  out.height = p.height;
  out.pan = p.pan;
  out.tilt = p.tilt;
  out.fov = p.fov;
  out.blur = p.blur;
  out.spin = p.spin;
  return out;
}

export interface StagePoint {
  ahead: number;
  left: number;
  up: number;
}

/** 카메라 위치(차 상자 가운데 기준). */
export function stageEye(pose: StagePose, out: StagePoint = { ahead: 0, left: 0, up: 0 }): StagePoint {
  out.ahead = Math.cos(pose.azimuth) * pose.radius;
  out.left = Math.sin(pose.azimuth) * pose.radius;
  out.up = pose.height;
  return out;
}

/** 차 상자(여유 포함) 여덟 꼭짓점의 화면 투영을 감싸는 사각형. */
function projectBox(azimuth: number, radius: number, height: number, pan: number, tilt: number, tanV: number, aspect: number, car: StageCar, out: ScreenRect): ScreenRect {
  const ea = Math.cos(azimuth) * radius;
  const el = Math.sin(azimuth) * radius;
  // 시선: 상자 가운데(높이 절반)를 겨눈 방향에서 pan·tilt만큼. 앞 = (ct·cp, ct·sp, st), 오른쪽 = (sp, −cp, 0), 위 = (−st·cp, −st·sp, ct).
  const psi = Math.atan2(-el, -ea) + pan;
  const theta = Math.atan2(car.height / 2 - height, radius) + tilt;
  const cp = Math.cos(psi);
  const sp = Math.sin(psi);
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  const ha = car.length / 2 + STAGE.pad.ahead;
  const hl = car.width / 2 + STAGE.pad.side;
  const top = car.height + STAGE.pad.up;
  out.x0 = out.y0 = Infinity;
  out.x1 = out.y1 = -Infinity;
  for (let k = 0; k < 8; k++) {
    const da = (k & 1 ? ha : -ha) - ea;
    const dl = (k & 2 ? hl : -hl) - el;
    const du = (k & 4 ? top : 0) - height;
    const depth = Math.max(1e-3, da * ct * cp + dl * ct * sp + du * st);
    const sx = 0.5 + (0.5 * (da * sp - dl * cp)) / depth / (tanV * aspect);
    const sy = 0.5 - (0.5 * (-da * st * cp - dl * st * sp + du * ct)) / depth / tanV;
    if (sx < out.x0) out.x0 = sx;
    if (sx > out.x1) out.x1 = sx;
    if (sy < out.y0) out.y0 = sy;
    if (sy > out.y1) out.y1 = sy;
  }
  return out;
}

/** 이 자세에서 차 상자(여유 포함)가 화면에 차지하는 사각형. */
export function screenBox(pose: StagePose, car: StageCar, aspect: number, out: ScreenRect = { x0: 0, y0: 0, x1: 0, y1: 0 }): ScreenRect {
  return projectBox(pose.azimuth, pose.radius, pose.height, pose.pan, pose.tilt, Math.tan((pose.fov * DEG) / 2), aspect, car, out);
}

/** 차 상자 가운데 기준 점 (앞 ahead, 왼쪽 left, 노면 위 up)의 카메라 축 거리(m): 시선 방향으로 잰 깊이. */
export function stageDepth(pose: StagePose, car: StageCar, ahead: number, left: number, up: number): number {
  const ea = Math.cos(pose.azimuth) * pose.radius;
  const el = Math.sin(pose.azimuth) * pose.radius;
  const psi = Math.atan2(-el, -ea) + pose.pan;
  const theta = Math.atan2(car.height / 2 - pose.height, pose.radius) + pose.tilt;
  const ct = Math.cos(theta);
  return (ahead - ea) * ct * Math.cos(psi) + (left - el) * ct * Math.sin(psi) + (up - pose.height) * Math.sin(theta);
}

/** 배경 흐림(얕은 피사계 심도) 설정: 카메라 축 거리 start(m)까지 또렷하고 그 뒤 range(m)에 걸쳐 흐려진다. */
export interface StageFocus {
  start: number;
  range: number;
  /** 세기(0~1). 0이면 흐리지 않는다. */
  strength: number;
}

/** 이 자세의 초점: 차 상자(여유 포함)의 가장 먼 꼭짓점 바로 뒤부터 흐려진다 → 어느 차·구도에서도 차 전체가 또렷하다. */
export function stageFocus(pose: StagePose, car: StageCar, out: StageFocus = { start: 0, range: 0, strength: 0 }): StageFocus {
  const ha = car.length / 2 + STAGE.pad.ahead;
  const hl = car.width / 2 + STAGE.pad.side;
  const top = car.height + STAGE.pad.up;
  let far = 0;
  for (let k = 0; k < 8; k++) far = Math.max(far, stageDepth(pose, car, k & 1 ? ha : -ha, k & 2 ? hl : -hl, k & 4 ? top : 0));
  out.start = far + STAGE.focus.margin;
  out.range = STAGE.focus.range;
  out.strength = pose.blur;
  return out;
}

/** 지평선의 화면 세로 위치(0 = 맨 위). 이 값이 곧 하늘이 차지할 수 있는 화면 비율이다. */
export function skyline(pose: StagePose, car: StageCar): number {
  const pitch = Math.atan2(car.height / 2 - pose.height, pose.radius) + pose.tilt;
  return 0.5 + (0.5 * Math.tan(pitch)) / Math.tan((pose.fov * DEG) / 2);
}

const box: ScreenRect = { x0: 0, y0: 0, x1: 0, y1: 0 };

/**
 * 방위각·높이·화각이 정해졌을 때, 차 상자의 투영이 영역 (cx, cy) 가운데에 폭 w·높이 h 안을 꽉 채우도록 거리와 시선(pan·tilt)을 푼다.
 * 투영 크기는 거리에 거의 반비례하고 시선을 돌리면 거의 평행 이동하므로, 두 보정을 번갈아 몇 번이면 수렴한다.
 */
function fit(azimuth: number, height: number, tanV: number, aspect: number, cx: number, cy: number, w: number, h: number, car: StageCar, out: StagePose): void {
  const rise = height - car.height / 2;
  let radius = 12;
  let pan = 0;
  let tilt = 0;
  // 가까이서 넓은 화각으로 볼 때는 크기가 거리에 반비례보다 가파르게 변해 보정이 넘친다: 넘칠 때마다 보정 폭을 줄인다.
  let gain = 1;
  let grew = 0;
  for (let i = 0; i < 60; i++) {
    const b = projectBox(azimuth, radius, height, pan, tilt, tanV, aspect, car, box);
    const scale = Math.max((b.x1 - b.x0) / w, (b.y1 - b.y0) / h);
    // 화면 위치 → 시선에서 벗어난 각. 차를 오른쪽으로 보내려면 카메라를 왼쪽으로, 아래로 보내려면 위로 돌린다.
    const dPan = Math.atan((cx - 0.5) * 2 * tanV * aspect) - Math.atan(((b.x0 + b.x1) / 2 - 0.5) * 2 * tanV * aspect);
    const dTilt = Math.atan((cy - 0.5) * 2 * tanV) - Math.atan(((b.y0 + b.y1) / 2 - 0.5) * 2 * tanV);
    const dir = scale > 1 ? 1 : -1;
    if (grew !== 0 && dir !== grew) gain *= 0.6;
    grew = dir;
    const dist = Math.hypot(radius, rise) * scale ** gain;
    radius = Math.sqrt(Math.max(9, dist * dist - rise * rise));
    pan += dPan * gain;
    tilt += dTilt * gain;
    if (Math.abs(scale - 1) < 1e-7 && Math.abs(dPan) < 1e-8 && Math.abs(dTilt) < 1e-8) break;
  }
  out.azimuth = azimuth;
  out.radius = radius;
  out.height = height;
  out.pan = pan;
  out.tilt = tilt;
}

/**
 * 한 화면의 구도를 차·화면비에 맞춰 푼다. time = 그 화면에 머문 시간(초): 방위각이 ±sway도를 느리게 오가고,
 * 살짝 물러난 데서 시작해 천천히 다가갔다(달리 인) 물러나기를 되풀이한다. 차는 늘 구도 영역 안에 있다.
 * 열린 쪽 벽(room.reach)이나 최대 거리에 걸리면 더 물러나는 대신 화각을 넓혀 같은 구도를 만든다.
 */
export function solveShot(shot: StageShot, car: StageCar, aspect: number, room: StageRoom, time: number, out: StagePose): StagePose {
  const azimuth = room.side * (shot.azimuth + shot.sway * Math.sin((TAU * time) / shot.period)) * DEG;
  const fill = 1 - shot.dolly * (0.5 + 0.5 * Math.cos((TAU * time) / (shot.period * STAGE.dollyRatio)));
  const f = shot.frame;
  const cx = (f.x0 + f.x1) / 2;
  const cy = (f.y0 + f.y1) / 2;
  const w = (f.x1 - f.x0) * fill;
  const h = (f.y1 - f.y0) * fill;
  const height = Math.max(STAGE.minHeight, shot.height);
  const rise = height - car.height / 2;
  const limit = Math.max(STAGE.minRadius, Math.min(STAGE.maxRadius, room.reach / Math.max(1e-3, Math.abs(Math.sin(azimuth)))));
  const tanMin = Math.tan((shot.fov * DEG) / 2);
  const tanMax = Math.max(tanMin, Math.tan((STAGE.maxFov * DEG) / 2));
  let tanV = tanMin;
  let widened = false;
  for (let k = 0; k < 16; k++) {
    fit(azimuth, height, tanV, aspect, cx, cy, w, h, car, out);
    // 한계 안이면 그대로. 한 번 넓히기 시작했으면 한계 거리에 맞을 때까지 화각을 양쪽으로 다듬는다.
    if (out.radius <= limit * 1.001 && (!widened || out.radius >= limit * 0.99)) break;
    const next = clamp(tanV * (Math.hypot(out.radius, rise) / Math.hypot(limit * 0.997, rise)), tanMin, tanMax);
    // 더 넓힐 수 없으면(화각 상한) 한계를 넘더라도 그 자리에서 멈춘다.
    if (Math.abs(next - tanV) < 1e-9) break;
    widened = true;
    tanV = next;
  }
  out.fov = (2 * Math.atan(tanV)) / DEG;
  out.blur = shot.blur;
  out.spin = shot.turned ? Math.PI : 0;
  return out;
}

/** 전환 진행 곡선(0→1): 살며시 출발해 앞쪽에서 대부분 움직이고 길게 감속하며 멈춘다. */
export function stageEase(u: number): number {
  const v = 1 - smoothstep(0, 1, u);
  return 1 - v * v * v;
}

/** 첫 등장의 출발 자세: 구도(goal)에서 물러나고 앞쪽으로 비켜나고 조금 높다. 열린 쪽 벽·최대 거리는 넘지 않는다. */
function arrivalStart(goal: StagePose, room: StageRoom, out: StagePose): StagePose {
  const a = STAGE.arrive;
  copyPose(out, goal);
  const az = Math.abs(goal.azimuth);
  const toward = Math.max(0, az - a.azimuth * DEG);
  out.azimuth = Math.sign(goal.azimuth || room.side) * toward;
  const limit = Math.min(STAGE.maxRadius, room.reach / Math.max(1e-3, Math.abs(Math.sin(out.azimuth))));
  out.radius = Math.max(goal.radius, Math.min(goal.radius * a.radius, limit));
  out.height = goal.height + a.rise;
  return out;
}

/** 두 자세 사이: 방위각은 가까운 쪽으로 돌고(차를 중심으로 호), 나머지는 곧게 섞는다. */
function mixPose(a: StagePose, b: StagePose, e: number, out: StagePose): StagePose {
  out.azimuth = a.azimuth + angleDelta(a.azimuth, b.azimuth) * e;
  out.radius = lerp(a.radius, b.radius, e);
  out.height = lerp(a.height, b.height, e);
  out.pan = lerp(a.pan, b.pan, e);
  out.tilt = lerp(a.tilt, b.tilt, e);
  out.fov = lerp(a.fov, b.fov, e);
  out.blur = lerp(a.blur, b.blur, e);
  out.spin = lerp(a.spin, b.spin, e);
  return out;
}

/** 앞줄 기준의 카메라(roomShot.ts)를 내 차 기준 자세로. me = 내 차 원점의 자리, blur = 배경 흐림의 세기. */
function poseFromEye(eye: Eye, me: { ahead: number; left: number }, car: StageCar, blur: number, out: StagePose): StagePose {
  const ea = eye.ahead - me.ahead - car.centerAhead;
  const el = eye.left - me.left;
  out.azimuth = Math.atan2(el, ea);
  out.radius = Math.hypot(ea, el);
  out.height = eye.up;
  out.pan = angleDelta(Math.atan2(-el, -ea), eye.yaw);
  out.tilt = eye.pitch - Math.atan2(car.height / 2 - eye.up, out.radius);
  out.fov = eye.fov;
  out.blur = blur;
  out.spin = 0;
  return out;
}

/** 차 기준 자세 → 월드 카메라(위치·바라보는 점·화각). at = 차 원점의 노면 위치와 방향. */
export function stageToWorld(pose: StagePose, car: StageCar, at: CarPose, out: CamPose): CamPose {
  const fx = Math.sin(at.yaw);
  const fz = Math.cos(at.yaw);
  // 왼쪽 = (fz, −fx)
  const ea = Math.cos(pose.azimuth) * pose.radius;
  const el = Math.sin(pose.azimuth) * pose.radius;
  const psi = Math.atan2(-el, -ea) + pose.pan;
  const theta = Math.atan2(car.height / 2 - pose.height, pose.radius) + pose.tilt;
  const reach = Math.max(4, Math.hypot(pose.radius, pose.height - car.height / 2));
  const la = ea + Math.cos(theta) * Math.cos(psi) * reach + car.centerAhead;
  const ll = el + Math.cos(theta) * Math.sin(psi) * reach;
  const pa = ea + car.centerAhead;
  out.position.x = at.x + fx * pa + fz * el;
  out.position.y = at.y + pose.height;
  out.position.z = at.z + fz * pa - fx * el;
  out.look.x = at.x + fx * la + fz * ll;
  out.look.y = at.y + pose.height + Math.sin(theta) * reach;
  out.look.z = at.z + fz * la - fx * ll;
  out.fov = pose.fov;
  out.roll = 0;
  return out;
}

/**
 * 빠르게 바뀌는 값의 마지막 것만, 더 바뀌지 않고 delay초가 지나면 한 번 내보낸다.
 * 레이스 설정 화면에서 시간대·날씨를 죽 넘길 때 무거운 장면 적용(반사맵 굽기)을 값마다 하지 않으려는 것.
 */
export class Settled<T> {
  private readonly delay: number;
  private value: T | undefined;
  private wait = 0;

  constructor(delay: number) {
    this.delay = delay;
  }

  get pending(): boolean {
    return this.value !== undefined;
  }

  push(value: T): void {
    this.value = value;
    this.wait = this.delay;
  }

  cancel(): void {
    this.value = undefined;
  }

  /** dt초 진행. 이번에 내보낼 값이 있으면 돌려준다. */
  update(dt: number): T | undefined {
    if (this.value === undefined) return undefined;
    this.wait -= dt;
    if (this.wait > 0) return undefined;
    const v = this.value;
    this.value = undefined;
    return v;
  }
}

const DEFAULT_CAR: StageCar = { length: 4.6, width: 1.9, height: 1.3, centerAhead: 0 };

/**
 * 메뉴 배경 카메라 진행: 지금 화면의 구도를 매 프레임 풀고(숨쉬기 포함), 화면이 바뀌면 직전 자세에서 새 구도로 옮겨 간다.
 * 돌려주는 자세는 같은 객체를 고쳐 쓴다.
 */
export class MenuStage {
  private current: StageView;
  private readonly car: StageCar = { ...DEFAULT_CAR };
  private readonly carGoal: StageCar = { ...DEFAULT_CAR };
  private room: StageRoom = { side: 1, reach: STAGE.maxRadius };
  private readonly pose = newStagePose();
  private readonly from = newStagePose();
  private readonly goal = newStagePose();
  /** 지금 전환의 길이(초): 화면 전환은 move, 첫 등장은 arrive.duration. */
  private span: number = STAGE.move;
  /** 전환을 시작한 뒤 흐른 시간(초). span 이상이면 머무는 중. */
  private t: number = STAGE.move;
  /** 다음 프레임에 첫 등장을 시작한다(출발 자세는 화면비를 아는 update에서 푼다). */
  private arriving = false;
  /** 지금 화면에 들어온 뒤 흐른 시간(숨쉬기 시계). */
  private clock = 0;
  /** 한 번이라도 자세를 냈는지(전환을 시작할 직전 자세가 있는지). */
  private drawn = false;
  /** 움직임 줄이기: 전환·숨쉬기·차 치수 따라가기 없이 멈춘 구도. */
  private still = false;
  /** 창 크기(CSS px): 랭킹 구도가 판을 비켜 둔다(shotFor). */
  private viewW = 1920;
  private viewH = 1080;
  /** 지금 트랙(트랙마다 다른 구도 — TRACK_SHOTS). */
  private trackId: string | undefined;
  /** 배경을 흐릴 수 있나(품질 「낮음」이면 아니다). */
  private soft = true;
  /** 대기실: 출발 자리에 선 차들(앞줄 기준)과 그 가운데 내 차의 자리. */
  private party: readonly PartyCar[] = [];
  private readonly seat = { ahead: 0, left: 0 };
  private readonly eye = newEye();
  /** 초점이 대기실의 것인 정도(0 = 내 차까지 · 1 = 모두)와 그 거리(m). */
  private share = 0;
  private shareFrom = 0;
  private far = 0;

  constructor(screen: StageScreen = 'title') {
    this.current = screen;
  }

  get screen(): StageView {
    return this.current;
  }

  /** 화면 전환 중인지. */
  get moving(): boolean {
    return this.arriving || this.t < this.span;
  }

  /** 배경을 흐릴 수 있나: 못 흐리면 글만 읽는 화면은 뒤가 노면뿐인 공통 구도를 쓴다(trackShot). */
  setSoft(on: boolean): void {
    this.soft = on;
  }

  /**
   * 움직임 줄이기 설정을 따른다: 켜면 화면 전환은 곧바로(카메라가 미끄러지지 않는다), 머무는 동안의 숨쉬기와
   * 차를 바꿨을 때의 따라가기도 끈다. 전환 도중에 켜면 그 자리에서 끝 구도로 간다.
   */
  setReducedMotion(on: boolean): void {
    this.still = on;
    if (on) this.snap();
  }

  /** 화면이 바뀌었다: 지금 자세에서 새 구도로 옮겨 간다. snap이면(또는 아직 그린 적이 없거나 움직임 줄이기면) 곧바로 새 구도. */
  setScreen(screen: StageView, snap = false): void {
    if (snap || !this.drawn || this.still) {
      this.current = screen;
      this.snap();
      return;
    }
    if (screen === this.current) return;
    this.current = screen;
    this.clock = 0;
    // 첫 등장을 기다리는 중(arrive 뒤 첫 프레임 전)이면 새 구도로 그대로 다가온다 — 호 이동으로 바꾸지 않는다
    // (품질을 바꿔 다시 연 바로 출발이 로그인 문에 걸려 밝아지는 순간 메인이 뜰 때).
    if (this.arriving) return;
    this.depart(STAGE.move);
  }

  /** 지금 자세에서 span초 동안 새 구도로 옮겨 가기 시작한다. */
  private depart(span: number): void {
    copyPose(this.from, this.pose);
    this.shareFrom = this.share;
    this.span = span;
    this.t = 0;
  }

  /**
   * 대기실에 선 차들이 바뀌었다(앞줄 기준 자리). me = 내 차의 자리. 대기실이 보이면 지금 자세에서 새 구도로 천천히 옮겨 간다 —
   * 내 차까지 옮겨 앉았으면 자세의 기준이 바뀐 것이라 snap으로 부른다(장면을 어둡게 한 사이에).
   */
  setParty(cars: readonly PartyCar[], me: { ahead: number; left: number }, snap = false): void {
    const keys = Object.keys(cars[0] ?? {}) as (keyof PartyCar)[];
    const same = cars.length === this.party.length && cars.every((c, i) => keys.every((k) => c[k] === this.party[i]![k]));
    this.party = cars;
    this.seat.ahead = me.ahead;
    this.seat.left = me.left;
    if (this.current !== 'room' || (same && !snap)) return;
    if (snap || !this.drawn || this.still) this.snap();
    else this.depart(STAGE.regroup);
  }

  /**
   * 첫 등장: 지금 화면 구도보다 물러나고 앞쪽으로 비켜난 데서 천천히 다가온다(STAGE.arrive). 장면이 가려진 동안 부른다
   * (출발 자세로 곧바로 옮기므로). 움직임 줄이기에서는 아무것도 하지 않는다.
   */
  arrive(): void {
    if (this.still) return;
    this.arriving = true;
  }

  /** 차가 바뀌었다: 구도는 그대로 두고 새 치수로 부드럽게 다시 맞춘다(snap이면 곧바로). */
  setCar(car: StageCar, snap = false): void {
    Object.assign(this.carGoal, car);
    if (snap || !this.drawn || this.still) Object.assign(this.car, car);
  }

  /** 창 크기(CSS px)가 바뀌었다: 다음 프레임부터 그 크기의 구도로(화면비가 바뀔 때처럼 곧바로 — 전환 없이). */
  setViewport(width: number, height: number): void {
    this.viewW = width;
    this.viewH = height;
  }

  setRoom(room: StageRoom): void {
    this.room = room;
  }

  /** 트랙이 바뀌었다: 다음 프레임부터 그 트랙의 구도로(장면을 가린 사이에 부른다 — 전환 없이 곧바로). */
  setTrack(trackId: string): void {
    this.trackId = trackId;
  }

  /** 전환·차 치수 따라가기를 건너뛰고 지금 화면의 구도에서 다시 시작한다. */
  snap(): void {
    this.arriving = false;
    this.span = STAGE.move;
    this.t = this.span;
    this.clock = 0;
    this.far = 0;
    Object.assign(this.car, this.carGoal);
  }

  /** dt초 진행한 카메라 자세(차 상자 가운데 기준). aspect = 화면 가로/세로. */
  update(dt: number, aspect: number): StagePose {
    // 움직임 줄이기: 숨쉬기 시계를 세우지 않는다(화면에 들어온 순간의 구도 그대로).
    if (!this.still) this.clock += dt;
    const c = this.car;
    const g = this.carGoal;
    c.length = damp(c.length, g.length, STAGE.carEase, dt);
    c.width = damp(c.width, g.width, STAGE.carEase, dt);
    c.height = damp(c.height, g.height, STAGE.carEase, dt);
    c.centerAhead = damp(c.centerAhead, g.centerAhead, STAGE.carEase, dt);
    const together = this.current === 'room' && this.party.length > 0;
    if (together) {
      const { strength, rows } = STAGE.roomFocus;
      poseFromEye(solveParty(this.party, this.viewW, this.viewH, this.clock, this.eye), this.seat, c, rowsBehind(this.party) ? rows : strength, this.goal);
      const far = partyFar(this.eye, this.party);
      this.far = this.far === 0 ? far : damp(this.far, far, STAGE.roomFocus.follow, dt);
    } else solveShot(shotFor(this.current === 'room' ? 'main' : this.current, this.viewW, this.viewH, this.trackId, this.soft), c, aspect, this.room, this.clock, this.goal);
    const share = together ? 1 : 0;
    if (this.arriving) {
      this.arriving = false;
      arrivalStart(this.goal, this.room, this.from);
      this.span = STAGE.arrive.duration;
      this.t = 0;
    }
    if (this.t < this.span) {
      this.t = Math.min(this.span, this.t + dt);
      const e = stageEase(this.t / this.span);
      mixPose(this.from, this.goal, e, this.pose);
      this.share = lerp(this.shareFrom, share, e);
    } else {
      copyPose(this.pose, this.goal);
      this.share = share;
    }
    this.drawn = true;
    return this.pose;
  }

  /** 지금 자세의 초점(배경 흐림): 내 차까지, 대기실이면 모든 사람의 차까지 또렷하다. */
  focus(out: StageFocus = { start: 0, range: 0, strength: 0 }): StageFocus {
    stageFocus(this.pose, this.car, out);
    if (this.share > 0) {
      out.start = lerp(out.start, this.far, this.share);
      out.range = lerp(out.range, STAGE.roomFocus.range, this.share);
    }
    return out;
  }

  /** 구도 계산에 쓰는 지금 차 치수(바꾼 직후에는 새 차 쪽으로 따라가는 중). */
  get stageCar(): StageCar {
    return this.car;
  }
}
