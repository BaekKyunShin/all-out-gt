import type { Object3D, PerspectiveCamera } from 'three';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { RoomClient } from '../../online/room/client';
import { buildCar } from '../../render/car/buildCar';
import { CLOSE } from '../../online/room/protocol';
import { roomGrid, type GridSlot } from '../../sim/race/roomGrid';
import { gridSlots } from '../../sim/race/session';
import type { Track } from '../../sim/track/track';
import type { CarSpec } from '../../sim/vehicle/types';
import type { Vehicle } from '../../sim/vehicle/vehicle';
import type { App } from '../App';
import type { MenuStage } from '../menuStage';
import type { Rivals } from '../Rivals';
import { aiCarId } from './roomRivals';
import { closeGame, FRAME, FRIEND, inside, ME, meet, openGame, pass } from './roomAppTestKit';

const asked = vi.hoisted((): string[] => []);
// 개발용 모델은 저장소에 없다: 늘 받아지는 차로 바꾼다
vi.mock('./sceneCar', () => ({
  sceneCar: () => async (spec: CarSpec, paint: number | null) => {
    asked.push(spec.id);
    return buildCar(spec, paint ?? undefined);
  },
}));

/** 대기실의 장면이 진짜 게임에 이어졌나: 방을 드나드는 동안 메뉴 배경의 차 · 자리 · 구도. 로그인한 진짜 App을 진짜 방 규칙에 잇는다. */

/** 혼자 하는 메뉴의 상대 차 수와 그 그리드의 내 자리(Game.ts). */
const MENU_RIVALS = 7, PLAYER_GRID = 4;
let app: App, friend: RoomClient | undefined;

interface Inside {
  scene: { children: Object3D[] };
  camera: PerspectiveCamera;
  rivals: Rivals;
  vehicle: Vehicle;
  track: Track;
  def: { startS: number };
  stage: MenuStage;
  trackPreview: { busy: boolean };
  reveal?: { covered: boolean };
  roomRivals: { garage: Map<number, unknown>; solids: readonly { view: { model: { root: Object3D } } }[] };
  still: MediaQueryList;
}
const game = (): Inside => app.game as unknown as Inside;

