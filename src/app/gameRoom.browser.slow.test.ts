import type { Vector3, WebGLRenderer } from 'three';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { launchCue } from '../audio/launchCue';
import { CARS } from '../data/cars';
import { shortName } from '../data/drivers';
import type { RoomSay, RoomState } from '../online/room/client';
import type { RaceView, RoomConfig, RoomView, RunnerView } from '../online/room/protocol';
import { LINE, SheetBook, type Book, type News } from '../online/room/sheet';
import { ChaseCamera } from '../render/camera/chase';
import { buildCar } from '../render/car/buildCar';
import { fetchGhostModel } from '../render/car/ghostCar';
import { KEY } from '../sim/room/keys';
import { testGhosts } from '../save/ghostTestKit';
import { SIM_STEP } from '../sim/step';
import type { CarSpec } from '../sim/vehicle/types';
import type { Vehicle } from '../sim/vehicle/vehicle';
import { Hud } from '../ui/hud/Hud';
import type { HudState, RoomHudState } from '../ui/hud/types';
import { Game, type RaceSetup } from './Game';
import { parseLaunchParams } from './launchParams';
import { cross as crossNow } from './room/crossKit';
import type { RoomSessionDeps } from './room/roomSession';
import type { Rivals } from './Rivals';

vi.mock('../audio/launchCue', { spy: true });
vi.mock('../render/car/ghostCar', async (original) => {
  // 개발용 모델은 저장소에 없다: 늘 받아지는 차로 바꾼다
  const { buildCar } = await import('../render/car/buildCar');
  return { ...(await original<typeof import('../render/car/ghostCar')>()), fetchGhostModel: vi.fn(async (spec: CarSpec) => buildCar(spec)) };
});

/**
 * 게임이 친구 방의 판을 달린다(Game.startRoom): 시계는 방의 것이고, 멈춤 · 배속 · 저장으로 가는 길이 없다.
 * 진짜 Game을 한 프레임씩 그린다. 방 연결만 가짜다 — 진짜 방 규칙과는 room/roomRace.browser.slow.test.ts가 잇는다.
 */

const TICK = SIM_STEP * 1000;
const [ME, FRIEND] = [11, 12];

interface Inside {
  frame(time: number): void;
  renderer: WebGLRenderer;
  scene: { children: unknown[] };
  env: { releaseSkies(): void };
  trackScene: unknown;
  rivals: Rivals;
  carView: { model: { root: { position: Vector3 } } };
  vehicle: { x: number; z: number; yaw: number; speed: number; nitro: number; wheels: { skid: number }[] };
  camera: { position: Vector3 };
  shake: number;
  impact: number;
  show: { simScale: number };
  hud: Hud;
  chain: { active: boolean; add(kind: 'drift', points: number): void };
  fx: { skids: { add(wheel: number, sliding: boolean, ...at: number[]): void; pos: Float32Array }; update(...a: unknown[]): void };
  feelAudio(): void;
  requestEngineVoice(): void;
  pipeline: { render(dt: number): void };
  hudState: HudState;
  launch(setup: RaceSetup): void;
}

/** 방 하나와 그 연결. 시각은 시험이 민다. */
class Room {
  now = 0;
  readonly sent: RoomSay[] = [];
  readonly hearers = new Set<(sheets: News | Book) => void>();
  /** 진짜 방처럼 조작을 이어 되돌려 준다. 다음 화면에 닿는다. */
  readonly sheets: SheetBook;
  private inbox: News[] = [];
  readonly race: RaceView;
  readonly client: RoomSessionDeps['client'];
  private readonly state: RoomState;

  /** 방의 모습이 바뀌었다. */
  change(room: Partial<RoomView>, race: Partial<RaceView> = {}): void {
    Object.assign(this.race, race);
    Object.assign(this.state.room!, room);
  }
  /** 방에 닿은 것을 건넨다(화면을 그리기 전에). */
  deliver(): void {
    for (const news of this.inbox.splice(0)) for (const hear of this.hearers) hear(news);
  }
  private post(news: News | undefined): void {
    if (news) this.inbox.push(structuredClone(news));
  }
  /** 친구가 지금까지 그 키를 누르고 있었다고 알린다. */
  hold(keys: number): void {
    const cov = Math.floor((this.now - this.race.goAt) / TICK), { cov: from, lines } = this.sheets.sheets[1]!;
    if (cov <= from) return;
    const was = lines.findLast((l) => l.kind === LINE.keys)?.value ?? 0;
    this.post(this.sheets.take(1, { from, cov, assists: 0, mark: null, lines: keys === was ? [] : [{ tick: from, kind: LINE.keys, value: keys }] }, this.now));
  }

  /** 친구가 그 틱에 들어와 마감이 정해졌다. */
  friendIn(tick: number, deadlineTick: number): void {
    const [me, friend] = this.race.runners as [RunnerView, RunnerView];
    this.change({}, { runners: [me, { ...friend, laps: 1, ms: tick * TICK, bestLapMs: tick * TICK }], deadlineMs: deadlineTick * TICK });
  }
  /** 판을 닫고 결과를 보인다. */
  close(tick: number, forTicks: number): void {
    const runners = this.race.runners.map((r) => (r.ms === null ? { ...r, out: true } : r));
    const results = [...runners].sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity)).map(({ id, nick, carId, ms, bestLapMs }, i) => ({ id, nick, carId, rank: i + 1, ms, bestLapMs }));
    this.change({ phase: 'results', results, resultsUntil: this.race.goAt + (tick + forTicks) * TICK }, { runners });
  }

  constructor(goAt: number, { ai = [2, 5], seed = 5, laps = 1, carId = CARS[3]!.id, ...config }: { ai?: number[]; seed?: number; carId?: string } & Partial<RoomConfig> = {}) {
    const runners = [ME, FRIEND].map((id, i): RunnerView => ({ id, nick: `친구${i}`, carId: i ? CARS[7]!.id : carId, paint: null, laps: 0, ms: null, bestLapMs: null, out: false }));
    this.race = { goAt, seed, runners, ai, aiClass: 'S', deadlineMs: null };
    this.sheets = new SheetBook(goAt, 2, goAt - 7000);
    const seats = runners.map(({ id }) => ({ id, away: null, lost: false }));
    const room = {
      code: '482913', phase: 'race', seats, race: this.race, results: null, resultsUntil: null,
      config: { trackId: 'coast', laps, timeOfDay: 'day', weather: 'clear', classes: null, bump: false, ...config },
    } as unknown as RoomView;
    this.state = { link: { at: 'on' }, you: ME, room };
    const now = (): number => this.now;
    this.client = {
      time: { now } as never,
      state: () => this.state,
      send: (msg) => {
        this.sent.push(msg);
        const [me, friend] = this.race.runners as [RunnerView, RunnerView];
        if (msg.t === 'finish') this.change({}, { runners: [{ ...me, laps: 1, ms: msg.ms, bestLapMs: msg.bestLapMs }, friend] });
        return true;
      },
      sendKeys: (batch) => {
        this.post(this.sheets.take(0, structuredClone(batch), this.now));
        return true;
      },
      sendBook: () => {},
      get heardAt() {
        return now(); // 서버는 늘 답한다
      },
      ping: () => {},
      onSheets: (fn) => {
        this.hearers.add(fn);
        return () => this.hearers.delete(fn);
      },
    };
  }
}

