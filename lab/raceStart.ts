import { hashString } from '../src/core/rng';
import type { Hud, HudState, MinimapMarker, RoomHudState, RoomRacer } from '../src/ui/hud/Hud';
import { OVERTAKE } from '../src/sim/race/overtake';
import { RaceStage } from './raceStage';
import { DAWN, CORNER, EVERYONE, KYUN, LONG, MINSU, TURTLE, paintOf, type Racer } from './roomRacers';
import { RoomHud } from './roomHud';

/**
 * 출발 영상(scripts/docs/race-start-video.mjs): 개발 서버의 실제 게임을 방의 출발 자리(roomGrid)에 세우고 한 프레임씩 돌린다.
 * 친구는 반투명한 차, AI는 단단한 차. 게임의 HUD는 숨기고(hud=0) 같은 값을 방의 HUD로 그린다.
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

/**
 * 화면의 시계도 손으로 민다: 한 장 찍는 데 실제로는 수백 ms가 걸려, 그대로 두면 1.7초짜리 알림이 영상에서 0.4초 만에 사라진다.
 * CSS · WAAPI 움직임을 세워 두고 프레임마다 그만큼만 돌리며, performance.now()도 영상의 시각을 답한다. draw = 게임의 한 프레임.
 */
function handClock(draw: () => void): () => void {
  let now = performance.now();
  performance.now = () => now;
  const held = new Set<Animation>();
  return () => {
    now += FRAME_MS;
    for (const a of held) {
      const at = Number(a.currentTime) + FRAME_MS;
      if (a.playState !== 'paused') held.delete(a); // 화면이 스스로 껐다
      else if (at < Number(a.effect!.getComputedTiming().endTime)) a.currentTime = at;
      else a.finish();
    }
    draw();
    for (const a of document.getAnimations()) {
      if (held.has(a) || a.playState !== 'running') continue;
      const at = a.currentTime ?? 0;
      a.pause();
      a.currentTime = at;
      held.add(a);
    }
  };
}

export async function raceStart(name: string): Promise<{ step(): { phase: string; lights: number } }> {
  const cast = CASTS[name]!;
  const g = (window as unknown as { __apexGame: Loop }).__apexGame;
  const stage = new RaceStage(cast.who, cast.me, cast.ai, '482913');
  await stage.load();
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
  const race: RoomHudState & { racers: RoomRacer[] } = {
    racers: cast.who.map((r, i) => ({ id: i, name: r.nick, color: paintOf(r).mark, rank: 0, gapMs: undefined, state: undefined, x: 0, z: 0, yaw: 0, tagX: 0, tagY: 0, distance: Infinity, forward: 0 })),
    me: cast.me, order: [], car: undefined, grid: true, offline: false,
  };
  g.hud.update = (state: HudState, markers: readonly MinimapMarker[], dt: number) => {
    update(state, markers, dt);
    const cars = stage.field.map((c, i) => ({ ...c, i, d: dist(c.v.q.s) }));
    const racing = g.session.phase === 'racing';
    if (!order.length) order = cars.map((c) => c.i);
    for (let k = 1; racing && k < order.length; k++) {
      for (let j = k; j > 0 && cars[order[j]!]!.d - cars[order[j - 1]!]!.d > LEAD; j--) {
        const { racer, ai } = cars[order[j - 1]!]!;
        if (order[j] === cast.me) room.hud.overtake(racer?.nick ?? ai!.driver.tag, false);
        order.splice(j - 1, 2, order[j]!, order[j - 1]!);
      }
    }
    // 순위 · 차이는 사람끼리만. 나와의 차 = 뒤선 쪽이 그 거리를 지금 속도로 가는 데 걸리는 시간.
    race.order = order.filter((i) => cars[i]!.racer);
    race.grid = !racing;
    const mine = cars[cast.me]!, { l, r, t: top, b } = stage.mine;
    race.car = { l: l * innerWidth, r: r * innerWidth, t: top * innerHeight, b: b * innerHeight };
    race.racers.forEach((x, i) => {
      const c = cars[i]!, behind = c.d < mine.d ? c : mine, tag = stage.tags.find((t) => t.i === i);
      Object.assign(x, {
        rank: race.order.indexOf(i) + 1,
        gapMs: i === cast.me || !racing || c.d <= 0 || mine.d <= 0 ? undefined : (Math.abs(c.d - mine.d) / Math.max(8, behind.v.speed)) * 1000,
        x: c.v.x, z: c.v.z, yaw: c.v.yaw,
        ...(tag ? { tagX: tag.x * innerWidth, tagY: tag.y * innerHeight, distance: tag.d, forward: tag.f } : { distance: Infinity }),
      });
    });
    const bots = cars.filter((c) => !c.racer).map((c): MinimapMarker => ({ x: c.v.x, z: c.v.z, yaw: c.v.yaw, kind: 'rival' }));
    // 차를 출발 자리로 옮기며 생긴 헛 점수(니어미스)는 그리지 않는다.
    room.hud.update({ ...state, chain: undefined, position: race.racers[cast.me]!.rank, totalCars: race.racers.length }, [...bots, ...markers.filter((m) => m.kind === 'player')], dt, race);
  };
  const start = g.hud.setStart.bind(g.hud);
  g.hud.setStart = (lights, counting, dt, gantry) => {
    start(lights, counting, dt, gantry);
    room.hud.setStart(lights, counting, dt, gantry);
  };

  g.renderer.setAnimationLoop(null);
  let t = performance.now() + (hashString(name) % 7);
  const step = handClock(() => g.frame((t += FRAME_MS)));
  return {
    step: () => {
      step();
      return { phase: g.session.phase, lights: g.session.lightsOn };
    },
  };
}
