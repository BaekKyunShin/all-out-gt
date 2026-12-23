import { describe, expect, it } from 'vitest';
import { createRng } from '../../core/rng';
import { CITY_CIRCUIT } from '../../data/tracks/city';
import { COAST_CIRCUIT } from '../../data/tracks/coast';
import { roundEntry } from '../../online/room/aiEntry';
import type { LedgerLine as Line } from '../../online/room/ledger';
import { AiRewind } from './aiRewind';
import type { AiRun } from './aiRun';
import { aiField, aiState } from './aiTestKit';

/** 한 판에 적힐 법한 줄: 세 사람이 저마다 AI를 밀고 0.2초마다 제 자리를 알린다. run = 그 자리를 뜰 판(먼저 달려 본다). */
function script(run: AiRun, ticks: number, seed: number): Line[] {
  const rng = createRng(seed), lines: Line[] = [];
  for (let tick = 1; tick <= ticks; tick++) {
    run.tick();
    for (let runner = 0; runner < 3; runner++) {
      const near = run.cars[(runner * 2) % run.cars.length]!;
      if (tick % 24 === 0) lines.push({ ...roundEntry({ tick, ai: null, x: near.x + near.q.tx * 25, y: near.y, z: near.z + near.q.tz * 25, yaw: near.yaw, speed: near.speed * 0.8 }), runner });
      if (rng.next() < 0.004) lines.push({ ...roundEntry({ tick, ai: Math.floor(rng.next() * run.cars.length), x: 0.02, z: -0.03, yaw: 0, vx: rng.range(-5, 5), vz: rng.range(-5, 5), yawRate: rng.range(-1, 1) }), runner });
    }
  }
  return lines;
}