let game: Game, inside: Inside;
/** 화면의 시계(rAF). 방의 시계와 따로 간다. */
let clock = 1000;

/** 방 시계로 그 틱에 화면 한 장을 그린다. late = 그 화면의 일을 이만큼(ms) 늦게 시작했다. */
function draw(room: Room, tick: number, ms = 16, late = 0): void {
  room.now = room.race.goAt + tick * TICK + 0.01 + late;
  room.deliver();
  clock += ms;
  vi.spyOn(performance, 'now').mockReturnValueOnce(clock + late);
  inside.frame(clock);
}
/** 실제로 그린다. 이 묶음의 렌더러는 CPU라 한 장에 0.1초가 넘어, 그림을 보지 않는 시험은 그리지 않는다. */
function paint(room: Room, tick: number): void {
  vi.mocked(inside.pipeline.render).mockRestore();
  draw(room, tick);
  noPaint();
}
const noPaint = (): void => void vi.spyOn(inside.pipeline, 'render').mockImplementation(() => {});
/** 60Hz로 from 틱에서 to 틱까지. */
function play(room: Room, from: number, to: number): void {
  for (let tick = from; tick <= to; tick += 2) draw(room, tick);
}
function begin(options?: ConstructorParameters<typeof Room>[1]): Room {
  const room = new Room(1_800_000_000_000, options);
  room.now = room.race.goAt - 3000;
  game.startRoom(room.race, room.client);
  return room;
}
/** 혼자 하는 레이스를 곧바로 연다. 장면과 차를 기다렸다 여는 것(beginRace)은 lookChange · trackSwap 시험이 본다. */
const solo = (setup: RaceSetup): void => inside.launch(setup);
/** 카메라 번짐의 자리에 끼우는 가짜(이 묶음의 화질에는 번짐이 없다). afterEach가 뺀다. */
function fakeBlur() {
  const blur = { strength: 0, bodies: [] as unknown[], resetHistory: vi.fn(), setBodies: (bodies: readonly unknown[]) => void (blur.bodies = [...bodies]) };
  Object.assign(inside.pipeline, { motionBlur: blur });
  return blur;
}
const press = (code: string): void => {
  for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
};
/** 지금 결승선을 지났다(한 바퀴를 다 달리지 않고). */
const cross = (): void => crossNow(game.room!);
const shown = (selector: string): boolean => document.querySelector(selector)?.closest('[hidden]') === null;

const text = (selector: string): string => document.querySelector(selector)!.textContent!.replaceAll('\u00a0', ' ');
/** 결승 카드가 떠 있나. */
const captioned = (): boolean => (game as unknown as { cinema: { room?: unknown } }).cinema.room !== undefined;
/** 결과표의 이름(위에서부터). */
const names = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('.hud-results.is-room .hud-results__row')].sort((a, b) => Number(a.style.order) - Number(b.style.order)).map((r) => r.querySelector('.hud-results__driver')!.lastChild!.textContent!);
const ais = (): string[] => game.room!.bots.map(({ driver }) => shortName(driver));

beforeAll(async () => {
  await page.viewport(320, 180);
  const canvas = document.createElement('canvas'), ui = document.createElement('div');
  document.body.append(canvas, ui);
  // seed: 혼자 하는 레이스는 상대와 실력을 판마다 새로 뽑는다 → 두 판을 견주려면 고정한다
  game = new Game(canvas, ui, parseLaunchParams('?track=coast&quality=low&devmodel=1&autopilot=1&timescale=8&seed=7'));
  inside = game as unknown as Inside;
  game.showMenu();
  Object.assign(inside, { raceShow: { intro: true, finish: true } }); // 사람이 달리는 레이스의 연출. 방에는 그래도 없다
  inside.env.releaseSkies(); // 다른 하늘을 뒤에서 올리면 자원 수가 흔들린다
}, 120_000);
beforeEach(noPaint);
afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(inside.pipeline, { motionBlur: undefined });
  game.showMenu();
});
afterAll(() => {
  inside.renderer.dispose();
  inside.renderer.forceContextLoss(); // 밀린 그리기 명령을 CPU로 다 치른 뒤에 돌아온다(20초가 넘기도 한다)
}, 120_000);

describe('Game.startRoom — 방 시계로 달린다', () => {
  it('신호등은 방 시계가 끄고, 화면이 빠르든 느리든 배속 주소든 방 시계의 틱만큼만 간다', () => {
    const room = begin();
    draw(room, -240);
    expect(game.room!.ticks).toBe(0);
    expect(document.documentElement.dataset.phase).toBe('grid');
    draw(room, 0.9);
    expect(game.room!.ticks).toBe(0);
    draw(room, 2);
    expect(document.documentElement.dataset.phase).toBe('race');
    draw(room, 20, 5); // 화면 시계로는 5ms
    const camera = vi.spyOn(ChaseCamera.prototype, 'update');
    draw(room, 21, 90);
    expect(game.room!.ticks).toBe(21);
    expect(camera.mock.lastCall![0]).toBeCloseTo(0.09, 3); // 카메라 · 효과도 배속을 타지 않는다
    play(room, 22, 480);
    expect(game.room!.race.timeMs).toBeCloseTo(480 * TICK, 3);
    expect(inside.vehicle.speed).toBeGreaterThan(20);
  });

  it('화면마다 일을 시작하는 때가 들쭉날쭉해도 차는 고르게 나아간다: 방 시계를 그 화면의 시각으로 읽는다', () => {
    const room = begin({ ai: [] }), { position } = inside.carView.model.root;
    play(room, 0, 900);
    const went: number[] = [];
    for (let k = 1; k <= 60; k++) {
      const { x, z } = position;
      draw(room, 900 + k * 2, 16, [1, 9, 3, 14][k % 4]);
      went.push(Math.hypot(position.x - x, position.z - z));
    }
    expect(Math.min(...went)).toBeGreaterThan(0.4);
    const uneven = went.slice(1).map((d, i) => Math.abs(d - went[i]!));
    expect(Math.max(...uneven)).toBeLessThan(0.02);
  });

  it('멈출 수도, 다시 시작할 수도 없다', () => {
    const room = begin(), session = game.room;
    play(room, -10, 60);
    game.setPaused(true);
    play(room, 62, 120);
    expect(game.room!.ticks).toBe(120);
    game.restartRace();
    play(room, 122, 180);
    expect(game.room).toBe(session);
    expect([game.room!.ticks, document.documentElement.dataset.phase]).toEqual([180, 'race']);
  });

  it('한 바퀴를 돌면 랩을 알리고 구간마다 색을 칠한다. 모아 둔 드리프트는 보너스로 잇는다', () => {
    const room = begin({ ai: [], laps: 3 });
    const notify = vi.spyOn(inside.hud, 'notify'), link = vi.spyOn(inside.hud, 'chainLink');
    const painted = (): number => document.querySelectorAll('.hud-stand__sector[class*=" is-"]').length;
    const progress = () => game.room!.race.entrants[0]!.progress; // 되감으면 다른 물체로 바뀐다
    const until = (done: () => boolean): void => {
      for (let k = 0; k < 900 && !done(); k++) draw(room, game.room!.ticks + 20);
    };
    draw(room, 2);
    expect(painted()).toBe(0);
    vi.spyOn(game.room!.drift, 'update').mockReturnValueOnce(400);
    draw(room, 4);
    expect(link.mock.calls).toEqual([[{ label: expect.any(String), points: 400 }]]);
    until(() => progress().bestSectorsMs[0] !== undefined);
    expect(painted()).toBe(1);
    expect(notify).not.toHaveBeenCalled();
    until(() => progress().lapsDone > 0);
    expect(notify.mock.calls).toEqual([[expect.stringMatching(/^LAP 1  \d:\d\d\.\d{3}$/), 'info']]);
  });

  it('내가 달리는 판이 아니면 아무것도 바꾸지 않고 거절한다', () => {
    const room = new Room(1000);
    const race = { ...room.race, runners: room.race.runners.slice(1) };
    expect(() => game.startRoom(race, room.client)).toThrow();
    expect([game.inMenu, game.room]).toEqual([true, undefined]);
  });

  it('방의 트랙 · 조건 · 랩 · 내 차로 달리고, 타워에는 사람만 닉네임으로 서며 순위도 사람끼리다', () => {
    const room = begin({ laps: 3, timeOfDay: 'night', weather: 'rain', carId: CARS[5]!.id, ai: [1, 2, 3] });
    play(room, -60, 60);
    expect(game.setup).toMatchObject({ trackId: 'coast', laps: 3, timeOfDay: 'night', weather: 'rain', carId: CARS[5]!.id });
    const rows = [...document.querySelectorAll('.hud-stand__row')].map((el) => el.textContent!);
    expect(rows).toHaveLength(2);
    expect(rows.join()).toContain('친구0');
    expect(rows.join()).toContain('친구1');
    expect(inside.hudState).toMatchObject({ totalCars: 2, position: 1, totalLaps: 3 });
    // 계기가 읽는 드리프트 점수 · 슬립스트림도 이 판의 것이다
    game.room!.near.slip = 0.5;
    draw(room, 60);
    expect(inside.hudState.drift).toBe(game.room!.drift);
    expect(inside.hudState.slipstream).toBe(0.5);
  });
});

