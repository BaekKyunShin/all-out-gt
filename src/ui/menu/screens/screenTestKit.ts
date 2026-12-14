import { userEvent } from 'vitest/browser';
import type { QualityLevel } from '../../../render/core/quality';
import type { GhostStore } from '../../../save/ghostStore';
import { testGhosts } from '../../../save/ghostTestKit';
import { SaveStore, type StorageLike } from '../../../save/store';
import '../../hud/hud.css';
import { Menu, type MenuHandlers, type MenuOnline, type MenuScreen } from '../Menu';
import type { QualityAdvice, RaceInfo, RaceKind } from '../types';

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
  applyKind: RaceKind[];
  /** 전체 화면 켜고 끄기를 부른 횟수. */
  fullscreen: number;
  /** 타이틀에서 시작했다고 알린 횟수. */
  titleStart: number;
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
  /** 게임이 알려 주는 지금 판의 종류(결과 화면의 키). 기본 레이스. */
  kind: RaceKind;
  /** 기록 도전 기록(메모리 저장소 — 저장할 수 있는 상태로 시작한다). 화면을 띄우기 전에 채우거나 갈아 끼운다. */
  ghosts: GhostStore;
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

/** 메모리 저장소(localStorage 대신): 쓸 수 있는 저장소라 GhostStore가 persistent로 시작한다. */
export function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

/** 메뉴를 만들어 화면에 붙인다. 저장소는 메모리에만 둔다. */
export function mount(): Mounted {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0';
  document.body.append(host);
  const calls: Calls = { stage: [], start: 0, startChallenge: 0, restart: 0, backToMenu: 0, resume: 0, applyQuality: [], applyKind: [], fullscreen: 0, titleStart: 0 };
  const handlers: MenuHandlers = {
    preview: () => {},
    start: () => calls.start++,
    startChallenge: () => calls.startChallenge++,
    restart: () => calls.restart++,
    backToMenu: () => calls.backToMenu++,
    resume: () => calls.resume++,
    canPause: () => false,
    pause: () => {},
    stage: (s) => calls.stage.push(s),
    previewConditions: () => {},
    previewTrack: () => {},
    raceInfo: () => mounted.raceInfo,
    raceKind: () => mounted.kind,
    get ghosts() {
      return mounted.ghosts;
    },
    qualityAdvice: () => mounted.advice,
    applyQuality: (level, kind) => {
      calls.applyQuality.push(level);
      calls.applyKind.push(kind);
    },
    canFullscreen: () => mounted.fullscreen,
    toggleFullscreen: () => calls.fullscreen++,
    titleStart: () => calls.titleStart++,
    get online() {
      return mounted.online;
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
    kind: 'race',
    ghosts: testGhosts(memoryStorage()),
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

export const press = (keys: string): Promise<void> => userEvent.keyboard(keys);

/** 꾹 누른 키의 반복 입력(실제 키보드로는 만들기 어려워 직접 보낸다). */
export const repeatKey = (code: string): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code, repeat: true, bubbles: true, cancelable: true }));
