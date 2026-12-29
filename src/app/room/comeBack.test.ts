import { Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import type { LinkState } from '../../online/room/client';
import { roomWorld, type Person } from '../../online/room/clientWorld';
import type { RaceView } from '../../online/room/protocol';
import { CONFIG, MIN, SEC } from '../../online/room/roomTestKit';
import { LIFE_MS, RESULTS_MS } from '../../online/room/state';
import { buildRacingLine, RIVAL_LINE } from '../../sim/ai/racingLine';
import { keyDrive } from '../../sim/room/keyDrive';
import { SIM_STEP } from '../../sim/step';
import { buildTrack } from '../../sim/track/track';
import { calibrate } from '../../sim/vehicle/calibrate';
import { emptyInput } from '../../sim/vehicle/types';
import { Vehicle } from '../../sim/vehicle/vehicle';
import { Rivals } from '../Rivals';
import { raceGone } from './raceGone';
import { roomFinish } from './roomFinish';
import { RoomSession, type RoomFrame } from './roomSession';

/**
 * 끊김과 다시 잇기를 처음부터 끝까지: 진짜 방에 이은 PC마다 게임의 판(RoomSession)을 돌린다. 가짜는 인터넷과 시계와 운전하는 사람뿐이다.
 * 언제 얼마 만에 이어지는지는 client 쪽 시험의 일이고, 여기서는 달리던 판과 결과가 어떻게 되는지를 본다.
 */

vi.mock('../../render/car/modelCar', async (orig) => ({
  ...(await orig<typeof import('../../render/car/modelCar')>()),
  loadCarTemplate: () => new Promise(() => {}),
}));
vi.setConfig({ testTimeout: 60_000 });

const track = buildTrack(COAST_CIRCUIT.layout), line = buildRacingLine(track, RIVAL_LINE);
const HOST = 1, ME = 2, FRAME = 1000 / 30;

/** 게임 하나: 출발 소식을 들으면 달리고, 앱처럼 방이 그 판을 떠났거나 너무 밀렸으면 접는다. */
class Game {
  readonly person: Person;
  run: RoomSession | undefined;
  /** 판을 접은 때의 연결. */
  left: LinkState | undefined;
  private readonly pace: number;
  private last: RoomFrame | undefined;

  constructor(person: Person, pace: number) {
    this.person = person;
    this.pace = pace;
    person.client.on((news) => {
      if (news.t === 'go') this.go(news.race);
    });
    person.client.subscribe((state) => {
      if (this.run && raceGone({ ...state, code: null } as never, this.run.goAt)) this.fold();
    });
  }

  private fold(): void {
    this.run!.stop();
    this.run = undefined;
    this.left = this.person.client.state().link;
  }

  private go(race: RaceView): void {
    const car = new Vehicle(calibrate(CARS[0]!)), drive = keyDrive(track, 1, { corner: this.pace });
    this.run = new RoomSession(race, {
      client: this.person.client, track, startS: COAST_CIRCUIT.startS, gripScale: 1, assists: 0, car, ai: new Rivals(new Scene(), track, line),
      drive: (car, tick, input) => void (this.away || drive(car, tick, input)),
    });
  }

  /** Enter로 먼저 나간다(앱의 leaveRoomRace). */
  leave(): void {
    expect(this.screen!.canLeave).toBe(true);
    this.fold();
  }

  frame(): void {
    if (!this.run || this.person.asleep()) return;
    this.last = this.run.update(emptyInput());
    if (this.last.lost) this.fold();
  }

  /** 밀린 틱을 도는 중이다: 운전하는 사람이 없던 사이라 핸들을 놓는다. */
  private get away(): boolean {
    return this.last?.idle ?? false;
  }

  /** 결승 · 결과 화면에 띄울 것. */
  get screen() {
    return this.run && roomFinish(this.run);
  }
  /** 결과표의 줄: 순위와 이름. */
  get rows(): string[] | undefined {
    return this.screen?.board?.rows.map((r) => `${r.rank ?? '-'} ${r.name}`);
  }
}

/**
 * 한 바퀴를 둘이 달린다. 방장이 조금 느리다(둘 다 벽에 거의 닿지 않는 빠르기다: 더 빨리 들어가는 쪽은 벽에 밀린 만큼 느려져 차례가 뒤집힌다).
 * 시각은 GO부터 센 초. 서로 지나가는 방이다: 끊겨도 내 기록이 그대로인지 견준다.
 */
async function race(paces: readonly [number, number] = [0.6, 0.7]) {
  const w = roomWorld(undefined, { ...CONFIG, laps: 1, bump: false });
  const host = new Game(await w.enter(HOST), paces[0]), me = new Game(await w.enter(ME), paces[1]), games = [host, me];
  const pass = async (ms: number): Promise<void> => {
    for (const end = w.now() + ms; w.now() < end - 1e-6;) {
      await w.pass(Math.min(FRAME, end - w.now()));
      for (const g of games) g.frame();
    }
  };
  me.person.client.send({ t: 'ready', on: true });
  await pass(200);
  host.person.client.send({ t: 'start', without: [] });
  await pass(200);
  const { goAt } = me.run!, r = {
    w, host, me, games, pass, goAt,
    at: (sec: number): Promise<void> => pass(goAt + sec * SEC - w.now()),
    /** 그렇게 될 때까지(길어야 2분). */
    async until(done: () => boolean): Promise<void> {
      for (let k = 0; k < 120 * 30 && !done(); k++) await pass(FRAME);
      expect(done()).toBe(true);
    },
    results: () => host.person.room().results?.map(({ id, rank, ms }) => ({ id, rank, ms })),
  };
  return r;
}
type Race = Awaited<ReturnType<typeof race>>;

/** 아무 일도 없었을 때의 기록(ms). */
const calm = race().then(async (r) => {
  await r.until(() => r.results() !== undefined);
  return Object.fromEntries(r.results()!.map(({ id, ms }) => [id, ms!])) as Record<number, number>;
});

/** 판이 닫힌 뒤: 두 화면의 결과표가 방의 결과와 같다. */
async function sameResults(r: Race): Promise<void> {
  await r.until(() => r.results() !== undefined);
  await r.pass(3 * SEC);
  const rows = r.results()!.map(({ id, rank, ms }) => `${ms === null ? '-' : rank} p${id}`);
  expect(r.host.rows).toEqual(rows);
  expect(r.me.rows).toEqual(rows);
}

describe('레이스 중에 끊겼다', () => {
  it.each([['5초', 5, 'down'], ['40초', 40, 'down'], ['40초(회선만 멎음)', 40, 'stuck']] as const)('%s: 내 차는 그대로 달리고, 이어지면 친구가 다시 나를 보고, 기록은 끊기지 않은 것과 같다', async (_name, sec, how) => {
    const r = await race(), { [ME]: mine } = await calm;
    await r.at(12);
    r.me.person.net(how);
    await r.at(12 + sec - 0.1);
    expect(r.me.run!.ticks * SIM_STEP).toBeCloseTo(11.9 + sec, 1);
    expect(r.me.run!.status).toBe('driving');
    const { log } = r.host.run!.runners[1]!;
    if (how === 'down') expect(log.lastTick * SIM_STEP).toBeLessThan(12.1);
    r.me.person.net('ok');
    await r.pass(13 * SEC);
    expect(r.me.person.client.state().link).toStrictEqual({ at: 'on' });
    expect(log.lastTick * SIM_STEP).toBeGreaterThan(12 + sec + 12);
    await r.until(() => r.me.run!.ms !== null);
    expect(r.me.run!.ms).toBeCloseTo(mine!, 3);
    await sameResults(r);
    expect(r.results()![0]).toEqual({ id: ME, rank: 1, ms: r.me.run!.ms });
  });

  it('끊긴 동안 결승했다: 받기 전에는 순위를 비우고, 이어지면 다시 보내 1등이 된다', async () => {
    const r = await race(), { [ME]: mine } = await calm;
    await r.at(mine! / SEC - 3);
    r.me.person.net('down');
    await r.until(() => r.me.run!.ms !== null);
    await r.pass(100);
    expect(r.me.screen!.card).toMatchObject({ word: 'FINISH', place: undefined });
    expect(r.host.person.room().race!.runners[1]!.ms).toBeNull();
    r.me.person.net('ok');
    await r.pass(2.5 * SEC);
    expect(r.me.screen!.board).toMatchObject({ place: 1 });
    await sameResults(r);
    expect(r.results()).toMatchObject([{ id: ME, rank: 1, ms: r.me.run!.ms }, { id: HOST, rank: 2 }]);
  });

  it.each([['카드에서', 100], ['결과표에서', 6000]] as const)('끊긴 채 결승한 사람은 %s 먼저 나갈 수 있고, 나간 뒤에 이어져도 결승이 방에 닿는다', async (_name, wait) => {
    const r = await race([0.7, 0.97]), { [ME]: mine } = await calm;
    await r.at(mine! / SEC - 3);
    r.me.person.net('down');
    await r.until(() => r.me.run!.ms !== null);
    const { ms } = r.me.run!;
    await r.pass(wait);
    r.me.leave();
    await r.pass(500);
    expect(r.host.person.room().race!.runners[1]!.ms).toBeNull();
    r.me.person.net('ok');
    await r.until(() => r.results() !== undefined);
    expect(r.results()![0]).toEqual({ id: ME, rank: 1, ms });
  });

  it('결과를 보다 끊겼으면 다 보인 때에 스스로 돌아가고, 이어져 있으면 방이 데려간다', async () => {
    const r = await race();
    await r.until(() => r.results() !== undefined);
    await r.pass(3 * SEC);
    r.me.person.net('down');
    await r.pass(RESULTS_MS - 3 * SEC - 200);
    expect([r.me.screen!.over, r.me.screen!.canLeave, r.host.screen!.over]).toEqual([false, true, false]);
    await r.pass(400);
    expect(r.me.screen!.over).toBe(true);
    expect([r.host.run, r.host.left]).toEqual([undefined, { at: 'on' }]);
  });
});

describe('달리다 노트북이 14.6초 잠들었다', () => {
  it.each([['소켓이 살아 있다', 'ok'], ['소켓이 죽었다', 'stuck']] as const)('%s: 시각을 다시 잰 뒤에 결승을 알려, 잔 시간이 기록에서 빠지지 않는다', async (_name, net) => {
    const r = await race(), { [ME]: mine } = await calm, { me } = r;
    await r.at(mine! / SEC - 8);
    me.person.net(net);
    me.person.sleep();
    await r.pass(14_600);
    me.person.wake();
    me.person.net('ok');
    await r.until(() => me.run!.ms !== null);
    expect(me.run!.ms).toBeGreaterThan(mine! + 4 * SEC); // 잔 동안 차는 굴러가기만 했다. 옛 시각으로 이어 달리면 자지 않은 기록이 나온다
    await sameResults(r);
  });

  it('깨어 보니 판이 끝나 결과를 보이는 중이다: 「완주 못 함」으로 멈추고 결과표를 본다', async () => {
    const r = await race([0.97, 0.9]), { me } = r;
    await r.at(20);
    me.person.net('stuck');
    me.person.sleep();
    await r.until(() => r.results() !== undefined);
    // 방은 달리다 끊긴 사람을 15초만 기다린다: 방장이 들어오자마자 닫혔다. 여기서 깬다
    me.person.wake();
    me.person.net('ok');
    await r.until(() => me.run?.current?.phase === 'results');
    await r.pass(500); // 카드 없이 바로 결과표다: 멈춘 지 오래다
    expect(me.run!.status).toBe('stopped');
    expect(me.rows).toEqual(['1 p1', '- p2']);
  });

  it.each([['끊긴 채', 'down'], ['회선만 멎은 채', 'stuck']] as const)('결과를 보다 잠들었다 %s 깼다: 시각이 서 있어도 스스로 돌아간다', async (_name, net) => {
    const r = await race(), { me } = r;
    await r.until(() => r.results() !== undefined);
    await r.pass(2 * SEC);
    me.person.net(net);
    me.person.sleep();
    await r.pass(30 * SEC);
    me.person.wake();
    await r.pass(6 * SEC); // 회선만 멎었으면 답을 기다려 보고 안다
    expect(me.screen!.over).toBe(true);
  });

  it('깨어 보니 대기실로 돌아가 있다: 판을 접고 대기실로 간다', async () => {
    const r = await race([0.97, 0.9]), { me } = r;
    await r.at(20);
    me.person.net('stuck');
    me.person.sleep();
    await r.pass(150 * SEC);
    me.person.wake();
    me.person.net('ok');
    await r.pass(20 * SEC);
    expect([me.run, me.left]).toEqual([undefined, { at: 'on' }]);
    expect(me.person.room().phase).toBe('lobby');
  });

  it('30초 넘게 자고 깼는데 판이 아직 돌고 있으면 그 판은 「완주 못 함」이다', async () => {
    const r = await race([0.6, 0.97]), { me } = r;
    await r.at(20);
    me.person.net('stuck');
    me.person.sleep();
    await r.pass(35 * SEC);
    me.person.wake();
    me.person.net('ok');
    await r.until(() => me.run === undefined);
    await r.pass(SEC);
    expect(me.left).toStrictEqual({ at: 'on' });
    expect(r.host.person.room()).toMatchObject({ phase: 'race', race: { runners: [{ out: false }, { ms: null, out: true }] } });
  });
});

describe('창이 바뀌었다', () => {
  it('방장이 달리다 새로 고치면 그 판은 「완주 못 함」이고, 같은 방에 방장으로 남는다', async () => {
    const r = await race();
    await r.at(20);
    r.host.person.shut();
    await r.pass(2 * SEC);
    const again = new Game(await r.w.enter(HOST), 0.9);
    expect(again.person.client.state().link).toStrictEqual({ at: 'on' });
    expect(again.run).toBeUndefined(); // 달리던 판을 이어 달리지 않는다
    await r.until(() => again.person.room().phase === 'results');
    expect(again.person.room()).toMatchObject({ hostId: HOST, results: [{ id: ME, rank: 1 }, { id: HOST, ms: null }] });
    await r.pass(RESULTS_MS + SEC);
    expect(again.person.room()).toMatchObject({ phase: 'lobby', hostId: HOST });
  });

  it('같은 계정으로 둘째 창을 열면 달리던 창은 까닭을 듣고 접고, 그 판은 「완주 못 함」이다', async () => {
    const r = await race();
    await r.at(20);
    const second = new Game(await r.w.enter(ME), 0.97);
    await r.pass(SEC);
    expect([r.me.run, r.me.left]).toEqual([undefined, { at: 'off', why: 'replaced' }]);
    expect(second.person.client.state().link).toStrictEqual({ at: 'on' });
    await r.until(() => second.person.room().phase === 'results');
    expect(second.person.room().results).toMatchObject([{ id: HOST, rank: 1 }, { id: ME, ms: null }]);
  });
});

describe('방의 수명 6시간이 결과를 보는 사이에 다 됐다', () => {
  it('결과는 끝까지 보이고, 그 뒤 대기실로 돌아가는 대신 닫힌 까닭을 듣는다', async () => {
    const r = await race();
    await r.until(() => r.results() !== undefined);
    await r.pass(RESULTS_MS + SEC);
    expect(r.me.left).toStrictEqual({ at: 'on' });
    // 만든 지 5시간 58분까지 이따금 준비를 눌렀다 풀며 쉰다
    const born = r.goAt - 8 * SEC, start = born + LIFE_MS - 60 * SEC;
    for (let on = false; r.w.now() < start;) {
      await r.w.pass(Math.min(20 * MIN, start - r.w.now()));
      r.me.person.client.send({ t: 'ready', on: (on = !on) });
    }
    r.me.person.client.send({ t: 'ready', on: true });
    await r.pass(200);
    r.host.person.client.send({ t: 'start', without: [] });
    await r.until(() => r.results() !== undefined);
    expect(r.w.now()).toBeGreaterThan(born + LIFE_MS);
    await r.pass(RESULTS_MS - 200);
    expect(r.me.rows).toHaveLength(2);
    expect(r.me.screen!.over).toBe(false);
    await r.pass(400);
    for (const g of r.games) expect([g.run, g.left]).toEqual([undefined, { at: 'off', why: 'expired' }]);
  });
});