describe('Game.startRoom — 친구 차', () => {
  /** 친구가 내 옆을 달린다: 내 차의 왼쪽(+) side(m) · 앞 ahead(m)에 같은 빠르기로 둔다. */
  const beside = (room: Room, side: number, ahead = 0): void => {
    const [me, friend] = game.room!.world.cars as [Vehicle, Vehicle], sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
    Object.assign(friend, { x: me.x + cos * side + sin * ahead, z: me.z - sin * side + cos * ahead, yaw: me.yaw });
    friend.setSpeed(me.speed);
    room.hold(KEY.gas);
  };

  it('출발 자리에 서고, 판의 그 차가 있는 자리에 그린다. 메뉴로 돌아가면 사라진다', async () => {
    await game.roomRivals.prepare([{ id: FRIEND, carId: CARS[7]!.id, paint: 0x2366c4 }]);
    const room = begin({ ai: [] });
    draw(room, -60);
    const friend = game.roomRivals.cars[0]!, { root } = friend.ghost;
    expect([game.roomRivals.cars.length, friend.runner, root!.visible]).toEqual([1, 1, true]);
    for (let tick = 0; tick <= 480; tick += 8) {
      draw(room, tick);
      beside(room, 3);
    }
    draw(room, 481);
    const { x, z } = inside.vehicle;
    expect(Math.hypot(friend.pose.x - x, friend.pose.z - z)).toBeGreaterThan(2);
    expect(Math.hypot(friend.pose.x - x, friend.pose.z - z)).toBeLessThan(4);
    expect(friend.distance).toBeCloseTo(root!.position.distanceTo(inside.camera.position), 1);
    game.showMenu();
    expect([game.roomRivals.cars.length, root!.visible]).toEqual([0, false]);
  });

  it('방의 시간대 · 날씨를 입고, 카메라 번짐에서 따로 움직이는 차로 친다', async () => {
    await game.roomRivals.prepare([{ id: FRIEND, carId: CARS[7]!.id, paint: null }]);
    const dressed = vi.spyOn(game.roomRivals, 'apply'), blur = fakeBlur();
    const room = begin({ ai: [], timeOfDay: 'night', weather: 'rain' });
    expect(dressed.mock.lastCall![0]).toMatchObject({ time: 'night', weather: 'rain' });
    for (let tick = 0; tick <= 240; tick += 8) {
      draw(room, tick);
      beside(room, 3);
    }
    draw(room, 242);
    expect(blur.bodies).toContain(game.roomRivals.cars[0]!.ghost.root);
  });

  it('친구가 앞서면 큰 순위 숫자도 사람끼리의 순위다', () => {
    const room = begin({ ai: [] });
    for (let tick = 0; tick <= 240; tick += 8) {
      draw(room, tick);
      beside(room, 3, 20);
    }
    draw(room, 242);
    expect(inside.hudState.position).toBe(2);
  });

  it('화면이 틱 사이에 그려져도 친구 차는 내 차와 같은 순간의 자리에 선다', async () => {
    await game.roomRivals.prepare([{ id: FRIEND, carId: CARS[7]!.id, paint: null }]);
    const room = begin({ ai: [] });
    for (let tick = 0; tick <= 720; tick += 2) {
      draw(room, tick);
      beside(room, 3);
    }
    const { pose } = game.roomRivals.cars[0]!, { position } = inside.carView.model.root, car = inside.vehicle;
    expect(car.speed).toBeGreaterThan(30);
    // 나란히 달리니 앞뒤로는 어긋나지 않는다. 한 틱만 달라도 0.25m가 넘는다
    for (const part of [0.1, 0.4, 0.7, 0.95]) {
      draw(room, 722 + part);
      const ahead = (pose.x - position.x) * Math.sin(car.yaw) + (pose.z - position.z) * Math.cos(car.yaw);
      expect(Math.abs(ahead), `틱 사이 ${part}`).toBeLessThan(0.1);
      beside(room, 3);
    }
  });

  it('차례를 기다리는 동안 차를 여러 번 바꾸면 마지막 것만 받는다', async () => {
    const real = vi.mocked(fetchGhostModel).getMockImplementation()!;
    const asked: string[] = [];
    let open = (): void => {};
    vi.mocked(fetchGhostModel).mockImplementation((spec) => {
      asked.push(spec.id);
      return new Promise((ok) => (open = () => ok(buildCar(spec))));
    });
    const settle = (): Promise<void> => new Promise((ok) => setTimeout(ok, 30));
    try {
      const picks = [0, 1, 2, 4, 5].map((k) => CARS[k]!.id);
      const pick = (carId: string): Promise<void> => game.roomRivals.prepare([{ id: 30, carId, paint: null }]);
      const all = [pick(picks[0]!)];
      await settle(); // 첫 차를 받기 시작했다
      for (const carId of picks.slice(1)) all.push(pick(carId));
      await settle();
      expect(asked).toEqual([picks[0]]);
      open();
      await settle();
      expect(asked).toEqual([picks[0], picks[4]]);
      open();
      await Promise.all(all);
      expect(game.roomRivals.cars).toEqual([]);
    } finally {
      vi.mocked(fetchGhostModel).mockImplementation(real);
      await game.roomRivals.prepare([]);
    }
  });

  it('차는 한 대씩, 판이 돌지 않을 때만 받는다: 원본을 푸는 동안 화면이 멈춘다', async () => {
    const real = vi.mocked(fetchGhostModel).getMockImplementation()!;
    const asked: string[] = [], done: (() => void)[] = [];
    vi.mocked(fetchGhostModel).mockImplementation((spec) => {
      asked.push(spec.id);
      return new Promise((ok) => done.push(() => ok(buildCar(spec))));
    });
    const settle = (): Promise<void> => new Promise((ok) => setTimeout(ok, 30));
    const friends = [0, 1, 2, 4].map((k) => ({ id: 20 + k, carId: CARS[k]!.id, paint: null }));
    const ids = friends.map((f) => f.carId);
    try {
      void game.roomRivals.prepare(friends.slice(0, 3));
      await settle();
      expect(asked).toEqual(ids.slice(0, 1));
      done[0]!();
      await settle();
      expect(asked).toEqual(ids.slice(0, 2));
      // 두 번째를 받는 중에 출발했다: 그것이 닿아도 다음 것은 시작하지 않는다. 달리는 동안 들어온 친구의 것도
      begin({ ai: [] });
      done[1]!();
      void game.roomRivals.prepare(friends);
      await settle();
      expect(asked).toEqual(ids.slice(0, 2));
      game.showMenu();
      await settle();
      expect(asked).toEqual(ids.slice(0, 3));
      done[2]!();
      await settle();
      expect(asked).toEqual(ids);
      done[3]!();
      await settle();
    } finally {
      vi.mocked(fetchGhostModel).mockImplementation(real);
      await game.roomRivals.prepare([]);
    }
  });

  it('못 받은 친구 차는 판이 끝나고 방이 바뀌면 다시 받는다', async () => {
    const real = vi.mocked(fetchGhostModel).getMockImplementation()!, warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const friends = [{ id: FRIEND, carId: CARS[7]!.id, paint: null }];
    try {
      await game.roomRivals.prepare([]);
      vi.mocked(fetchGhostModel).mockRejectedValueOnce(new Error('끊김'));
      await game.roomRivals.prepare(friends);
      expect(warn).toHaveBeenCalled();
      vi.mocked(fetchGhostModel).mockClear();
      const room = begin({ ai: [] });
      draw(room, -60);
      await vi.waitFor(() => {
        draw(room, -60);
        expect(game.roomRivals.cars[0]!.ghost.root?.visible).toBe(true); // 이 판은 직접 만든 차체로
      });
      void game.roomRivals.prepare(friends);
      expect(fetchGhostModel).not.toHaveBeenCalled();
      game.showMenu();
      await vi.waitFor(() => expect(fetchGhostModel).toHaveBeenCalledTimes(1));
    } finally {
      vi.mocked(fetchGhostModel).mockImplementation(real);
    }
  });

  it('바짝 스쳐도, 겹쳐도, 앞질러도 보너스가 없다: 통과하는 차다', () => {
    const room = begin({ ai: [] });
    const near = vi.spyOn(inside.hud, 'nearMiss'), pass = vi.spyOn(inside.hud, 'overtake'), link = vi.spyOn(inside.hud, 'chainLink');
    const update = vi.spyOn(inside.hud, 'update'), ranks: number[] = [];
    const real = Hud.prototype.update;
    update.mockImplementation(function (this: Hud, ...a) {
      ranks.push(a[3]!.racers[0]!.rank);
      real.apply(this, a);
    });
    play(room, -10, 480);
    for (let k = 0; k < 60; k++) {
      beside(room, k < 30 ? 2.3 : 0, k < 30 ? 5 : -5);
      draw(room, 482 + k * 2);
    }
    // 앞질렀다는 말은 닉네임으로 한 번 한다
    expect(pass.mock.calls).toEqual([['친구1', false]]);
    // 순위를 먼저 그린 뒤에 말한다(HUD는 추월당한 순간 떠 있던 알림을 끈다)
    const at = pass.mock.invocationCallOrder[0]!, drawn = update.mock.invocationCallOrder.findLastIndex((k) => k < at);
    expect(ranks[drawn]).toBe(1);
    expect([near.mock.calls.length, link.mock.calls.length, inside.hudState.slipstream]).toEqual([0, 0, 0]);
  });

  it('부딪히는 방에서 친구를 스치면 부스트가 차고, 찬 만큼 조작 장부에 적힌다', () => {
    const room = begin({ ai: [], bump: true }), near = vi.spyOn(inside.hud, 'nearMiss');
    for (let tick = -10; tick <= 900; tick += 4) {
      draw(room, tick);
      room.hold(0);
    }
    expect(inside.vehicle.speed).toBeGreaterThan(30);
    for (let k = 0; k < 270; k++) {
      const closing = k > 150; // 서 있던 차는 달리기 시작하고도 잠시 통과한다. 단단해지고 2초가 지나야 스친 것으로 친다
      beside(room, 2.6, closing ? 14 - (k - 150) * 0.2 : 14); // 1초에 12m씩 옆을 지나간다
      if (closing) game.room!.world.cars[1]!.setSpeed(inside.vehicle.speed - 12);
      draw(room, 902 + k * 2);
    }
    expect(near).toHaveBeenCalled();
    const boosts = room.sheets.sheets[0]!.lines.filter((l) => l.kind === LINE.boost);
    expect(boosts.length).toBeGreaterThan(0);
    expect(boosts[0]!.value).toBeGreaterThan(5);
  });

  it('부딪히는 방에서 친구를 앞지르면 닉네임으로 한 번 알린다', () => {
    const room = begin({ ai: [], bump: true }), pass = vi.spyOn(inside.hud, 'overtake');
    play(room, -10, 480);
    for (let k = 0; k < 60; k++) {
      beside(room, 5, k < 30 ? 8 : -8);
      draw(room, 482 + k * 2);
    }
    expect(pass.mock.calls).toEqual([['친구1', expect.any(Boolean)]]);
  });

  it('순위표 · 이름표 · 미니맵이 읽을 값을 매 프레임 넘기고, 방을 떠나면 넘기지 않는다', () => {
    const update = vi.spyOn(inside.hud, 'update'), rows = vi.spyOn(inside.hud, 'setStandings');
    const told = (): RoomHudState | undefined => update.mock.lastCall![3];
    const room = begin();
    draw(room, -60);
    const first = told()!, { racers } = first;
    expect(racers.map((r) => r.name)).toEqual(['친구0', '친구1']);
    expect([first.me, first.grid, first.offline, first.car !== undefined]).toEqual([0, true, false, true]);
    for (let tick = 0; tick <= 480; tick += 8) {
      draw(room, tick);
      beside(room, 3, -5);
    }
    draw(room, 482);
    expect(told()!.racers).toBe(racers);
    expect([first.grid, racers[0]!.rank, racers[1]!.rank, inside.hudState.position]).toEqual([false, 1, 2, 1]);
    expect(racers[1]!.gapMs).toBeGreaterThan(0);
    expect(Math.hypot(racers[1]!.x - inside.vehicle.x, racers[1]!.z - inside.vehicle.z)).toBeLessThan(8);
    expect(Math.abs(racers[1]!.forward + 5)).toBeLessThan(3);
    // 후드 시점(C 두 번)에는 내 차가 보이지 않는다
    for (const tick of [484, 486]) {
      press('KeyC');
      draw(room, tick);
    }
    expect(first.car).toBeUndefined();
    press('KeyC');
    draw(room, 488);
    expect(first.car).toBeDefined();
    expect(rows).not.toHaveBeenCalled();
    game.showMenu();
    solo(game.setup);
    inside.frame((clock += 16));
    expect(told()).toBeUndefined();
    expect(document.querySelector('.hud')!.classList.contains('is-room')).toBe(false);
  });
});

