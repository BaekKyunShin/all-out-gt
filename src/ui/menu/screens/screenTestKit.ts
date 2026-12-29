import { userEvent } from 'vitest/browser';
import type { TimeOfDay, Weather } from '../../../data/conditions';
import { AccountState } from '../../../online/account';
import type { RaceResult } from '../../../online/types';
import type { QualityLevel } from '../../../render/core/quality';
import { accountKey } from '../../../save/accountKeys';
import { DeferredWriter } from '../../../save/deferredWriter';
import type { GhostStore } from '../../../save/ghostStore';
import { testGhosts } from '../../../save/ghostTestKit';
import { RaceStore } from '../../../save/raceStore';
import { MemStorage } from '../../../save/storageTestKit';
import { SaveStore, type StorageLike } from '../../../save/store';
import '../../hud/hud.css';
import type { FocusMark } from '../../kit/focus';
import type { Prompt } from '../../kit/promptBar';
import { Menu, type MenuHandlers, type MenuOnline, type MenuScreen } from '../Menu';
import type { QualityAdvice, RaceInfo, RaceKind, RecordsLoad, RivalChoice, RivalView } from '../types';

/**
 * 화면 모듈 브라우저 시험용 도우미(시험 파일만 가져다 쓴다): 메뉴를 화면에 띄우고, 게임 쪽 동작이 몇 번 불렸는지 센다.
 */

export interface Calls {
  stage: MenuScreen[];
  start: number;
  /** 기록 도전 출발을 부른 횟수. */
  startChallenge: number;
  restart: number;
  backToMenu: number;
  resume: number;
  /** 품질 안내에서 '낮추고 출발'로 고른 단계들과, 그때 출발하려던 종류. */
  applyQuality: QualityLevel[];
  applyKind: (RaceKind | 'room')[];
  /** 전체 화면 켜고 끄기를 부른 횟수. */
  fullscreen: number;
  /** 페이지를 다시 열어 달라고 한 횟수. */
  reload: number;
  /** 설정에서 메인으로 나왔다고 알린 차례와 그때 메인의 포커스 자리. */
  leftSettings: (FocusMark | null)[];
  /** 타이틀에서 시작했다고 알린 횟수. */
  titleStart: number;
  /** 게임에서 나가 달라고 한 횟수. */
  leave: number;
  /** 배경 장면에 미리 보인 시간대·날씨(previewConditions) 차례. */
  conditions: { timeOfDay: TimeOfDay; weather: Weather }[];
  /** 배경 장면으로 바꿔 달라고 한 트랙(previewTrack) 차례. */
  tracks: string[];
  /** 배경에 띄워 달라고 한 차(preview) 차례. */
  cars: string[];
}

