import type { Vector3 } from 'three';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { CLOSE } from '../../online/room/protocol';
import type { RoomClient } from '../../online/room/client';
import type { KeyboardInput } from '../../input/keyboard';
import type { App } from '../App';
import { closeGame, FRAME, FRIEND, inside, ME, meet, openGame, pass, type RoomServer } from './roomAppTestKit';

/**
 * 멈출 수 없는 친구 방의 판을 떠나는 길: 포기 · 방이 끝남 · 다시 잇지 못함 · 판이 끝남. 어느 길로든 방 화면으로 가고, 방은 내가 그만둔 것을 안다.
 * 로그인한 진짜 App을 진짜 방 규칙에 잇는다(roomAppTestKit).
 */

let app: App, server: RoomServer, friend: RoomClient;

beforeAll(async () => {
  await page.viewport(320, 180);
  app = await openGame([]);
}, 120_000);
beforeEach(() => {
  vi.spyOn(inside(app).pipeline, 'render').mockImplementation(() => {});
});
afterEach(() => {
  friend.leave();
  app.room.leave();
  app.menu.show('main');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
afterAll(() => {
  closeGame(app);
  vi.restoreAllMocks();
  localStorage.clear();
}, 120_000);

const screen = (): string | undefined => (app.menu.visible ? document.querySelector<HTMLElement>('.mn')!.dataset.screen : undefined);
const room = () => app.room.view()!.room!;
const mine = () => room().race?.runners.find((r) => r.id === ME.id);

/** 화면을 그리며 ms를 보낸다. */
async function play(ms: number, each: () => void = () => undefined): Promise<void> {
  for (let t = 0; t < ms; t += FRAME) {
    await pass(FRAME);
    inside(app).frame(performance.now());
    each();
  }
}
/** 친구와 출발해 1초를 달렸다. */
async function race(): Promise<void> {
  ({ server, friend } = await meet(app));
  app.room.send({ t: 'start', without: [] });
  await play(1000);
  const { goAt } = room().race!;
  await play(goAt - app.room.client!.time.now() + 1000);
  expect(app.game.underway).toBe(true);
}
/** 시각도 시험의 시계를 따른다. 진짜 키처럼 문서 안에서 올라온다(창에 바로 쏘면 창의 캡처 단계가 먼저 돌지 않는다). */
function esc(): void {
  for (const type of ['keydown', 'keyup']) {
    const e = new KeyboardEvent(type, { code: 'Escape', bubbles: true, cancelable: true });
    Object.defineProperty(e, 'timeStamp', { value: performance.now() });
    document.body.dispatchEvent(e);
  }
}
const asksToLeave = (): boolean => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

describe('달리는 동안', { timeout: 120_000 }, () => {
  it('Esc 두 번이면 포기하고 대기실에서 기다린다. 친구는 계속 달리고, 내 줄은 달리는 사람이 아니다', async () => {
    await race();
    esc();
    await play(1000);
    expect([app.menu.visible, app.game.racing]).toEqual([false, true]);
    esc();
    await play(500);
    expect([screen(), app.game.inMenu]).toEqual(['room', true]);
    expect([mine()!.out, room().phase]).toEqual([true, 'race']);
    expect(asksToLeave()).toBe(false);
    await play(2000);
    expect(screen()).toBe('room');
    friend.send({ t: 'stop', distance: 100 });
    await play(12_000);
    expect([room().phase, screen()]).toEqual(['lobby', 'room']);
  });

  it('Esc를 연달아 눌러도 레이스를 포기하지 않고, 포기하고 온 대기실에서도 방에서 나가지 않는다', async () => {
    await race();
    const mash = async (seconds: number): Promise<void> => {
      for (let t = 0; t < seconds * 1000; t += 300) {
        esc();
        await play(300);
      }
    };
    await mash(5);
    expect([app.menu.visible, app.game.racing, mine()!.out]).toEqual([false, true, false]);
    await play(3000);
    esc();
    await play(600);
    esc();
    await play(400); // 어두워지는 0.2초
    expect([screen(), document.querySelector('.is-asking')]).toEqual(['room', null]);
    await mash(5);
    expect([screen(), app.room.view()?.link.at, mine()!.out]).toEqual(['room', 'on', true]);
  });

  it('판이 끝나 방이 대기실로 돌아가면 함께 돌아간다', async () => {
    await race();
    app.game.room!.stop();
    friend.send({ t: 'stop', distance: 100 });
    await play(1000);
    expect([room().phase, app.menu.visible]).toEqual(['results', false]);
    await play(10_000);
    expect([room().phase, screen()]).toEqual(['lobby', 'room']);
  });

  it.each<[string, () => Promise<void>]>([
    ['Esc 두 번으로 포기하면', async () => { esc(); await play(1000); esc(); }],
    ['방에서 내보내지면', async () => server.close(ME.id, CLOSE.kicked)],
  ])('%s 보던 화면 그대로 어두워진다: 결승 장면으로 넘어갔다 가지 않는다', async (_, quit) => {
    await race();
    const { camera } = app.game as unknown as { camera: { position: Vector3 } }, was = camera.position.clone();
    document.querySelector('.cine-cap')!.replaceChildren();
    await quit();
    was.copy(camera.position); // 묻는 동안 AI가 서 있는 내 차를 스치면 카메라도 따라 움직인다: 한 프레임에 뛴 것만 본다
    let leap = 0, words = '';
    await play(500, () => {
      if (app.menu.visible) return;
      leap = Math.max(leap, camera.position.distanceTo(was));
      was.copy(camera.position);
      words += document.querySelector('.cine-cap')!.textContent + (document.querySelector('.hud-note.is-offline:not([hidden])')?.textContent ?? '');
    });
    expect(app.menu.visible).toBe(true);
    expect([words, leap < 1]).toEqual(['', true]);
  });

  // 전체 화면이 꺼진 시각이 남아, 시계가 처음으로 돌아가는 다음 시험의 Esc까지 삼킨다: Esc를 쓰는 시험 가운데 마지막이어야 한다
  it('Esc도, 창을 떠나는 것도, 브라우저가 전체 화면을 끄는 것도 일시정지가 아니다. 전체 화면을 끈 Esc는 포기로 세지 않는다', async () => {
    await race();
    const keys = (app.game as unknown as { keyboard: KeyboardInput }).keyboard;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
    window.dispatchEvent(new Event('blur'));
    expect(keys.isDown('throttle'), '누르던 키가 풀린다').toBe(false);
    window.dispatchEvent(new Event('focus'));
    app.fullscreen.dispatchEvent(new Event('browserexit'));
    expect([app.menu.visible, asksToLeave()]).toEqual([false, true]);

    // 사파리 · 파이어폭스: Esc가 전체 화면을 끈다. 그 Esc는 오지 않거나, 먼저 오거나, 뒤따라 온다
    const asking = (): number | undefined => app.game.quitAsk.left(performance.now());
    let full: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
    const fullscreen = (on: boolean): void => {
      full = on ? document.documentElement : null;
      document.dispatchEvent(new Event('fullscreenchange'));
    };
    fullscreen(true);
    esc();
    await play(FRAME);
    expect(asking()).toBeGreaterThan(0.9);
    fullscreen(false);
    expect(asking(), '먼저 온 Esc').toBeUndefined();
    esc();
    await play(1000);
    expect(asking(), '뒤따라 온 Esc').toBeUndefined();
    fullscreen(true);
    await play(1000);
    esc();
    fullscreen(false);
    await play(FRAME);
    expect(asking(), '그 화면을 그리기 전에 먼저 온 Esc').toBeUndefined();
    await play(1000);
    delete (document as { fullscreenElement?: unknown }).fullscreenElement;
    esc();
    await play(FRAME);
    expect(asking()).toBeGreaterThan(0.9);
    await play(4000);
    expect([app.menu.visible, app.game.racing, mine()!.out]).toEqual([false, true, false]);
  });
});

describe('방이 끝나거나 끊긴다', { timeout: 120_000 }, () => {
  it.each([['kicked', '내보냈습니다'], ['idle', '닫혔습니다'], ['replaced', '같은 계정으로 들어왔습니다']] as const)('%s: 달리던 판을 접고 까닭을 보인다', async (why, words) => {
    await race();
    server.close(ME.id, CLOSE[why]);
    await play(500);
    expect([screen(), app.game.racing, app.game.inMenu]).toEqual(['friends', false, true]);
    expect(document.querySelector('.mn')!.textContent!.replaceAll('\u00a0', ' ')).toContain(words);
  });

  it.each(['방장', '준비한 손님'])('출발하는 순간 끊긴 %s이 30초 넘어 돌아오면 그 판에 들어가지 않고, 나를 기다리지 않게 바로 알린다', async (who) => {
    ({ server, friend } = await meet(app));
    if (who !== '방장') {
      server.net(ME.id, false); // 방장이 끊기면 남은 사람이 방장이다
      for (let t = 0; t < 60_000 && friend.state().room!.hostId === ME.id; t += 500) await play(500);
      server.net(ME.id, true);
      for (let t = 0; t < 60_000 && app.room.view()!.link.at !== 'on'; t += 500) await play(500);
      app.room.send({ t: 'ready', on: true });
      await play(1000);
      expect([friend.state().room!.hostId, room().seats.find((s) => s.id === ME.id)!.ready]).toEqual([FRIEND.id, true]);
    }
    (who === '방장' ? app.room : friend).send({ t: 'start', without: [] });
    await pass(50); // 출발은 방에 닿았고 소식은 아직 나에게 오지 않았다
    server.net(ME.id, false);
    await play(38_000);
    expect(friend.state().room!.race!.runners.map((r) => [r.id, r.out]), '방은 아직 내가 달리는 줄 안다').toContainEqual([ME.id, false]);
    server.net(ME.id, true);
    for (let t = 0; t < 60_000 && app.room.view()!.link.at !== 'on'; t += 500) await play(500);
    await play(500);
    expect([app.game.inMenu, mine()!.out]).toEqual([true, true]);
    friend.send({ t: 'stop', distance: 100 });
    await play(1000);
    expect(room().phase, '친구까지 그만두면 판이 바로 닫힌다').not.toBe('race');
  });

  it('출발하느라 어두워지는 사이에 내보내져도 사라진 방의 판에 남지 않는다', async () => {
    ({ server, friend } = await meet(app));
    await play(1500); // 앞 시험이 떠나며 어두워진 것이 다 걷힌다
    const still = vi.spyOn((app.game as unknown as { still: MediaQueryList }).still, 'matches', 'get').mockReturnValue(true);
    app.room.send({ t: 'start', without: [] });
    for (let t = 0; t < 3000 && app.menu.visible; t += FRAME) await play(FRAME);
    expect([app.menu.visible, app.game.inMenu], '아직 어두워지는 중이다').toEqual([false, true]);
    still.mockRestore();
    server.close(ME.id, CLOSE.kicked);
    await play(1500);
    expect([screen(), app.game.racing, app.game.inMenu]).toEqual(['friends', false, true]);
  });

  it('로그아웃: 판을 접고 까닭을 보인다', async () => {
    const { nickname, id } = ME;
    await race();
    app.account.clear();
    await play(400);
    expect([screen(), app.game.racing]).toEqual(['friends', false]);
    expect(document.querySelector('.mn')!.textContent).toContain('로그아웃');
    app.account.set({ nickname, id });
  });

  it('끊겨도 계속 달린다. 다시 이어지면 그대로 이 판이고, 끝내 잇지 못하면 대기실에서 「다시 연결」이며 그만둔 것은 이어진 뒤에 닿는다', { timeout: 240_000 }, async () => {
    await race();
    const session = app.game.room!;
    server.net(ME.id, false);
    await play(4000);
    expect([app.room.view()!.link.at, app.game.racing]).toEqual(['again', true]);
    server.net(ME.id, true);
    await play(9000);
    expect([app.room.view()!.link.at, app.game.room === session]).toEqual(['on', true]);
    expect(room().seats.find((s) => s.id === ME.id)!.lost).toBe(false);

    server.net(ME.id, false);
    for (let k = 0; k < 400 && app.game.racing; k++) await play(1000);
    await play(400);
    expect([screen(), app.room.view()!.link]).toEqual(['room', { at: 'off', why: 'offline' }]);
    expect(document.querySelector('.mn')!.textContent).toContain('다시 연결');
    expect(room().race!.runners.find((r) => r.id === FRIEND.id)!.out).toBe(false);
    server.net(ME.id, true);
    app.room.retry();
    await play(2000);
    expect([app.room.view()!.link.at, mine()?.out ?? '판이 끝났다']).toEqual(['on', true]);
    expect(screen()).toBe('room');
  });
});