describe('Game.startRoom — 키', () => {
  it('R은 판에 부탁하고 카메라가 새 자리에 바로 붙는다. ⌫ · 개발 키는 듣지 않는다', () => {
    const room = begin();
    play(room, -10, 300);
    const session = game.room, car = inside.vehicle;
    const snap = vi.spyOn(ChaseCamera.prototype, 'snap');
    press('KeyR');
    draw(room, 302);
    expect(snap).toHaveBeenCalledTimes(2);
    expect(car.speed).toBeLessThan(5);
    snap.mockClear();
    for (const code of ['Backspace', 'BracketRight', 'KeyT', 'Digit7']) press(code);
    draw(room, 304);
    expect(snap).not.toHaveBeenCalled();
    expect(game.room).toBe(session);
    expect(inside.vehicle).toBe(car);
    expect(game.setup.weather).toBe('clear');
  });

  it('Esc는 되묻고, 한 번 더 누르면 그만두겠다고 알린다. 묻는 동안에도 달린다', () => {
    const room = begin(), quit = vi.fn(), note = vi.spyOn(inside.hud, 'setQuitNote');
    game.onRoomQuit = quit;
    play(room, -10, 60);
    expect(note).toHaveBeenLastCalledWith(undefined);
    press('Escape');
    draw(room, 62);
    expect(note).toHaveBeenLastCalledWith(1);
    draw(room, 122, 1500);
    expect(note).toHaveBeenLastCalledWith(0.5);
    expect([game.room!.ticks, game.racing, quit.mock.calls.length]).toEqual([122, true, 0]);
    press('Escape');
    draw(room, 124);
    expect(quit).toHaveBeenCalledTimes(1);
    game.onRoomQuit = undefined;
  });

  it('묻던 중에 판을 떠나면 되묻던 줄도 걷는다: 다음에 혼자 달리는 레이스에 남지 않게', () => {
    const room = begin(), note = (): Element | null => document.querySelector('.hud-note.is-quit:not([hidden])');
    press('Escape');
    draw(room, 2);
    expect(note()).not.toBeNull();
    game.showMenu();
    expect(note()).toBeNull();
  });

  it('신호등 앞에서도 포기할 수 있다. 달리는 사람이 아니게 되면 묻던 것을 걷고 Esc를 듣지 않는다', () => {
    const quit = vi.fn(), note = vi.spyOn(inside.hud, 'setQuitNote');
    game.onRoomQuit = quit;
    const lights = begin();
    press('Escape');
    draw(lights, -200);
    press('Escape');
    draw(lights, -100, 1000);
    expect(quit).toHaveBeenCalledTimes(1);

    const room = begin();
    draw(room, -200);
    expect(note, '앞 판에서 묻던 것이 새 판으로 넘어오지 않는다').toHaveBeenLastCalledWith(undefined);
    press('Escape');
    draw(room, 2);
    expect(note).toHaveBeenLastCalledWith(1);
    game.room!.stop();
    draw(room, 4);
    expect(note).toHaveBeenLastCalledWith(undefined);
    press('Escape');
    draw(room, 6, 600);
    expect(note).toHaveBeenLastCalledWith(undefined);
    expect(quit).toHaveBeenCalledTimes(1);
    game.onRoomQuit = undefined;
  });

  it('조작 안내는 처음부터 아래 자리고 Esc는 레이스 포기다. 혼자 하는 레이스는 전과 같다', () => {
    const hint = document.querySelector('.ctl-hint')!, big = (): boolean[] => [hint.classList.contains('is-on'), hint.classList.contains('is-big')];
    draw(begin(), -200);
    expect(big()).toEqual([true, false]);
    expect(hint.textContent).toContain('레이스 포기');
    game.showMenu();
    Object.assign(inside, { raceShow: { intro: false, finish: false } });
    solo({ ...game.setup, opponents: 0 });
    inside.frame((clock += 16));
    expect(big()).toEqual([true, true]);
    expect(hint.textContent).not.toContain('레이스 포기');
    Object.assign(inside, { raceShow: { intro: true, finish: true } });
  });
});

