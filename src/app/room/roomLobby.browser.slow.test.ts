import type { Object3D } from 'three';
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
import { closeGame, FRAME, FRIEND, inside, ME, meet, openGame, pass, raceInGame } from './roomAppTestKit';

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
  rivals: Rivals;
  vehicle: Vehicle;
  track: Track;
  def: { startS: number };
  stage: MenuStage;
  trackPreview: { busy: boolean };
  reveal?: { covered: boolean };
  roomRivals: { garage: Map<number, unknown> };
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
    expect([...game().roomRivals.garage.keys()], '달릴 때의 반투명한 차도 미리').toEqual([FRIEND.id]);

    app.menu.go('garage');
    await play(1500);
    expect([standing(), shade(), game().stage.screen, game().rivals.list.length]).toEqual([0, 0, 'garage', 0]);
    // 차를 바꿔도 혼자 하는 그리드로 돌아가지 않는다
    app.game.previewCar('mazda-rx7');
    await play(1500);
    at(mySlot(2, 1));
    expect(game().rivals.list).toHaveLength(0);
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
    const curtain = (): number => Number(document.querySelector<HTMLElement>('.curtain')!.style.opacity || 0);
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

  it('판이 시작되면 바로 치우고, 포기하고 돌아오면 처음부터 어두운 채로 다시 세운다. 달리는 친구의 자리는 비어 있다', async () => {
    await enter();
    app.menu.show('room');
    await play(2000);
    app.room.on((news) => { if (news.t === 'go') raceInGame(app, news.race); });
    app.room.send({ t: 'start', without: [] });
    await play(1500);
    expect([app.game.inMenu, standing(), shade()]).toEqual([false, 0, 0]);
    await play(app.room.view()!.room!.race!.goAt - app.room.client!.time.now() + 1000);
    app.game.onRoomQuit!();
    inside(app).frame(performance.now());
    expect([app.game.inMenu, shade(), game().rivals.list.length]).toEqual([true, 1, 0]);
    await play(2500);
    expect([standing(), shade(), game().stage.screen]).toEqual([1, 0, 'room']);
    at(mySlot(2, 1));
    friend!.send({ t: 'stop', distance: 100 });
    await play(14_000);
    expect([app.room.view()!.room!.phase, standing()]).toEqual(['lobby', 2]);
  });

  it('달리다가 방에서 내보내지면 가득 찬 혼자 하는 그리드로 돌아온다', async () => {
    const { server } = await enter();
    app.menu.show('room');
    await play(1500);
    app.room.on((news) => { if (news.t === 'go') raceInGame(app, news.race); });
    app.room.send({ t: 'start', without: [] });
    await play(3000);
    server.close(ME.id, CLOSE.kicked);
    await play(1500);
    expect([app.game.inMenu, standing(), shade(), game().rivals.list.length, game().stage.screen]).toEqual([true, 0, 0, MENU_RIVALS, 'main']);
    at(soloSlot());
  });
});