export interface Mounted {
  menu: Menu;
  save: SaveStore;
  calls: Calls;
  /** 게임이 알려 주는 진행 중인 레이스 요약(일시정지 화면). 화면을 띄우기 전에 넣는다. 없으면 undefined. */
  raceInfo: RaceInfo | undefined;
  /** 게임이 출발 전에 권하는 품질(품질 안내 화면). 출발을 누르기 전에 넣는다. 없으면 undefined(바로 출발). */
  advice: QualityAdvice | undefined;
  /** 브라우저가 전체 화면을 지원하는가(조작 안내 줄의 F). 화면을 띄우기 전에 넣는다. 기본 false. */
  fullscreen: boolean;
  /** 지금 전체 화면인가(기본 거짓). 띄운 뒤에 바꾸려면 setFullscreen. */
  isFullscreen: boolean;
  /** 전체 화면을 켜거나 끄고 메뉴에 알린다(App: FullscreenControl의 change). */
  setFullscreen(on: boolean): void;
  /** 결과 화면이 결과 판에 놓아 달라고 한 단추들(resultActions — 마지막 것). */
  resultActions: readonly Prompt[];
  /** 게임이 알려 주는 지금 판의 종류(결과 화면의 키). 기본 레이스. */
  kind: RaceKind;
  /** 지금 계정의 기록 도전 사본(메모리 저장소 — 저장할 수 있는 상태로 시작한다). 화면을 띄우기 전에 채우거나 갈아 끼운다. */
  ghosts: GhostStore;
  /** 지금 계정의 레이스 사본(ghosts와 같다). */
  race: RaceStore;
  /** 로그인 전(계정 사본이 없다 — 손님은 기록을 남기지 않는다). 기본 거짓(로그인한 계정). */
  guest: boolean;
  /** 자동 주행 실행(주소 autopilot). 기본 거짓. */
  autopilot: boolean;
  /** 기록 화면의 「내 기록」 받기 상태(사본이 없을 때만). 기본 없음(사본 그대로). 띄운 뒤에 바꾸려면 setLoad. */
  load: RecordsLoad | undefined;
  /** 받기 상태를 바꾸고 듣는 쪽(onRecordsLoad)에 알린다(App: 동기화 상태가 바뀔 때 — 같은 상태로 다시 알릴 수도 있다). */
  setLoad(load: RecordsLoad | undefined): void;
  /** onRecordsLoad로 듣는 쪽. */
  readonly loadListeners: ReadonlySet<() => void>;
  /** 온라인 기록판(계정 화면). 기본 없음 — 계정 화면으로 가는 길이 없는 옛 경로. 계정 화면 시험이 가짜를 넣는다. */
  online: MenuOnline | undefined;
  host: HTMLDivElement;
  root(): HTMLElement;
  screen(): string | undefined;
  focused(): HTMLElement | null;
  /** 조작 안내 줄의 글자(키캡 + 설명). */
  prompts(): string;
  $<T extends Element = HTMLElement>(selector: string): T | null;
  $$<T extends Element = HTMLElement>(selector: string): T[];
  texts(selector: string): string[];
  /** 메뉴를 숨기고 화면에서 뗀다(메뉴는 창의 키 입력을 계속 듣는다). */
  dispose(): void;
}

/** 로그인한 계정 상태(메모리 저장소, 계정 1) — 기록 도전·기록·랭킹은 로그인해야 열린다(메뉴의 로그인 문). */
export function memberAccount(): AccountState {
  const account = new AccountState(new MemStorage());
  account.set({ id: 1, nickname: '달리는거북이' });
  return account;
}

/** 시험용 레이스 사본(계정 1의 키). 저장소가 null이면 저장할 수 없는 브라우저. 쓰개는 바로 쓴다. */
export function testRace(storage: StorageLike | null): RaceStore {
  return new RaceStore(storage, accountKey(1, 'race'), new DeferredWriter(() => false));
}

let raceNo = 0;
/** 시험용 레이스 한 판(이 PC에서 낸 판): 그 트랙에서 완주 랩 lapMs · 차와 조건. 기본은 우승 아님 · 9.9 km. */
export function raceAt(trackId: string, lapMs: number, cond: Pick<RaceResult, 'carId' | 'timeOfDay' | 'weather'>, over: Partial<RaceResult> = {}): RaceResult {
  raceNo++;
  return { id: `00000000-0000-4000-8000-${String(raceNo).padStart(12, '0')}`, trackId, bestLapMs: lapMs, won: false, distanceKm: 9.9, ...cond, ...over };
}