describe('Game.startRoom — 창을 떠난 동안', () => {
  const beats = (ticks: number): Promise<void> => vi.waitFor(() => expect(game.room!.ticks).toBe(ticks), { timeout: 5000, interval: 20 });

  it('가리면 그리지 않고 판만 이어 간다. 돌아온 첫 화면은 새 자리에 바로 서고, 그사이의 일을 말하지 않는다', async () => {
    const room = begin({ ai: [] });
    play(room, -10, 240);
    inside.chain.add('drift', 100);
    const from = { x: inside.vehicle.x, z: inside.vehicle.z };
    const drawn = vi.spyOn(inside.pipeline, 'render'), snap = vi.spyOn(ChaseCamera.prototype, 'snap');
    const link = vi.spyOn(inside.hud, 'chainLink'), lap = vi.spyOn(inside.hud, 'notify');
    drawn.mockClear();
    game.setPresence('hidden');
    for (let tick = 268; tick <= 800; tick += 28) {
      room.now = room.race.goAt + tick * TICK + 0.01;
      await beats(tick);
    }
    expect(Math.hypot(inside.vehicle.x - from.x, inside.vehicle.z - from.z)).toBeGreaterThan(50);
    expect([drawn.mock.calls.length, snap.mock.calls.length]).toEqual([0, 0]);

    game.setPresence('here');
    draw(room, 802);
    expect(snap).toHaveBeenCalled();
    expect(inside.chain.active, '이어 가던 보너스의 여유도 흘렀다').toBe(false);
    expect([link.mock.calls.length, lap.mock.calls.length]).toEqual([0, 0]);
    snap.mockClear();
    draw(room, 804);
    expect(snap, '돌아온 첫 화면만').not.toHaveBeenCalled();
    room.now = room.race.goAt + 900 * TICK;
    await new Promise((ok) => setTimeout(ok, 400));
    expect(game.room!.ticks, '돌아오면 박자가 멎는다').toBe(804);
  });

  it('가린 채 판이 시작돼도 이어 가고, 판이 끝나면 멎는다', async () => {
    game.setPresence('hidden');
    const room = begin({ ai: [] }), session = game.room!;
    room.now = room.race.goAt + 40 * TICK + 0.01;
    await beats(40);
    game.showMenu();
    room.now += 40 * TICK;
    await new Promise((ok) => setTimeout(ok, 400));
    expect(session.ticks).toBe(40);
    game.setPresence('here');
  });

  it('그래픽 장치가 멈춰도(halt) 판은 이어 간다: 친구들이 달리고 있어 멈출 수 없다. 창 앞에 있어도 그리지 않는다', async () => {
    const room = begin({ ai: [] });
    draw(room, 10);
    try {
      game.halt();
      game.setPresence('here');
      room.now = room.race.goAt + 60 * TICK + 0.01;
      await beats(60);
      expect(game.racing).toBe(false);
    } finally {
      game.halted = false; // 게임 하나를 나눠 쓴다
      game.setPresence('here');
    }
  });

  it('방의 판은 창을 떠나기만 해도 소리를 끄고 돌아오면 켠다. 혼자 할 때는 탭을 가렸을 때만. 설정에서 바꾼 크기도 돌아온 뒤에 들린다', () => {
    const setVolume = vi.fn();
    Object.assign(inside, { audio: { setVolume, resume: vi.fn(), suspend: vi.fn() } });
    const heard = (): number => setVolume.mock.lastCall![0] as number;
    try {
      game.setVolume(0.8);
      game.setPresence('away');
      expect(heard(), '혼자 하는 레이스는 일시정지가 끈다').toBe(0.8);
      begin();
      expect(heard()).toBe(0);
      game.setVolume(0.5);
      expect(heard()).toBe(0);
      game.setPresence('here');
      expect(heard()).toBe(0.5);
      game.setPresence('hidden');
      expect(heard()).toBe(0);
      game.showMenu();
      expect(heard(), '가린 탭은 방을 나와도 조용하다').toBe(0);
      game.setPresence('here');
      expect(heard()).toBe(0.5);
    } finally {
      Object.assign(inside, { audio: undefined });
      game.setPresence('here');
    }
  });

  it('떠나면 묻던 포기를 걷는다', () => {
    const room = begin(), note = vi.spyOn(inside.hud, 'setQuitNote');
    press('Escape');
    draw(room, 2);
    expect(note).toHaveBeenLastCalledWith(1);
    game.setPresence('away');
    game.setPresence('here');
    draw(room, 4);
    expect(note).toHaveBeenLastCalledWith(undefined);
  });
});