describe('AiRewind — 장부가 같으면 같은 AI', () => {
  for (const [def, count, grip] of [[COAST_CIRCUIT, 5, 1], [CITY_CIRCUIT, 7, 0.75]] as const)
    it(`줄이 언제 어떤 차례로 닿든 처음부터 다 알던 판과 비트까지 같다: ${def.id} AI ${count}대`, () => {
      const field = () => aiField(def, count, { grip }), T = 30 * 120, { track, run: first } = field();
      const people = [0, 1, 2].map(() => first.cars[0]!.params);
      const lines = script(first, T, 3), hits = lines.filter((l) => l.ai !== null).length;
      expect(hits).toBeGreaterThan(20);
      const make = (): AiRewind => new AiRewind(field().run, track, people);
      const known = make();
      for (const l of lines) known.add(l);
      for (let t = 0; t < T; t++) known.advance();
      expect(known.redone).toBe(0);

      // 세 PC: 제 줄은 바로, 남의 줄은 저마다 다른 지연과 흔들림 뒤에
      for (const [me, lag, shake] of [[0, 6, 2], [1, 18, 12], [2, 48, 40]] as const) {
        const pc = make(), rng = createRng(100 + me);
        const mail = lines.map((l) => ({ l, at: l.runner === me ? l.tick : l.tick + lag + Math.floor(rng.next() * shake) })).sort((a, b) => a.at - b.at || rng.next() - 0.5);
        for (let k = 0; pc.tick < T || k < mail.length;) {
          if (pc.tick < T) pc.advance();
          for (; k < mail.length && (mail[k]!.at <= pc.tick || pc.tick === T); k++) pc.add(mail[k]!.l);
          if (pc.tick % 2 === 0) pc.settle(240);
        }
        while (pc.settle(240));
        expect(pc.redone).toBeGreaterThan(100);
        expect(aiState(pc.run)).toBe(aiState(known.run));
      }
    }, 60_000);

  it('판의 처음 줄이 한참 뒤에 닿아도(끊겼다 돌아옴) 여러 번에 나눠 처음부터 다시 돌아 같아진다', () => {
    const { track, run } = aiField(COAST_CIRCUIT, 3), people = [run.cars[0]!.params], T = 40 * 120;
    const early: Line = { tick: 300, runner: 0, ai: 1, x: 0, z: 0, yaw: 0, vx: 6, vz: 0, yawRate: 0.5 };
    const known = new AiRewind(aiField(COAST_CIRCUIT, 3).run, track, people), late = new AiRewind(run, track, people);
    known.add(early);
    for (let t = 0; t < T; t++) {
      known.advance();
      late.advance();
    }
    expect(aiState(late.run)).not.toBe(aiState(known.run));
    late.add(early);
    let turns = 0;
    while (!late.settle(240) && turns < 200) {
      turns++;
      known.advance();
      late.advance(); // 그동안에도 달린다
    }
    expect(turns).toBeGreaterThan(10);
    expect(aiState(late.run)).toBe(aiState(known.run));
  });

  it('여럿이 같은 틱에 같은 AI를 박아도, 어느 것이 먼저 닿았든 사람 번호 차례로 들어간다', () => {
    const { track, run } = aiField(COAST_CIRCUIT, 2), people = [0, 1, 2].map(() => run.cars[0]!.params);
    const push = (runner: number, vx: number): Line => ({ tick: 600, runner, ai: 0, x: 0.1 * runner, z: 0, yaw: 0, vx, vz: 0.7 * vx, yawRate: 0 });
    const lines = [push(0, 0.1), push(1, 1e3 / 3), push(2, -333.2)];
    const states = [[0, 1, 2], [2, 0, 1], [1, 2, 0]].map((order) => {
      const pc = new AiRewind(aiField(COAST_CIRCUIT, 2).run, track, people);
      while (pc.tick < 700) {
        pc.advance();
        if (pc.tick === 600) pc.add(lines[order[0]!]!);
        if (pc.tick === 630) for (const k of order.slice(1)) pc.add(lines[k]!);
        pc.settle(Infinity);
      }
      return aiState(pc.run);
    });
    expect(new Set(states).size).toBe(1);
  });

  it('줄을 도로 빼면 없던 판과 같다', () => {
    const { track, run } = aiField(COAST_CIRCUIT, 3), people = [run.cars[0]!.params];
    const plain = new AiRewind(aiField(COAST_CIRCUIT, 3).run, track, people), pc = new AiRewind(run, track, people);
    const hit: Line = { tick: 900, runner: 0, ai: 0, x: 0, z: 0, yaw: 0, vx: 8, vz: 3, yawRate: 1 }, seen: Line = { tick: 912, runner: 0, ai: null, x: run.cars[1]!.x, y: 0, z: run.cars[1]!.z, yaw: 0, speed: 3 };
    for (let t = 0; t < 1200; t++) {
      plain.advance();
      pc.advance();
      if (pc.tick === 900) pc.add(hit);
      if (pc.tick === 912) pc.add(seen);
    }
    expect(aiState(pc.run)).not.toBe(aiState(plain.run));
    pc.remove(hit);
    pc.remove(seen);
    expect(pc.settle(1000)).toBe(true);
    expect(aiState(pc.run)).toBe(aiState(plain.run));
  });

  it.each([['끼어든다', -1], ['끼어든다', 0], ['끼어든다', 1], ['빠진다', -1], ['빠진다', 0], ['빠진다', 1]] as const)('되감다 멈춰 둔 틱 앞뒤의 줄이 %s: %i', (what, off) => {
    const { track, run } = aiField(COAST_CIRCUIT, 2), people = [run.cars[0]!.params];
    const hit = (tick: number): Line => ({ tick, runner: 0, ai: 0, x: 0, z: 0, yaw: 0, vx: 6, vz: 0, yawRate: 0 });
    const known = new AiRewind(aiField(COAST_CIRCUIT, 2).run, track, people), pc = new AiRewind(run, track, people);
    const first = hit(600), one = hit(840 + off); // 600틱부터 다시 돌아 240틱 만에 840틱에서 쉰다
    for (const l of what === '끼어든다' ? [first, one] : [first]) known.add(l);
    for (let t = 0; t < 1200; t++) {
      known.advance();
      pc.advance();
    }
    pc.add(first);
    if (what === '빠진다') pc.add(one);
    expect([pc.settle(240), pc.redone]).toEqual([false, 240]);
    if (what === '끼어든다') pc.add(one);
    else pc.remove(one);
    while (!pc.settle(240));
    expect(aiState(pc.run)).toBe(aiState(known.run));
  });

  it('박힌 AI는 늦어진 채로 달리고 결승 기록도 늦다', () => {
    const { track, run } = aiField(COAST_CIRCUIT, 2), people = [run.cars[0]!.params];
    const plain = new AiRewind(aiField(COAST_CIRCUIT, 2).run, track, people), hit = new AiRewind(run, track, people);
    // 40초에 앞에서 크게 부딪혀 거의 섰다
    while (hit.run.ms.includes(null) && hit.tick < 40_000) {
      hit.advance();
      plain.advance();
      const v = hit.run.cars[0]!;
      if (hit.tick === 4800) hit.add({ ...roundEntry({ tick: 4800, ai: 0, x: 0, z: 0, yaw: 0, vx: -0.6 * v.vx, vz: -0.6 * v.vz, yawRate: 0.4 }), runner: 0 });
    }
    expect(hit.run.ms[0]! - plain.run.ms[0]!).toBeGreaterThan(1000);
  });

  it('끝까지 미리 달려 본 기록은 정말 달린 기록과 같다. 첫 랩을 넘은 뒤에 되감아도, 미리 본 뒤에 줄이 더 와도', () => {
    const field = () => aiField(COAST_CIRCUIT, 2, { laps: 2 }), { track, run } = field(), people = [run.cars[0]!.params];
    const hit = (tick: number): Line => ({ tick, runner: 0, ai: 0, x: 0, z: 0, yaw: 0, vx: 9, vz: -6, yawRate: 0.3 });
    const real = new AiRewind(field().run, track, people), pc = new AiRewind(run, track, people);
    for (const t of [9000, 9600]) real.add(hit(t));
    while (real.run.ms.includes(null) && real.tick < 40_000) real.advance();
    while (pc.tick < 9200) pc.advance();
    expect(pc.run.progress[0]!.lapsDone).toBe(1);
    pc.add(hit(9000));
    pc.settle(Infinity);
    while (!pc.finish(5000));
    expect(pc.finish(0)).not.toEqual(real.run.ms);
    while (pc.tick < 9700) pc.advance();
    pc.add(hit(9600));
    expect(pc.finish(100)).toBeUndefined();
    expect(pc.finish(Infinity)).toEqual(real.run.ms);
    expect(pc.tick).toBe(9700); // 지금 판은 그대로다
  }, 30_000);
});