/** 메뉴를 만들어 화면에 붙인다. 저장소는 메모리에만 둔다. */
export function mount(): Mounted {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0';
  document.body.append(host);
  const calls: Calls = { stage: [], start: 0, startChallenge: 0, restart: 0, backToMenu: 0, resume: 0, applyQuality: [], applyKind: [], fullscreen: 0, reload: 0, leftSettings: [], titleStart: 0, leave: 0, conditions: [], tracks: [], cars: [] };
  const loadListeners = new Set<() => void>();
  let fullscreenChanged = (): void => {};
  const handlers: MenuHandlers = {
    preview: (carId) => calls.cars.push(carId),
    start: () => calls.start++,
    startChallenge: () => calls.startChallenge++,
    restart: () => calls.restart++,
    backToMenu: () => calls.backToMenu++,
    resume: () => calls.resume++,
    canPause: () => false,
    pause: () => {},
    stage: (s) => calls.stage.push(s),
    previewConditions: (timeOfDay, weather) => calls.conditions.push({ timeOfDay, weather }),
    previewTrack: (id) => calls.tracks.push(id),
    raceInfo: () => mounted.raceInfo,
    raceKind: () => mounted.kind,
    resultActions: (actions) => void (mounted.resultActions = actions),
    records: () => (mounted.guest ? undefined : { ghosts: mounted.ghosts, race: mounted.race }),
    recordsLoad: () => mounted.load,
    onRecordsLoad: (fn) => {
      loadListeners.add(fn);
      return () => void loadListeners.delete(fn);
    },
    qualityAdvice: () => mounted.advice,
    applyQuality: (level, kind) => {
      calls.applyQuality.push(level);
      calls.applyKind.push(kind);
    },
    canFullscreen: () => mounted.fullscreen,
    toggleFullscreen: () => calls.fullscreen++,
    isFullscreen: () => mounted.isFullscreen,
    onFullscreen: (fn) => void (fullscreenChanged = fn),
    reload: () => calls.reload++,
    leftSettings: (mark) => void calls.leftSettings.push(mark),
    titleStart: () => calls.titleStart++,
    leave: () => calls.leave++,
    get online() {
      return mounted.online;
    },
    get autopilot() {
      return mounted.autopilot;
    },
  };
  const save = new SaveStore(null);
  const menu = new Menu(host, save, handlers);
  const root = (): HTMLElement => host.querySelector<HTMLElement>('.mn')!;
  const $$ = <T extends Element = HTMLElement>(selector: string): T[] => [...root().querySelectorAll<T>(selector)];
  const mounted: Mounted = {
    menu,
    save,
    calls,
    raceInfo: undefined,
    advice: undefined,
    fullscreen: false,
    isFullscreen: false,
    setFullscreen(on) {
      mounted.isFullscreen = on;
      fullscreenChanged();
    },
    resultActions: [],
    kind: 'race',
    ghosts: testGhosts(new MemStorage()),
    race: testRace(new MemStorage()),
    guest: false,
    autopilot: false,
    load: undefined,
    setLoad(load) {
      mounted.load = load;
      for (const fn of loadListeners) fn();
    },
    loadListeners,
    online: undefined,
    host,
    root,
    screen: () => root().dataset.screen,
    focused: () => root().querySelector<HTMLElement>('.is-focus'),
    prompts: () => root().querySelector('.mn-bar')?.textContent ?? '',
    $: <T extends Element = HTMLElement>(selector: string) => root().querySelector<T>(selector),
    $$,
    texts: (selector) => $$(selector).map((el) => el.textContent ?? ''),
    dispose() {
      menu.hide();
      host.remove();
    },
  };
  return mounted;
}

/** 게임의 상대(Game.rival)를 흉내 낸 가짜: 고르면 받는 중, 그 뒤 상태는 set으로 손수 바꾼다. 바뀔 때마다(choose · set) 듣는 쪽에 알린다. */
export interface TestRival {
  readonly rival: MenuOnline['rival'];
  /** choose를 부른 차례(undefined = 지움). */
  readonly chosen: readonly (RivalChoice | undefined)[];
  /** 지금 듣는 쪽 수(화면이 구독을 끊었는지). */
  readonly listening: number;
  set(view: RivalView | undefined): void;
}

/** view = 처음부터 골라져 있는 상대(없으면 없음). */
export function testRival(view?: RivalView): TestRival {
  const listeners = new Set<() => void>();
  const chosen: (RivalChoice | undefined)[] = [];
  const notify = (): void => {
    for (const fn of [...listeners]) fn();
  };
  return {
    rival: {
      choose(c) {
        chosen.push(c);
        view = c && { choice: c, state: 'loading' };
        notify();
      },
      view: () => view,
      subscribe(fn) {
        listeners.add(fn);
        return () => void listeners.delete(fn);
      },
    },
    chosen,
    get listening() {
      return listeners.size;
    },
    set(v) {
      view = v;
      notify();
    },
  };
}

export const press = (keys: string): Promise<void> => userEvent.keyboard(keys);

/** 꾹 누른 키의 반복 입력(실제 키보드로는 만들기 어려워 직접 보낸다). */
export const repeatKey = (code: string): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code, repeat: true, bubbles: true, cancelable: true }));