describe('Game.startRoom — 창을 떠나 있다 돌아온 프레임', () => {
  it('앞 화면과의 거리만큼 번지지 않는다: 카메라 번짐이 앞 자리를 잊는다', () => {
    const blur = fakeBlur(), room = begin();
    play(room, -10, 240);
    blur.resetHistory.mockClear();
    draw(room, 242);
    expect(blur.resetHistory).not.toHaveBeenCalled();
    draw(room, 242 + 600);
    expect(blur.resetHistory).toHaveBeenCalledTimes(1);
  });

  it('카메라가 새 자리에 바로 붙고, 그사이의 흔들림 · 충돌음 · 불꽃 · 타이어 자국을 내지 않는다', () => {
    const room = begin();
    play(room, -10, 240);
    // 떠나기 앞뒤로 줄곧 미끄러진다
    const { skids } = inside.fx, add = skids.add.bind(skids);
    skids.add = (wheel, _sliding, ...at) => add(wheel, true, ...at);
    play(room, 242, 250);
    const from = { x: inside.vehicle.x, z: inside.vehicle.z };
    const sparks = vi.spyOn(inside.fx, 'update'), snap = vi.spyOn(ChaseCamera.prototype, 'snap');
    inside.shake = 1;
    draw(room, 250 + 600);
    expect(snap).toHaveBeenCalled(); // 붙이지 않으면 옛 방향에서 천천히 돌아온다
    const { vehicle: car, camera: { position: eye } } = inside;
    expect(Math.hypot(car.x - from.x, car.z - from.z)).toBeGreaterThan(50);
    expect(Math.hypot(car.x - eye.x, car.z - eye.z)).toBeLessThan(12);
    expect(inside.shake).toBeLessThan(0.01);
    expect(inside.impact).toBe(0);
    expect(sparks.mock.lastCall![3]).toBeNull();
    play(room, 852, 860);
    const { pos } = skids, longest = Math.max(...Array.from({ length: 200 }, (_, i) => Math.hypot(pos[i * 12]! - pos[i * 12 + 6]!, pos[i * 12 + 2]! - pos[i * 12 + 8]!)));
    expect(longest).toBeGreaterThan(0.1);
    expect(longest).toBeLessThan(20);
    skids.add = add;
  });

  it('조금 밀린 프레임(30틱까지)은 그대로 이어 달린다: 이어 가던 보너스도 카메라도 끊기지 않는다', () => {
    const room = begin({ ai: [] });
    play(room, -10, 240);
    inside.chain.add('drift', 100);
    const snap = vi.spyOn(ChaseCamera.prototype, 'snap');
    draw(room, 270);
    expect(snap).not.toHaveBeenCalled();
    expect(inside.chain.active).toBe(true);
    // 떠나 있는 동안에는 이어 갈 여유도 흐르고, 그사이의 점수 · 추월은 말하지 않는다
    const link = vi.spyOn(inside.hud, 'chainLink'), pass = vi.spyOn(inside.hud, 'overtake');
    vi.spyOn(game.room!.drift, 'update').mockReturnValueOnce(100);
    game.room!.order.update = () => void game.room!.order.passed.splice(0, 1, 1);
    draw(room, 270 + 1200);
    expect(inside.chain.active).toBe(false);
    expect([link.mock.calls.length, pass.mock.calls.length]).toEqual([0, 0]);
    draw(room, 270 + 1202);
    expect(pass).toHaveBeenCalledTimes(1);
  });

  it('GO를 놓치고 돌아오면 GO 글자도 출발 소리도 없다. 제때 출발하면 둘 다 있다', () => {
    const cue = vi.mocked(launchCue).mockImplementation(() => {});
    vi.spyOn(inside, 'feelAudio').mockImplementation(() => {});
    /** 신호등 앞에 섰다가 그 틱에 돌아온다. 소리는 그 두 프레임만 켠다. */
    const start = (tick: number): [go: boolean, sounds: number] => {
      cue.mockClear();
      const room = begin();
      Object.assign(inside, { audio: new Proxy({}, { get: () => () => {} }), driftVoice: { update() {} } });
      try {
        draw(room, -200);
        expect(shown('.hud-lights')).toBe(true);
        draw(room, tick);
      } finally {
        Object.assign(inside, { audio: undefined, driftVoice: undefined });
      }
      return [shown('.hud-lights__go'), cue.mock.calls.length];
    };
    expect(start(600)).toEqual([false, 0]);
    expect(start(1)).toEqual([true, 1]);
  });

  it('30초 넘게 지나 돌아오면 멈춘 사람이다: 신호등 앞에 서 있지 않고, 달리는 중도 아니다', () => {
    const room = begin();
    draw(room, -200);
    expect(game.racing).toBe(true);
    for (let k = 0; k < 3; k++) draw(room, 5000 + k * 2);
    expect(game.room!.status).toBe('stopped');
    expect([game.racing, game.underway, shown('.hud-lights'), shown('.hud-lights__go')]).toEqual([false, false, false, false]);
    expect(document.documentElement.dataset.phase).toBe('results');
  });

  it('30초 넘게 지난 것은 그만둔 것과 같다. 가린 채로 깨어나도, 결승한 뒤면 아니다', async () => {
    const quit = vi.fn();
    game.onRoomQuit = quit;
    const room = begin();
    draw(room, 2);
    draw(room, 5000);
    expect(quit).toHaveBeenCalledTimes(1);

    const other = begin();
    draw(other, 2);
    game.setPresence('hidden');
    other.now = other.race.goAt + 5000 * TICK;
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(2));
    game.setPresence('here');

    const done = begin();
    draw(done, 2);
    cross();
    draw(done, 5000);
    expect(quit).toHaveBeenCalledTimes(2);
    game.onRoomQuit = undefined;
  });
});

