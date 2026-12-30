import type { TrackLayout } from '../../sim/track/track';
import type { TrackLook, Weather } from '../conditions';

export type TrackTheme = 'proving' | 'city' | 'coastal' | 'alpine' | 'neon' | 'oval' | 'gp' | 'canyon' | 'sakura';

/** 장식 고가도로: 시작·끝 점(x, z)과 상판 높이·폭(m). */
export interface Overpass {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  deckY: number;
  width: number;
}

/** 도시형 배경(건물·가로등·관중석·바다). zoning: 건물 구역 판정 방식. */
export interface CitySceneryDef {
  kind: 'city';
  zoning: 'city' | 'coast';
  overpass?: Overpass;
  /** 해안 도로: 바다 쪽 방호벽을 낮추고(광고판 없음) 그 위에 유리 난간, 산책로 나무는 성기게(바다가 보이게). */
  seaside?: boolean;
  /**
   * 해안선 규칙. 없으면(도심) 각 x열에서 가장 남쪽 트랙 점의 "가장 먼 벽 + 16m" 더 남쪽부터 바다.
   * 있으면 트랙 점마다 실제로 남쪽에 놓인 벽(진행 방향 고려)에서 margin(m) 더 남쪽부터: 해안 도로 바로 옆까지 바다가 온다.
   */
  shore?: { margin: number };
}

/** 알프스 배경: 실제 지형으로 미리 구운 땅·산(public/assets/alps, scripts/assets/alps.mjs). */
export interface AlpineSceneryDef {
  kind: 'alpine';
}

/** 붉은 협곡 배경: 레이저로 잰 지형으로 미리 구운 땅·절벽(public/assets/canyon, scripts/assets/canyon.mjs). */
export interface CanyonSceneryDef {
  kind: 'canyon';
}

/** swiss 스위스 곡선 화살표 · us 미국 갈매기표 · panel 방호벽 위 빨강·흰색 철판 · led 방호벽 위 전광판 띠. */
export type CornerSigns = 'swiss' | 'us' | 'panel' | 'led';

export type SceneryDef = CitySceneryDef | AlpineSceneryDef | CanyonSceneryDef;

/**
 * 출발 전 시네마틱 맨 앞 항공 컷(월드 좌표 m): 카메라가 from → to로 천천히 움직이며 lookFrom → lookTo를 본다.
 * fov = 시작·끝 세로 화각(도). 길이는 cinematic.AERIAL.duration.
 */
export interface IntroAerial {
  from: [number, number, number];
  to: [number, number, number];
  lookFrom: [number, number, number];
  lookTo: [number, number, number];
  fov: [number, number];
  /** 멀리서 아무것도 보이지 않는 날씨: 이 컷을 빼고 드론 샷부터. */
  blind?: readonly Weather[];
  /** 낮게 날아 가까운 덤불까지 보이는 컷: 카메라 밑 이만큼(m)이 땅이다 → 그림자를 보는 곳(수백 m 앞)이 아니라 카메라 둘레에 맞춘다. */
  low?: number;
}

export interface TrackDef {
  id: string;
  name: { ko: string; en: string };
  theme: TrackTheme;
  layout: TrackLayout;
  /** 기본 랩 수. */
  laps: number;
  /** 출발선 위치(진행거리 m). */
  startS: number;
  /** 배경 생성기와 그 설정. 없으면 들판 배경. */
  scenery?: SceneryDef;
  /** 상대 차가 언덕 꼭대기에서 미리 줄인다: 꼭대기에서 바로 꺾는 자리가 있는 트랙만(켜면 그 트랙 상대 차의 주행이 바뀐다 → ROOM_RULES). */
  crests?: boolean;
  /** 급한 코너 바깥쪽에 세우는 방향 표지판의 생김새. 그림일 뿐 달리는 데는 닿지 않는다. */
  cornerSigns?: CornerSigns;
  /** 이 트랙만의 빛(해 방위·공기층). 없으면 시간대·날씨 값 그대로. */
  look?: TrackLook;
  /** 바퀴가 일으키는 흙먼지: 색(선형) · 피어오르는 크기(배) · 길 가장자리에 앉은 모래의 폭(m). 없으면 갈색 흙먼지. 그림일 뿐 달리는 데는 닿지 않는다. */
  dust?: { color: readonly [number, number, number]; plume: number; verge: number };
  /** 출발 전 시네마틱 맨 앞에 넣는 항공 컷(없으면 드론 샷부터). */
  introAerial?: IntroAerial;
}

/** 실제 지형으로 구운 배경인가(멀리까지 트여 있고 자료가 늦게 온다). */
export function onRealLand(def: TrackDef): boolean {
  return def.scenery?.kind === 'alpine' || def.scenery?.kind === 'canyon';
}

/** 도시형 배경 설정(다른 배경이면 undefined). */
export function citySceneryOf(def: TrackDef): CitySceneryDef | undefined {
  return def.scenery?.kind === 'city' ? def.scenery : undefined;
}
