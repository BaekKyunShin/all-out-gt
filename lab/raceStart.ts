import { hashString } from '../src/core/rng';
import type { Hud, HudState, MinimapMarker } from '../src/ui/hud/Hud';
import { OVERTAKE } from '../src/sim/race/overtake';
import { RaceStage } from './raceStage';
import { DAWN, CORNER, EVERYONE, KYUN, LONG, MINSU, TURTLE, markColor, type Racer } from './roomRacers';
import { RoomHud, type TowerRow } from './roomHud';

/**
 * 출발 영상(scripts/docs/race-start-video.mjs): 개발 서버의 실제 게임을 방의 출발 자리(roomGrid)에 세우고 한 프레임씩 돌린다.
 * 친구는 반투명한 차, AI는 단단한 차. 게임의 HUD는 숨기고(hud=0) 같은 값을 방 HUD 시안으로 그린다.
 */

interface Loop {
  hud: Hud;
  session: { phase: string; lightsOn: number };
  renderer: { setAnimationLoop(f: null): void };
  def: { startS: number };
  track: { length: number };
  frame(time: number): void;
}

/** 사람과 내 번호 · AI 수. 여섯이면 나는 둘째 줄(앞줄 넷이 보인다). eight = 카운트다운 이름표 확인용(맨 뒤에서 일곱을 본다). */
const CASTS: Record<string, { who: readonly Racer[]; me: number; ai: number; react: readonly number[] }> = {
  two: { who: [KYUN, TURTLE], me: 0, ai: 0, react: [0.62, 0.12] },
  six: { who: [TURTLE, MINSU, DAWN, LONG, KYUN, CORNER], me: 4, ai: 0, react: [0.22, 0.31, 0.18, 0.42, 0.26, 0.35] },
  eight: { who: [...EVERYONE.slice(1), KYUN], me: 7, ai: 0, react: [0.22, 0.31, 0.18, 0.42, 0.26, 0.35] },
  ai: { who: [KYUN, TURTLE], me: 0, ai: 5, react: [1.1, 0.15] },
};
/** 이만큼(m) 넘게 앞서야 순위가 바뀐다(src/app/room/roomOrder.ts와 같다). */
const LEAD = OVERTAKE.hysteresis;
/** 빠르기 — 사람마다 조금씩 다르다. cast의 react = 신호를 보고 밟기까지(초). */
const PACE = [0.97, 0.99, 0.95, 1, 0.98, 0.93];
const FRAME_MS = 1000 / 60;

export async function raceStart(name: string): Promise<{ step(): { phase: string; lights: number } }> {
  const cast = CASTS[name]!;
  const g = (window as unknown as { __apexGame: Loop }).__apexGame;
  const stage = new RaceStage(cast.who, cast.me, cast.ai, '482913');
  await stage.load();
  stage.paint('seat');
  stage.grid(cast.react, PACE);
  const layer = document.createElement('div');
  layer.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  document.querySelector('#app')!.append(layer);
  const room = new RoomHud(layer);
  const track = (g as unknown as { track: { px: Float64Array; pz: Float64Array; count: number; spacing: number; length: number } }).track;
  room.hud.setTrack({ xs: track.px.subarray(0, track.count), zs: track.pz.subarray(0, track.count) }, Math.round(g.def.startS / track.spacing) % track.count);

  const update = g.hud.update.bind(g.hud);
  const L = track.length;
  /** 출발선에서 달린 거리(출발 전에는 음수). */
  const dist = (s: number): number => ((((s - g.def.startS + L / 2) % L) + L) % L) - L / 2;
  let order: number[] = [];
  g.hud.update = (state: HudState, markers: readonly MinimapMarker[], dt: number) => {
    update(state, markers, dt);
    const cars = stage.field.map((c, i) => ({ ...c, i, d: dist(c.v.q.s) }));
    const racing = g.session.phase === 'racing';
    if (!order.length) order = cars.map((c) => c.i);
    const passed: number[] = [];
    let by: number | undefined;
    for (let k = 1; racing && k < order.length; k++) {
      for (let j = k; j > 0 && cars[order[j]!]!.d - cars[order[j - 1]!]!.d > LEAD; j--) {
        if (order[j] === cast.me) passed.push(order[j - 1]!);
        else if (order[j - 1] === cast.me && cars[order[j]!]!.racer) by = order[j];
        order.splice(j - 1, 2, order[j]!, order[j - 1]!);
      }
    }
    const field = order.map((i) => cars[i]!);
    const people = field.filter((c) => c.racer);
    const at = people.findIndex((c) => c.i === cast.me);
    const mine = people[at]!;
    /** 나와의 차: 뒤선 쪽이 그 거리를 지금 속도로 가는 데 걸리는 시간. 타워와 이름표가 같은 값을 쓴다. */
    const gaps = new Map(
      people.flatMap((c): [number, number][] => {
        if (c === mine || !racing || c.d <= 0 || mine.d <= 0) return [];
        const behind = c.d < mine.d ? c : mine;
        return [[c.i, (Math.abs(c.d - mine.d) / Math.max(8, behind.v.speed)) * 1000]];
      }),
    );
    room.setTower(
      people.map((c, k): TowerRow => ({
        id: String(c.i),
        name: c.racer!.nick,
        color: markColor('seat', c.racer!),
        rank: k + 1,
        ...(gaps.has(c.i) ? { gapMs: gaps.get(c.i)! } : {}),
        ...(c === mine ? { me: true } : {}),
      })),
    );
    const ahead = people[at - 1];
    const box = stage.mine;
    room.setTags(
      stage.tags.map((t) => {
        const r = cast.who[t.i]!;
        const aheadMs = ahead?.i === t.i ? gaps.get(t.i) : undefined;
        return { id: r.nick, name: r.nick, color: markColor('seat', r), x: t.x * innerWidth, y: t.y * innerHeight, d: t.d, ...(aheadMs === undefined ? {} : { aheadMs }) };
      }),
      { l: box.l * innerWidth, r: box.r * innerWidth, t: box.t * innerHeight, b: box.b * innerHeight },
      !racing,
    );
    for (const i of passed) room.overtake(cars[i]!.racer?.nick ?? cars[i]!.ai!.driver.tag);
    if (by !== undefined) room.passedBy(cars[by]!.racer!.nick);
    const dots = cars.filter((c) => c.i !== cast.me).sort((a, b) => Number(!!a.racer) - Number(!!b.racer));
    room.update(
      // 차를 출발 자리로 옮기며 생긴 헛 점수(니어미스)는 그리지 않는다.
      { ...state, chain: undefined, position: at + 1, totalCars: people.length },
      [...dots.map((c): MinimapMarker => ({ x: c.v.x, z: c.v.z, yaw: c.v.yaw, kind: 'rival' })), ...markers.filter((m) => m.kind === 'player')],
      dots.map((c) => (c.racer ? markColor('seat', c.racer) : undefined)),
      dt,
    );
  };
  const start = g.hud.setStart.bind(g.hud);
  g.hud.setStart = (lights, counting, dt, gantry) => {
    start(lights, counting, dt, gantry);
    room.hud.setStart(lights, counting, dt, gantry);
  };

  g.renderer.setAnimationLoop(null);
  let t = performance.now() + (hashString(name) % 7);
  return {
    step: () => {
      t += FRAME_MS;
      g.frame(t);
      return { phase: g.session.phase, lights: g.session.lightsOn };
    },
  };
}