describe('출발 신호음 — 신호등과 같은 화면에서 난다', () => {
  /** 울린 것(1~5 = 그 등, 'go' = 출발)과 그때 켜져 있던 등의 수. */
  let heard: (number | 'go')[], lamps: number[], rest: ReturnType<typeof vi.fn<() => void>>;
  const lit = (): number => document.querySelectorAll('.hud-lights__lamp.is-on').length;
  beforeEach(() => {
    [heard, lamps, rest] = [[], [], vi.fn<() => void>()];
    vi.mocked(launchCue).mockImplementation(() => {});
    vi.spyOn(inside, 'feelAudio').mockImplementation(() => {});
    vi.spyOn(inside, 'requestEngineVoice').mockImplementation(() => {});
    const startVoice = {
      light: (n: number) => {
        heard.push(n);
        lamps.push(lit());
      },
      go: () => heard.push('go'),
      rest,
    };
    Object.assign(inside, { audio: new Proxy({}, { get: () => () => {} }), driftVoice: { update() {}, chime() {} }, startVoice });
  });
  afterEach(() => {
    Object.assign(inside, { audio: undefined, driftVoice: undefined, startVoice: undefined });
    game.ghosts = undefined;
  });
  /** 혼자 하는 판을 신호가 꺼질 때까지 그린다(주소가 8배속이라 한 장이 0.128초). */
  const run = (): void => {
    for (let k = 0; k < 400 && !heard.includes('go'); k++) inside.frame((clock += 16));
    for (let k = 0; k < 10; k++) inside.frame((clock += 16));
  };

  it('친구 방: 등이 하나 켜질 때마다 한 번, 모두 꺼질 때 한 번', () => {
    const room = begin();
    for (let tick = -720; tick <= 24; tick += 12) draw(room, tick, 100);
    expect(heard).toEqual([1, 2, 3, 4, 5, 'go']);
    expect(lamps).toEqual([1, 2, 3, 4, 5]);
  });

  it('친구 방: 창을 떠난 사이에 켜진 등은 돌아와도 울리지 않고, 그다음부터 울린다', () => {
    const room = begin();
    for (let tick = -720; tick < -200 && heard.length < 2; tick += 12) draw(room, tick, 100);
    draw(room, -90, 3000);
    expect(heard).toEqual([1, 2]);
    for (let tick = -84; tick <= 24; tick += 12) draw(room, tick, 100);
    expect(heard).toEqual([1, 2, 'go']);
  });

  it('싱글 레이스: 출발 전 영상에서는 조용하고, 신호등이 시작되면 다섯 번과 출발이다', () => {
    solo({ ...game.setup, opponents: 0, kind: 'race' });
    run();
    expect(heard).toEqual([1, 2, 3, 4, 5, 'go']);
  });

  it('기록 도전: 신호등 도중에 다시 시작하면 남은 소리를 거두고 첫 등부터 다시 울린다', () => {
    const store = testGhosts(null);
    game.ghosts = () => store;
    solo({ ...game.setup, opponents: 0, kind: 'challenge' });
    for (let k = 0; k < 400 && heard.length < 3; k++) inside.frame((clock += 16));
    expect(heard).toEqual([1, 2, 3]);
    rest.mockClear();
    press('Backspace');
    run();
    expect(rest).toHaveBeenCalledTimes(1);
    expect(heard).toEqual([1, 2, 3, 1, 2, 3, 4, 5, 'go']);
  });
});

