import { clamp } from '../core/math';
import { readInvite } from '../online/room/invite';
import { QUALITY_LEVELS, type QualityLevel } from '../render/core/quality';

export type TimeOfDay = 'day' | 'sunset' | 'night';
export type Weather = 'clear' | 'rain' | 'fog' | 'snow';
/** 저사양 품질 안내: auto(메뉴에서 재고 느리면 묻는다) · off(perfcheck=0) · slow(perfcheck=slow, 재지 않고 느리다고 친다 — 시험용). */
export type PerfCheck = 'auto' | 'off' | 'slow';
/** 달리는 종류: race(레이스) · challenge(기록 도전 — 혼자 한 바퀴를 내 최고 기록의 반투명한 차와). */
export type RaceMode = 'race' | 'challenge';

/** 주소로 처음 열 수 있는 메뉴 화면. */
export type StartScreen = 'account';

/** 하나라도 있으면 메뉴를 건너뛰고 그 레이스를 여는 키(skipsMenu). autostart · autopilot은 플래그라 따로 본다. */
export const RACE_KEYS = ['car', 'paint', 'tod', 'weather', 'laps', 'ai', 'track', 'timescale', 'devmodel', 'mode'] as const;

const TIMES: readonly TimeOfDay[] = ['day', 'sunset', 'night'];
const START_SCREENS: readonly StartScreen[] = ['account'];
const WEATHERS: readonly Weather[] = ['clear', 'rain', 'fog', 'snow'];

/** URL로 특정 장면을 바로 여는 개발·테스트용 옵션. */
export interface LaunchParams {
  track?: string;
  car?: string;
  /** 플레이어 차 도장색(0xRRGGBB). 없으면 모델 원래 색. */
  paint?: number;
  timeOfDay?: TimeOfDay;
  weather?: Weather;
  seed?: number;
  laps?: number;
  opponents?: number;
  debug: boolean;
  autostart: boolean;
  /**
   * 메뉴로 시작할 때 처음 열 화면(screen). 지금은 계정 화면(account — 랜딩의 로그인 단추)뿐: 메인 위에 연다(App.firstScreen).
   * 레이스 옵션이 아니라 메뉴를 건너뛰지 않는다.
   */
  screen?: StartScreen;
  /** 초대 링크로 온 방의 코드(room, 숫자 여섯 자리). 레이스 옵션이 아니라 메뉴를 건너뛰지 않는다. */
  room?: string;
  /** 플레이어 차를 AI가 운전(시험·데모). */
  autopilot: boolean;
  /** 시뮬레이션 배속(시험용, 1~8). */
  timeScale: number;
  /** 모든 차를 개발 확인용 실사 모델로(배포 안 함). */
  devModel: boolean;
  /** 출발 전 시네마틱·결승 연출 강제 켜기(cine=1)·끄기(cine=0). 없으면 자동 주행·배속 시험에서만 끈다. */
  cinematic?: boolean;
  /** 그래픽 품질(없으면 저장된 설정). */
  quality?: QualityLevel;
  /** 해상도 자동 조절(drs=0이면 끄고 맨 위 단계로 고정: 측정·화질 비교용). */
  autoResolution: boolean;
  /** 저사양 품질 안내(perfcheck). */
  perfCheck: PerfCheck;
  /** 달리는 종류(mode, 기본 race · 모르는 값도 race). challenge면 메뉴 없이 기록 도전을 바로 시작한다. */
  mode: RaceMode;
  /**
   * 자동 주행 기록 도전 판도 조작 기록을 남긴다(keepinputs, 시험용). 개발·시험 빌드에서만 쓰고 배포 빌드는 무시한다
   * (`keepsChallengeInputs`) — 시험이 그 기록을 다시 달려 Game 루프가 차를 직접 건드리지 않는지 본다.
   */
  keepInputs: boolean;
  /** 랜딩의 「게임 시작」으로 왔다(fullscreen=1): 그때 전체 화면을 켜지 못했으면 타이틀에서 처음 시작할 때 켠다(브라우저는 사용자 입력 안에서만 켜 준다). */
  fullscreen: boolean;
  /** 화면 위 UI(HUD·조작 안내·자막·메뉴)를 보일지(hud=0이면 모두 숨긴다 — 소개용 게임 화면 캡처). */
  hud: boolean;
}

function pickOne<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

function intParam(value: string | null, min: number, max: number): number | undefined {
  if (value === null || value.trim() === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? clamp(Math.round(n), min, max) : undefined;
}

/** 여섯 자리 16진수 색(#rrggbb, #은 없어도 된다) → 0xRRGGBB. */
function colorParam(value: string | null): number | undefined {
  const hex = value?.match(/^#?([0-9a-f]{6})$/i)?.[1];
  return hex === undefined ? undefined : parseInt(hex, 16);
}

function perfCheckParam(value: string | null): PerfCheck {
  if (value === 'slow') return 'slow';
  return value === '0' || value === 'off' || value === 'false' ? 'off' : 'auto';
}

function flag(q: URLSearchParams, key: string): boolean {
  if (!q.has(key)) return false;
  const v = q.get(key);
  return v !== '0' && v !== 'false';
}

export function parseLaunchParams(search: string): LaunchParams {
  const q = new URLSearchParams(search);
  return {
    track: q.get('track') ?? undefined,
    car: q.get('car') ?? undefined,
    paint: colorParam(q.get('paint')),
    timeOfDay: pickOne(q.get('tod'), TIMES),
    weather: pickOne(q.get('weather'), WEATHERS),
    seed: intParam(q.get('seed'), 0, 2 ** 31 - 1),
    laps: intParam(q.get('laps'), 1, 10),
    opponents: intParam(q.get('ai'), 0, 7),
    debug: flag(q, 'debug'),
    autostart: flag(q, 'autostart'),
    screen: pickOne(q.get('screen'), START_SCREENS),
    room: readInvite(q.get('room') ?? ''),
    autopilot: flag(q, 'autopilot'),
    timeScale: intParam(q.get('timescale'), 1, 8) ?? 1,
    devModel: flag(q, 'devmodel'),
    cinematic: q.has('cine') ? flag(q, 'cine') : undefined,
    quality: pickOne(q.get('quality'), QUALITY_LEVELS),
    autoResolution: !q.has('drs') || flag(q, 'drs'),
    perfCheck: perfCheckParam(q.get('perfcheck')),
    mode: q.get('mode') === 'challenge' ? 'challenge' : 'race',
    keepInputs: flag(q, 'keepinputs'),
    fullscreen: flag(q, 'fullscreen'),
    hud: !q.has('hud') || flag(q, 'hud'),
  };
}
