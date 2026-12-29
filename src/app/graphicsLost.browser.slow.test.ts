import type { WebGLRenderer } from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import '../ui/styles/global.css';
import { mountBoot } from '../ui/bootTestKit';
import { App } from './App';
import type { Game } from './Game';
import { parseLaunchParams } from './launchParams';

/**
 * 그래픽 장치가 멈추면(드라이버 재시작 — 윈도우) 하얀 화면에 계기판만 남고 시계는 계속 갔다. 레이스를 멈추고 로딩 화면의 틀로 새로 고침을 알린다.
 * 진짜 App에서 WebGL 문맥을 실제로 잃게 한다. 게임 전체를 짓는 무거운 시험이라 browser-slow에서 돈다.
 */

interface Inside {
  renderer: WebGLRenderer;
  frame(time: number): void;
  show: { phase: string };
  roomRun?: unknown;
}

let boot: ReturnType<typeof mountBoot>;
let app: App;
const inside = (g: Game = app.game): Inside => g as unknown as Inside;
const status = (): string => boot.boot.querySelector('.boot-status')!.textContent!;
const told = (): boolean => boot.boot.classList.contains('is-failed');

/** menu = 메뉴로 시작한다(시험용 차 모델은 레이스 옵션이라, 주소에 있으면 메뉴를 건너뛴다). */
function open(search: string, menu = false): void {
  app = new App(boot.app.querySelector('canvas')!, boot.app.querySelector<HTMLElement>('#ui-root')!, parseLaunchParams(search), menu ? '' : search);
}
/** 문맥을 잃게 하고 그 소식이 다 닿기를 기다린다. 되살리는 함수를 돌려준다. */
async function lose(): Promise<() => Promise<void>> {
  const canvas = inside().renderer.domElement, ext = inside().renderer.getContext().getExtension('WEBGL_lose_context')!;
  const heard = (type: string): Promise<void> => new Promise((done) => canvas.addEventListener(type, () => setTimeout(done, 0), { once: true }));
  const lost = heard('webglcontextlost');
  ext.loseContext();
  await lost;
  return async () => {
    const back = heard('webglcontextrestored');
    ext.restoreContext();
    await back;
  };
}
const asksToStay = (): boolean => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};

beforeAll(async () => {
  await page.viewport(320, 180);
});
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  boot = mountBoot();
});
afterEach(() => {
  const { renderer } = inside();
  window.dispatchEvent(new Event('pagehide'));
  renderer.setAnimationLoop(null);
  renderer.dispose();
  renderer.forceContextLoss();
  boot.cleanup();
  vi.restoreAllMocks();
});

describe('그래픽 장치가 멈췄을 때', () => {
  it('달리는 중: 레이스를 멈추고 계기판을 걷고 새로 고칠 키를 알린다. 되살아나도 그대로다 — 하늘처럼 원본을 버린 그림은 까맣게 남는다', { timeout: 120_000 }, async () => {
    open('?ai=0&laps=1&quality=low&devmodel=1&perfcheck=0&cine=0&tod=day&weather=clear');
    const time = { now: performance.now() };
    vi.spyOn(performance, 'now').mockImplementation(() => time.now);
    while (inside().show.phase !== 'race') inside().frame((time.now += 100));
    vi.mocked(performance.now).mockRestore();
    expect([app.game.racing, asksToStay()]).toEqual([true, true]);
    app.game.start();
    await app.game.firstFrame;

    const loop = vi.spyOn(inside(), 'frame');
    const restore = await lose();
    expect(told()).toBe(true);
    expect(status()).toMatch(/^그래픽 장치가 멈췄습니다\n(?:F5를|⌘R을) 눌러 새로 고침해 주세요$/);
    expect(getComputedStyle(boot.app.querySelector('#ui-root')!).visibility).toBe('hidden');
    // 이어 달릴 수 없는 판이라, 새로 고칠 때 「나가시겠습니까?」를 묻지 않는다
    expect([app.game.racing, asksToStay()]).toEqual([false, false]);

    await restore();
    loop.mockClear();
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }));
    await new Promise((done) => setTimeout(done, 300));
    expect(loop).not.toHaveBeenCalled();
    expect([told(), app.menu.visible]).toEqual([true, false]);
  });

  it('메뉴에서도 같다: 메뉴가 뒤에서 키를 듣지 않는다. 첫 화면을 짓는 동안 멈춰도 뒤늦게 그리기 시작하지 않는다', { timeout: 120_000 }, async () => {
    open('?quality=low&devmodel=1&perfcheck=0', true);
    expect(app.menu.visible).toBe(true);
    const drawn = vi.spyOn(inside(), 'frame');
    app.game.start();
    await lose();
    expect([told(), app.menu.visible]).toEqual([true, false]);
    await new Promise((done) => setTimeout(done, 2500));
    expect(drawn).not.toHaveBeenCalled();
  });

  it('결승선을 지나고 결과표가 뜨기 전이면 그 판은 남긴다', { timeout: 120_000 }, async () => {
    open('?ai=0&laps=1&quality=low&devmodel=1&perfcheck=0&cine=1&tod=day&weather=clear');
    const saved = vi.spyOn(app.sync, 'raceFinished').mockResolvedValue(undefined);
    inside().show.phase = 'finish';
    await lose();
    expect(saved).toHaveBeenCalledTimes(1);
    expect([told(), app.menu.visible]).toEqual([true, false]);
  });

  it('게임을 떠나며 그래픽 메모리를 스스로 내놓을 때는 알리지 않는다', { timeout: 120_000 }, async () => {
    open('?quality=low&devmodel=1&perfcheck=0', true);
    const gone = new Promise((done) => inside().renderer.domElement.addEventListener('webglcontextlost', () => setTimeout(done, 0), { once: true }));
    window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    await gone;
    expect(told()).toBe(false);
  });
});