beforeAll(async () => {
  await page.viewport(640, 360);
  app = await openGame([]);
}, 120_000);
beforeEach(() => {
  asked.length = 0;
  vi.spyOn(inside(app).pipeline, 'render').mockImplementation(() => {});
});
afterEach(() => {
  friend?.leave();
  friend = undefined;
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

/** 화면을 그리며 ms를 보낸다. */
async function play(ms: number, each: () => void = () => undefined): Promise<void> {
  for (let t = 0; t < ms; t += FRAME) {
    await pass(FRAME);
    inside(app).frame(performance.now());
    each();
  }
}
const cars = (): Object3D | undefined => game().scene.children.find((o) => o.name === 'room-cars');
/** 대기실에 선 차(나를 뺀)의 수. 장면이 닫혀 있으면 0. */
const standing = (): number => (cars()?.visible ? cars()!.children.filter((c) => c.name !== 'lamps').length : 0);
/** 장면을 덮은 가림막의 세기(첫 화면의 가림막이 함께 있으면 더 진한 쪽). */
const shade = (): number => Math.max(0, ...[...document.querySelectorAll<HTMLElement>('.scene-veil')].map((el) => Number(el.style.opacity)));
/** 화면 전체를 덮는 막(트랙을 새로 지을 때 · 짧은 어둠)의 세기. */
const curtain = (): number => Number(document.querySelector<HTMLElement>('.curtain')!.style.opacity || 0);
/** 레이스 화면(계기판 · 조작 안내 · 자막)이 막 위로 보인다. 막이 위에 있거나 다 치웠으면 false. */
const hudOverDark = (): boolean => {
  const z = (el: Element): number => Number(getComputedStyle(el).zIndex) || 0, over = z(document.querySelector('.curtain')!);
  return [...document.querySelectorAll('.hud, .ctl-hint, .cine')].some((el) => z(el) >= over && Number(getComputedStyle(el).opacity) > 0);
};
/** 레이스 화면이 남아 있다. */
const hudLeft = (): boolean => [...document.querySelectorAll('.hud, .ctl-hint')].some((el) => Number(getComputedStyle(el).opacity) > 0);
const at = ({ s, lateral }: GridSlot): void => {
  const { q } = game().vehicle;
  expect([q.s, q.lateral]).toEqual([expect.closeTo(s, 1), expect.closeTo(lateral, 1)]);
};
const soloSlot = (): GridSlot => gridSlots(1 + MENU_RIVALS, game().def.startS, game().track.length)[PLAYER_GRID]!;
/** 방에서 내 자리(사람 · AI 수). */
const mySlot = (humans: number, ai: number): GridSlot => {
  const { grid } = app.room.view()!.room!;
  return roomGrid(humans, ai, game().def.startS, game().track.length).humans[grid.indexOf(ME.id)]!;
};
const tags = (): string[] => [...document.querySelectorAll<HTMLElement>('.car-tags:not([hidden]) .car-tag')].map((t) => t.textContent!);

/** 친구가 들어와 준비한 방에 선다. */
async function enter(): Promise<Awaited<ReturnType<typeof meet>>> {
  const met = await meet(app);
  ({ friend } = met);
  return met;
}

describe('대기실의 장면', { timeout: 120_000 }, () => {
  it('방에 간 적이 없으면 아무것도 만들지 않는다', async () => {
    for (const screen of ['main', 'garage', 'setup'] as const) {
      app.menu.show(screen);
      inside(app).frame(performance.now());
    }
    expect([cars(), document.querySelector('.car-tags'), document.querySelector('.scene-veil')]).toEqual([undefined, null, null]);
    expect(game().rivals.list).toHaveLength(MENU_RIVALS);
  });

  it('출발 자리에 모두 서고 혼자 하는 그리드는 치운다. 차고와 설정을 다녀와도, 나가도 제자리다', async () => {
    app.menu.show('main');
    await enter();
    at(soloSlot());
    app.menu.show('room');
    let moved = 0;
    await play(2000, () => {
      if (moved === 0 && game().rivals.list.length === 0) moved = shade();
    });
    expect(moved, '가장 어두운 순간에 바꾼다').toBe(1);
    expect([game().rivals.list.length, standing(), shade(), game().stage.screen]).toEqual([0, 2, 0, 'room']);
    at(mySlot(2, 1));
    expect(tags()).toEqual(expect.arrayContaining([ME.nickname, FRIEND.nickname]));
    expect(asked, '친구 먼저, 그다음 AI. 내 차는 받지 않는다').toHaveLength(2);
    expect([...game().roomRivals.garage.keys()].sort(), '달릴 때의 반투명한 차도 미리: 친구와 AI').toEqual([aiCarId(0), FRIEND.id].sort());

    app.menu.go('garage');
    await play(1500);
    expect([standing(), shade(), game().stage.screen, game().rivals.list.length]).toEqual([0, 0, 'garage', 0]);
    // 차를 바꿔도 혼자 하는 그리드로 돌아가지 않는다
    app.game.previewCar('mazda-rx7');
    await play(1500);
    at(mySlot(2, 1));
    expect(game().rivals.list).toHaveLength(0);
    app.game.previewCar(app.room.view()!.room!.seats.find((s) => s.id === ME.id)!.carId);
    app.menu.show('room');
    await play(2000);
    expect([standing(), shade(), game().stage.screen]).toEqual([2, 0, 'room']);

    app.menu.show('main');
    await play(1500);
    expect([standing(), shade(), game().stage.screen, game().rivals.list.length]).toEqual([0, 0, 'main', MENU_RIVALS]);
    at(soloSlot());
    expect([...game().roomRivals.garage.keys()], '친구들의 차를 놓는다').toEqual([]);
    expect(document.querySelector('.car-tags')!.hasAttribute('hidden')).toBe(true);
  });

  it('방장이 트랙을 바꾸면 새 트랙의 출발 자리에 다시 선다', async () => {
    await enter();
    app.menu.show('room');
    await play(2000);
    app.room.send({ t: 'config', config: { ...app.room.view()!.room!.config, trackId: 'city' } });
    await play(4000);
    expect([app.game.trackId, game().trackPreview.busy, standing(), game().rivals.list.length]).toEqual(['city', false, 2, 0]);
    at(mySlot(2, 1));
  });

  it('초대 링크로 와서 첫 화면이 열리기 전: 가려진 채로 방의 트랙과 자리까지 다 바꾼 뒤에 한 번만 밝힌다', async () => {
    app.game.setTrack('coast');
    await enter();
    app.room.send({ t: 'config', config: { ...app.room.view()!.room!.config, trackId: 'city' } });
    await play(100);
    app.game.setTrack('coast');
    app.game.revealFirst();
    app.menu.show('room');
    const covered = (): boolean => game().reveal?.covered === true;
    const shades: number[] = [];
    let folds = 0, opened = '';
    await play(6000, () => {
      if (covered()) folds = Math.max(folds, curtain());
      else opened ||= app.game.trackId;
      shades.push(shade());
    });
    expect([folds, opened, app.game.trackId], '로딩 사진 위로 가림막이 내려오지 않는다').toEqual([0, 'city', 'city']);
    expect(shades, '밝아지기만 한다').toEqual([...shades].sort((a, b) => b - a));
    expect([standing(), shade(), game().stage.screen]).toEqual([2, 0, 'room']);
    at(mySlot(2, 1));
  });

  it('출발하면 가림막 없이 카메라가 이어져 내 차 뒤로 들어가고, 서 있던 친구의 차는 달릴 차로 바뀐다. 포기하면 잠깐 어두워졌다가 대기실이다. 달리는 친구의 자리는 비어 있다', async () => {
    await enter();
    app.menu.show('room');
    await play(2000);
    const { camera, track } = game(), was = camera.position.clone(), seen: number[][] = [];
    let step = 0, jolt = 0, dark = 0, begun = -1, hudAt = -1;
    const hud = document.querySelector('.hud')!;
    app.room.send({ t: 'start', without: [] });
    await play(4500, () => {
      const now = camera.position.distanceTo(was);
      jolt = Math.max(jolt, Math.abs(now - step));
      step = now;
      was.copy(camera.position);
      dark = Math.max(dark, shade(), curtain());
      if (app.game.inMenu) return;
      if (begun < 0) begun = performance.now();
      if (hudAt < 0 && !hud.classList.contains('is-hidden')) hudAt = performance.now() - begun;
      seen.push([standing(), game().roomRivals.solids.filter((c) => c.view.model.root.visible).length]);
    });
    expect(begun, '앱이 스스로 달리러 나갔다').toBeGreaterThan(0);
    expect([dark, game().track === track], '어두워지지도 다시 짓지도 않는다').toEqual([0, true]);
    expect(jolt, '카메라의 빠르기가 갑자기 바뀌지 않는다(m/프레임)').toBeLessThan(0.25);
    expect(step, '다 돌았다').toBeLessThan(0.05);
    expect(seen.every(([lobby, racing]) => lobby! + racing! === 1), '친구의 차는 늘 한 대다: 대기실의 차가 서 있다가 그 프레임에 달릴 차로 바뀐다').toBe(true);
    expect(seen.at(-1)).toEqual([0, 1]);
    expect(hudAt, '계기판은 카메라가 서기 0.3초 전부터 떠올라, 설 때 다 보인다(ms)').toBeGreaterThan(2100);
    expect(hudAt).toBeLessThan(2350);
    expect([app.game.inMenu, app.menu.visible, app.game.room!.runners.length]).toEqual([false, false, 2]);
    await play(app.room.view()!.room!.race!.goAt - app.room.client!.time.now() + 1000);
    expect(app.game.room!.current?.phase).toBe('race');
    expect((app.game.room as unknown as { rewind: { book: { sheets: { cov: number }[] } } }).rewind.book.sheets.some((s) => s.cov > 0), '바로 세운 판에도 조작 소식이 온다').toBe(true);
    app.game.onRoomQuit!();
    expect(app.game.inMenu, '어두워진 뒤에 바꾼다').toBe(false);
    let turned = 0, over = false, left = false;
    await play(400, () => {
      over ||= !app.game.inMenu && curtain() > 0 && hudOverDark();
      left ||= app.game.inMenu && hudLeft();
      if (app.game.inMenu) turned ||= Math.max(shade(), curtain());
    });
    expect([app.game.inMenu, turned, game().rivals.list.length]).toEqual([true, 1, 0]);
    expect([over, left], '계기판은 장면과 함께 어두워지고, 대기실의 글과 겹치지 않는다').toEqual([false, false]);
    await play(2500);
    expect([standing(), shade(), game().stage.screen]).toEqual([1, 0, 'room']);
    at(mySlot(2, 1));
    friend!.send({ t: 'stop', distance: 100 });
    await play(14_000);
    expect([app.room.view()!.room!.phase, standing()]).toEqual(['lobby', 2]);
  });

  it.each<[string, (away: (ms: number) => Promise<void>) => Promise<void>]>([
    ['도는 사이 창을 가렸다 신호 0.5초 전에 돌아온다', async (away) => {
      await play(200);
      let seen: DocumentVisibilityState = 'hidden';
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => seen });
      const tell = (): void => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event(seen === 'hidden' ? 'blur' : 'focus'));
      };
      tell();
      await away(500);
      seen = 'visible';
      tell();
      delete (document as { visibilityState?: unknown }).visibilityState;
    }],
    ['도는 사이 화면이 신호 0.2초 뒤까지 멎는다', async (away) => {
      await play(200);
      await away(-200);
    }],
    ['돌기 시작한 첫 화면부터 신호 0.1초 전까지 멎는다', (away) => away(100)],
  ])('%s: 그래도 신호에는 카메라가 서 있고 계기판과 키가 살아 있다', async (_, stall) => {
    await enter();
    app.menu.show('room');
    await play(2500);
    app.room.send({ t: 'start', without: [] });
    for (let t = 0; t < 3000 && !app.game.room; t += 10) await pass(10); // 방에 들어선 바로 그 순간: 화면은 아직 그리지 않았다
    const { goAt } = app.room.view()!.room!.race!, toGo = (): number => goAt - app.room.client!.time.now();
    expect(document.querySelector('.hud')!.classList.contains('is-hidden'), '카메라가 돌며 출발한다').toBe(true);
    await stall((ms) => pass(toGo() - ms).then(() => undefined));
    while (toGo() > 0) await play(FRAME);
    await play(FRAME);
    const { camera: { position: eye }, vehicle: { x, z, yaw } } = game(), far = Math.hypot(x - eye.x, z - eye.z);
    expect(((x - eye.x) * Math.sin(yaw) + (z - eye.z) * Math.cos(yaw)) / far, '카메라는 내 차 바로 뒤').toBeGreaterThan(0.99);
    expect(document.querySelector('.hud')!.classList.contains('is-hidden'), '계기판').toBe(false);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));
    document.body.dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', bubbles: true, cancelable: true }));
    await play(FRAME);
    expect(app.game.quitAsk.left(performance.now()), 'Esc').toBeGreaterThan(0);
    app.game.onRoomQuit!();
    await play(400);
  });

  it('움직임 줄이기면 카메라를 돌리지 않고 잠깐 어두워진 사이에 바꾼다. 바꾼 그 프레임에도 차와 시계는 신호를 기다린다', async () => {
    await enter();
    app.menu.show('room');
    await play(2000);
    const still = vi.spyOn(game().still, 'matches', 'get').mockReturnValue(true);
    const { camera } = game(), at = camera.position.clone(), before: number[] = [];
    let dark = 0, leap = 0;
    app.room.send({ t: 'start', without: [] });
    await play(3000, () => {
      dark = Math.max(dark, curtain());
      if (curtain() < 1) leap = Math.max(leap, camera.position.distanceTo(at));
      at.copy(camera.position);
      if (!app.game.inMenu) before.push(app.game.room!.race.timeMs, app.game.room!.ticks);
    });
    expect([dark, app.game.inMenu, curtain()]).toEqual([1, false, 0]);
    expect(leap, '밝을 때는 카메라가 뛰지 않는다(m)').toBeLessThan(0.3);
    expect(Math.max(...before), '아직 신호 전이다').toBe(0);
    expect(app.game.room!.race.phase).toBe('countdown');
    still.mockRestore();
    app.game.onRoomQuit!();
    await play(400);
  });

  it('달리다가 방에서 내보내지면 가득 찬 혼자 하는 그리드로 돌아온다', async () => {
    const { server } = await enter();
    app.menu.show('room');
    await play(1500);
    app.room.send({ t: 'start', without: [] });
    await play(3000);
    expect(app.game.racing).toBe(true);
    server.close(ME.id, CLOSE.kicked);
    await play(1500);
    expect([app.game.inMenu, standing(), shade(), game().rivals.list.length, game().stage.screen]).toEqual([true, 0, 0, MENU_RIVALS, 'main']);
    at(soloSlot());
  });
});