describe('Game.startRoom — 끝과 되풀이', () => {
  it('결승하면 방에 알리고 멈춤도 느린 화면도 없이 계속 간다. 레이스 결과표도 저장으로 가는 길도 없다', { timeout: 120_000 }, () => {
    const finished = vi.fn();
    game.onRaceFinished = finished;
    const room = begin({ ai: [] });
    draw(room, 0);
    for (let tick = 0; tick < 120 * 120 && game.room!.ms === null; tick += 24) draw(room, tick);
    const { ticks } = game.room!;
    play(room, ticks + 2, ticks + 240);
    expect(room.sent.map((m) => m.t)).toContain('finish'); // 되감아도 달라지지 않게 된 뒤에 알린다
    expect(game.room!.ticks).toBe(ticks + 240);
    expect(inside.show.simScale).toBe(1);
    expect(finished).not.toHaveBeenCalled();
    expect(document.querySelector('.res:not([hidden])')).toBeNull();
    expect(game.racing).toBe(false);
    game.onRaceFinished = undefined;
  });

  it('친구가 먼저 들어오면 종료 시계가 뜨고, 마감에 내 차는 멈춰 TIME UP을 보인 뒤 결과표로 넘어간다', () => {
    const room = begin();
    play(room, -10, 100);
    expect(shown('.hud-clock')).toBe(false);
    room.friendIn(100, 1300);
    draw(room, 102);
    expect(shown('.hud-clock')).toBe(true);
    expect(text('.hud-clock')).toBe('종료까지0:10');
    expect([shown('.hud-results.is-room'), captioned()]).toEqual([false, false]);
    for (let tick = 110; tick <= 1300; tick += 10) draw(room, tick);
    expect([game.room!.status, game.racing]).toEqual(['stopped', false]);
    expect(document.querySelector('.hud')!.classList.contains('is-cinema')).toBe(true);
    expect(text('.cine-cap')).toBe('TIME UP완주하지 못했습니다.');
    expect(inside.show.simScale).toBe(1);
    play(room, 1302, 1302 + 2.4 * 120);
    expect([captioned(), shown('.hud-results.is-room')]).toEqual([true, false]);
    play(room, 1600, 1640);
    expect(room.sent.map((m) => m.t)).toContain('stop');
    expect([captioned(), shown('.hud-results.is-room')]).toEqual([false, true]);
    expect(names()).toEqual(['친구1', ...ais(), '친구0']); // 사람도 AI도 달리는 줄 아래로 완주 못 한 줄이 선다
  });

  it('들어온 순간은 회전 카메라와 카드, 그 뒤로는 들어오는 대로 채워지는 결과표다', () => {
    const room = begin({ ai: [] });
    play(room, -10, 240);
    cross();
    draw(room, 242);
    expect(text('.cine-cap')).toContain('FINISH'); // 친구의 소식이 아직 오지 않아 순위를 말하지 않는다
    draw(room, 244);
    const ahead = inside.camera.position.clone().sub(inside.carView.model.root.position), { yaw } = inside.vehicle;
    expect(ahead.length()).toBeLessThan(8);
    expect(ahead.x * Math.sin(yaw) + ahead.z * Math.cos(yaw), '내 차를 앞에서 본다').toBeGreaterThan(3);
    play(room, 246, 620);
    expect(room.sent.map((m) => m.t)).toContain('finish');
    expect(shown('.hud-results.is-room')).toBe(true);
    expect(names()).toEqual(['친구0', '친구1']);
    const row = document.querySelector('.hud-results.is-room .hud-results__row')!;
    room.friendIn(620, 5000);
    draw(room, 622);
    expect(shown('.hud-clock'), '내가 들어온 뒤에 정해진 마감은 결과표에만 있다').toBe(false);
    expect(document.querySelector('.hud-results.is-room .hud-results__row')).toBe(row); // 다시 그리지 않는다
    expect(document.querySelectorAll('.hud-results__row:not(.is-running)').length).toBe(2);
  });

  it('조작 안내가 걷힌 뒤(내 판이 끝났다) 누른 H는 다음 판의 안내를 켜 두지 않는다', () => {
    const h = (): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyH' }));
    const manual = (): boolean | null => (game as unknown as { hintManual: boolean | null }).hintManual;
    const room = begin({ ai: [] }), was = manual();
    play(room, -10, 240);
    cross();
    play(room, 242, 260);
    h();
    expect(manual()).toBe(was);
  });

  it('결과를 보다가 Enter를 누르면 먼저 나간다. 닫히기 전에는 듣지 않고, 방이 다음으로 넘어가도 떠날 때까지 결과표가 남는다', () => {
    const room = begin({ ai: [] }), quit = vi.fn();
    game.onRoomQuit = quit;
    play(room, -10, 240);
    cross();
    play(room, 242, 620);
    press('Enter');
    draw(room, 622);
    expect(quit).not.toHaveBeenCalled();
    room.friendIn(620, 5000);
    room.close(624, 960);
    draw(room, 626);
    expect(text('.hud-results.is-room .hud-results__foot')).toContain('8초 뒤 대기실로 돌아갑니다.');
    press('Enter');
    draw(room, 628);
    expect(quit).toHaveBeenCalledTimes(1);
    room.change({ phase: 'lobby', race: null, results: null, resultsUntil: null });
    play(room, 630, 650);
    expect([shown('.hud-results.is-room'), names()]).toEqual([true, ['친구0', '친구1']]);
    game.showMenu();
    expect([shown('.hud-results.is-room'), captioned(), document.querySelector('.hud')!.classList.contains('is-cinema')]).toEqual([false, false, false]);
    game.onRoomQuit = undefined;
  });

  it('결과를 다 보일 때가 지났는데 방이 데려가지 않으면 스스로 돌아간다', () => {
    const room = begin({ ai: [] }), quit = vi.fn();
    game.onRoomQuit = quit;
    play(room, -10, 240);
    cross();
    draw(room, 242);
    room.friendIn(242, 5000);
    room.close(242, 960);
    for (let tick = 250; tick <= 242 + 960 + 100; tick += 10) draw(room, tick);
    expect(quit).not.toHaveBeenCalled();
    for (let tick = 1310; tick <= 1340; tick += 10) draw(room, tick);
    expect(quit).toHaveBeenCalled();
    game.onRoomQuit = undefined;
  });

  it('창을 떠난 사이에 끝났으면 돌아온 첫 화면이 결과표다. 지나간 번쩍임도 카드도 없다', () => {
    const room = begin({ ai: [] });
    play(room, -10, 240);
    cross();
    draw(room, 1200, 8000);
    expect([shown('.hud-results.is-room'), captioned()]).toEqual([true, false]);
    expect(document.querySelector('.hud')!.classList.contains('is-cinema')).toBe(true);
  });

  it('다음 판은 깨끗하게 시작한다: 종료 시계 · 결과표 · 카드가 넘어오지 않는다. 혼자 하는 레이스도 그렇다', () => {
    const room = begin({ ai: [] });
    play(room, -10, 100);
    room.friendIn(100, 1300);
    draw(room, 102);
    cross();
    play(room, 104, 500);
    expect([shown('.hud-clock'), shown('.hud-results.is-room')]).toEqual([true, true]);
    draw(begin({ ai: [] }), -100);
    const clean = (): boolean[] => [shown('.hud-clock'), shown('.hud-results.is-room'), captioned(), document.querySelector('.hud')!.classList.contains('is-cinema')];
    expect(clean()).toEqual([false, false, false, false]);
    const again = begin({ ai: [] });
    play(again, -10, 100);
    again.friendIn(100, 1300);
    draw(again, 102);
    solo({ ...game.setup, laps: 1, opponents: 0 });
    inside.frame((clock += 16));
    expect(clean()).toEqual([false, false, false, false]);
  });

  it('메뉴로 돌아가면 판을 놓고 가득 찬 레이스 그리드로 돌아온다(신호등에서 떠나도)', () => {
    const room = begin({ ai: [0, 1, 2, 3, 4, 5, 6] });
    const { x, z } = inside.vehicle;
    draw(room, -100);
    game.showMenu();
    expect([game.room, room.hearers.size, inside.rivals.list.length]).toEqual([undefined, 0, 7]);
    expect(Math.hypot(inside.vehicle.x - x, inside.vehicle.z - z)).toBeGreaterThan(5);
    solo({ ...game.setup, laps: 1, opponents: 3 });
    expect(game.raceKind).toBe('race');
    inside.frame((clock += 16));
    expect((game as unknown as { racePack: { cars: unknown[] } }).racePack.cars.length).toBe(4);
  });

  it('방에서 달리고 나온 뒤의 혼자 하는 레이스는 방에 간 적이 없는 레이스와 기록까지 같다', { timeout: 240_000 }, () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // 신호등이 꺼지는 때
    const finished = vi.fn<NonNullable<Game['onRaceFinished']>>(), before = game.onRaceFinished;
    const setup = { ...game.setup, laps: 1, opponents: 7 };
    game.onRaceFinished = finished;
    /** 자동 주행으로 한 바퀴. */
    const lap = (): unknown => {
      finished.mockClear();
      solo(setup);
      for (let k = 0; k < 400 && finished.mock.calls.length === 0; k++) inside.frame((clock += 100));
      const { x, z, yaw, speed, nitro } = inside.vehicle;
      return { summary: finished.mock.calls[0], mine: [x, z, yaw, speed, nitro], ais: inside.rivals.list.map(({ vehicle: v }) => [v.x, v.z, v.yaw, v.speed]) };
    };
    const fresh = lap();
    expect(finished).toHaveBeenCalledOnce();
    game.showMenu();
    const room = begin({ ai: [0, 1, 2], weather: 'snow', carId: CARS[5]!.id });
    play(room, -10, 600);
    room.friendIn(600, 1300);
    draw(room, 602);
    cross();
    play(room, 604, 700);
    game.showMenu();
    expect(lap()).toEqual(fresh);
    game.onRaceFinished = before;
  });

  it('여섯 판을 되풀이해도 장면을 다시 짓지 않고, 화면 자원 · 듣는 곳이 늘지 않는다', { timeout: 300_000 }, async () => {
    const { info } = inside.renderer, scene = inside.trackScene;
    const count = (): object => ({ geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs!.length, kids: inside.scene.children.length });
    const seen: object[] = [], rooms: Room[] = [];
    await game.roomRivals.prepare([{ id: FRIEND, carId: CARS[7]!.id, paint: null }]);
    for (let k = 0; k < 6; k++) {
      const room = begin();
      rooms.push(room);
      for (const tick of [-200, -60, 2, 60, 120]) paint(room, tick);
      paint(room, 1200); // 창을 떠났다 돌아온다
      paint(room, 1202);
      seen.push(count());
      if (k % 2) game.showMenu(); // 대기실로 돌아왔다가, 또는 곧바로 다음 판으로
    }
    expect(inside.trackScene).toBe(scene);
    expect(seen.slice(2)).toEqual(Array(4).fill(seen[1]));
    expect(rooms.map((r) => r.hearers.size)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('30초치를 한꺼번에 따라잡는 데 걸리는 시간', { timeout: 120_000 }, () => {
    const took: string[] = [];
    for (const ai of [6, 6, 6, 1]) {
      const room = begin({ ai: Array.from({ length: ai }, (_, i) => i), laps: 3 });
      play(room, -20, 120);
      const t0 = performance.now();
      draw(room, 120 + 3590);
      const whole = performance.now() - t0;
      expect(game.room!.ticks).toBe(3710);
      const t1 = performance.now();
      draw(room, 3712);
      took.push(`AI ${ai}대 ${whole.toFixed(0)}ms(보통 프레임 ${(performance.now() - t1).toFixed(0)}ms)`);
    }
    console.info(`따라잡기 30초: ${took.join(' · ')}`);
  });
});
