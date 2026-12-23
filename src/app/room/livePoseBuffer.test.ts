import { describe, expect, it } from 'vitest';
import { trackById } from '../../data/tracks';
import { POSE_RECOVERED, type PoseSample } from '../../online/room/poseCodec';
import { createGhostPose, GhostPlayback } from '../../sim/race/ghostPlayback';
import { MOTION_EVERY } from '../../sim/race/ghostTypes';
import { buildTrack, createTrackQuery } from '../../sim/track/track';
import { LivePoseBuffer } from './livePoseBuffer';
import { deliver, errors, fixtureLap, jolts, MS, quantile, truthAt, twists, watch, type Net } from './livePoseTestKit';

const lap = fixtureLap();
/** 보이는 채로 한 장면의 걸음이 이만큼(m) 달라지면 튄 것으로 본다: 실제로 벽에 부딪히는 순간(0.28)의 절반. */
const JOLT = 0.14;
/** 출발 20~26초: 시속 190km에서 줄여 굽이를 도는 곳. */
const BEND = 20_000;

const still = { y: 0, z: 0, yaw: 0, nx: 0, nz: 0, bodyPitch: 0, bodyRoll: 0, steer: 0, brake: false, reverse: false };
/** +x로 곧게 달리는 표본(틱당 v m). */
const straight = (tick: number, distance: number, { v = 0.5, flags = 0, x = distance } = {}): PoseSample =>
  ({ tick, frame: { ...still, x, yaw: Math.PI / 2, speed: v * 120 }, distance, flags });
const line = (from: number, to: number, v = 0.5): PoseSample[] =>
  Array.from({ length: (to - from) / 8 + 1 }, (_, k) => straight(from + k * 8, (from + k * 8) * v, { v }));
/** 모두 제때 받은 상자. */
function filled(samples: PoseSample[]): LivePoseBuffer {
  const buffer = new LivePoseBuffer();
  buffer.push(samples, samples.at(-1)!.tick);
  return buffer;
}
const xAt = (buffer: LivePoseBuffer, tick: number): number => buffer.poseAt(tick, createGhostPose()).x;

describe('받은 자세 잇기', () => {
  it('같은 기록을 반투명한 차의 재생(GhostPlayback)과 같은 자세로 그린다', () => {
    const frames = lap.frames.filter((_, tick) => tick % MOTION_EVERY === 0);
    const playback = new GhostPlayback(frames, [], 0);
    const buffer = new LivePoseBuffer();
    const a = createGhostPose(), b = createGhostPose();
    const off: number[] = [], turned: number[] = [];
    for (let i = 0, tick = 0; i < frames.length; i++) {
      buffer.push([{ tick: i * MOTION_EVERY, frame: frames[i]!, distance: 0, flags: 0 }], i * MOTION_EVERY);
      for (; tick <= (i - 2) * MOTION_EVERY; tick += 1.3) {
        playback.poseAt(tick / MS, a);
        buffer.poseAt(tick, b);
        off.push(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
        turned.push(Math.abs(Math.sin(a.yaw - b.yaw)));
        for (const key of ['steer', 'speed', 'bodyPitch', 'bodyRoll', 'nx', 'ny', 'nz'] as const) expect(b[key]).toBeCloseTo(a[key], 9);
        expect([b.brake, b.reverse]).toEqual([a.brake, a.reverse]);
      }
    }
    expect(quantile(off, 0.99)).toBeLessThan(0.01);
    expect(Math.max(...off)).toBeLessThan(0.1);
    expect(quantile(turned, 0.99)).toBeLessThan(0.003);
    expect(Math.max(...turned)).toBeLessThan(0.03);
  });

  it('1초에 15개뿐인 표본으로도 참값에서 1cm 안이다(곧게 이으면 굽이에서 2cm씩 떨린다)', () => {
    const buffer = new LivePoseBuffer();
    const off: number[] = [];
    let k = 0;
    for (let tick = 0; tick < lap.frames.length - 60; tick += 2) {
      for (; lap.samples[k]!.tick <= tick + 24; k++) buffer.push([lap.samples[k]!], tick + 24);
      const p = buffer.poseAt(tick, createGhostPose()), q = truthAt(lap, tick);
      off.push(Math.hypot(p.x - q.x, p.z - q.z));
    }
    expect(quantile(off, 0.99)).toBeLessThan(0.01);
    expect(Math.max(...off)).toBeLessThan(0.15); // 벽에 부딪히는 순간
  });

  it('묶음이 뒤바뀌거나 두 번 와도 차례대로 온 것과 같다', () => {
    const samples = lap.samples.slice(300, 340);
    const inOrder = filled(samples), mixed = new LivePoseBuffer();
    for (let i = 0; i < samples.length; i += 5) {
      mixed.push(samples.slice(i + 3, i + 5), 1e4);
      mixed.push(samples.slice(Math.max(0, i - 2), i + 3), 1e4);
    }
    expect(mixed.lastTick).toBe(inOrder.lastTick);
    for (let tick = samples[0]!.tick; tick < inOrder.lastTick; tick += 3) {
      expect(mixed.poseAt(tick, createGhostPose())).toEqual(inOrder.poseAt(tick, createGhostPose()));
      const distance = inOrder.distanceAt(tick)!;
      expect(mixed.distanceAt(tick)).toBe(distance);
      expect(mixed.tickAt(distance)).toBe(inOrder.tickAt(distance));
    }
  });

  it('방 시계보다 2초 넘게 앞선 표본은 버린다', () => {
    const buffer = filled(line(0, 80));
    buffer.push([straight(4_000_000_000, 9e4)], 90);
    expect(buffer.lastTick).toBe(80);
    buffer.push([straight(88, 44)], 90);
    expect(buffer.lastTick).toBe(88);
  });

  it('첫 표본 앞에서는 첫 자세로 서 있고, 받은 것이 없으면 보이지 않는다', () => {
    const buffer = new LivePoseBuffer();
    expect([buffer.fadeAt(0), buffer.lastTick, buffer.distanceAt(0), buffer.tickAt(0)]).toEqual([0, -Infinity, undefined, undefined]);
    const grid = filled([straight(0, -6)]);
    expect([xAt(grid, -40), grid.fadeAt(-40), grid.distanceAt(-40)]).toEqual([-6, 1, -6]);
  });

  it.each([NaN, -Infinity])('아직 시각을 몰라 %d틱을 물었어도 다음 표본부터 제대로 보인다', (unknown) => {
    const buffer = new LivePoseBuffer();
    for (const part of [line(0, 40), line(48, 80), line(88, 160)]) {
      buffer.poseAt(unknown, createGhostPose());
      buffer.push(part, 160);
    }
    expect([xAt(buffer, 120), buffer.fadeAt(120)]).toEqual([60, 1]);
  });

  it('출발 자리를 미리 넣어 두면 신호등부터 첫 표본까지 끊김 없이 서 있고, 끝내 오지 않으면 옅어진다', () => {
    const grid = (): LivePoseBuffer => filled([{ ...lap.samples[0]!, flags: 0 }]);
    const [buffer, silent] = [grid(), grid()];
    const { x, z } = lap.frames[0]!;
    for (let now = -600, k = 0; now < 150; now += 2) {
      for (; lap.samples[k]!.tick <= now - 20; k++) buffer.push([lap.samples[k]!], now);
      const p = buffer.poseAt(now, createGhostPose());
      expect(buffer.fadeAt(now)).toBe(1);
      if (now < 20) expect(Math.hypot(p.x - x, p.z - z)).toBeLessThan(0.001);
    }
    expect([84, 102, 120].map((tick) => silent.fadeAt(tick))).toEqual([1, 0.5, 0]);
  });
});

describe('트랙 복귀', () => {
  /** 80틱에 x 40m, 88틱에는 복귀해 옆으로 30m 떨어진 곳. */
  const back = [...line(0, 80), ...[88, 96, 104, 112, 120].map((tick) => straight(tick, 41, { v: 0, x: 70, flags: tick === 88 ? POSE_RECOVERED : 0 }))];

  it('두 자리 사이를 잇지 않는다: 가로지르는 장면이 없고, 옮겨 앉는 순간에는 보이지 않는다', () => {
    const buffer = filled(back);
    for (let tick = 60; tick < 120; tick += 0.5) {
      const x = xAt(buffer, tick);
      expect(x < 45 || x === 70).toBe(true);
      if (Math.abs(tick - 88) < 1) expect(buffer.fadeAt(tick)).toBeLessThan(0.15);
    }
    expect(buffer.fadeAt(79)).toBe(1);
    expect(buffer.fadeAt(119)).toBe(1);
  });

  it('복귀 소식이 늦게 와도 단단한 채로 건너뛰지 않는다', () => {
    const buffer = filled(back.slice(0, 11));
    const seen: { x: number; fade: number }[] = [];
    for (let tick = 70; tick < 150; tick += 2) {
      if (tick === 100) buffer.push(back.slice(11), 125);
      seen.push({ x: xAt(buffer, tick), fade: buffer.fadeAt(tick) });
    }
    seen.slice(1).forEach(({ x, fade }, i) => {
      if (Math.abs(x - seen[i]!.x) > 2) expect(Math.max(fade, seen[i]!.fade)).toBeLessThan(0.3);
      expect(Math.abs(fade - seen[i]!.fade)).toBeLessThan(0.3);
    });
    expect(seen.at(-1)).toEqual({ x: 70, fade: 1 });
  });

  it('복귀하기 바로 앞을 그리던 중에 소식이 와도 한 장면에 사라지지 않는다', () => {
    for (let from = 81; from < 88; from++) {
      const buffer = filled(back.slice(0, 11));
      let x = xAt(buffer, from), fade = buffer.fadeAt(from);
      expect(fade).toBe(1);
      buffer.push(back.slice(11), 125);
      for (let tick = from + 2; tick < 140; tick += 2) {
        const now = { x: xAt(buffer, tick), fade: buffer.fadeAt(tick) };
        expect(Math.abs(now.fade - fade)).toBeLessThan(0.3);
        if (Math.abs(now.x - x) > 2) expect(Math.max(now.fade, fade)).toBeLessThan(0.3);
        ({ x, fade } = now);
      }
      expect([x, fade]).toEqual([70, 1]);
    }
  });

  it('실제 주행에서도 복귀하는 차가 보이는 채로 튀지 않고, 소식이 닿으면 0.4초 안에 새 자리에 다 나타난다', () => {
    const drive = fixtureLap([2400, 5000]);
    for (const net of [{ hz: 10, lag: 80, jitter: 30 }, { hz: 5, lag: 200, jitter: 80 }]) {
      const shots = watch(drive, net), late = (1000 / net.hz + net.lag + net.jitter) * MS + 8;
      expect(Math.max(...jolts(shots))).toBeLessThan(JOLT);
      for (const at of [2400, 5000]) {
        const there = shots.filter((s) => s.tick > at + late + 48 && s.tick < at + 240);
        expect(Math.min(...there.map((s) => s.fade))).toBe(1);
        expect(Math.max(...errors(drive, there).off)).toBeLessThan(1.9); // 차 한 대 폭
      }
    }
  });
});

describe('표본이 늦을 때', () => {
  it('마지막 표본 뒤로 0.7초는 이어 가고, 다음 0.3초에 걸쳐 옅어진다', () => {
    const buffer = filled(line(0, 80));
    expect(xAt(buffer, 164)).toBeCloseTo(82, 6);
    expect(buffer.fadeAt(164)).toBe(1);
    expect(buffer.fadeAt(182)).toBeCloseTo(0.5, 9);
    expect(buffer.fadeAt(200)).toBe(0);
    expect(xAt(buffer, 1e6)).toBeCloseTo(100, 6);
  });

  it('언덕을 오르며 돌던 차는 오르고 돌면서 이어 간다', () => {
    const w = 1 / 120, r = 60; // 1초에 1rad, 반지름 60m
    const samples = Array.from({ length: 11 }, (_, k) => {
      const yaw = k * 8 * w;
      return { tick: k * 8, frame: { ...still, x: -r * Math.cos(yaw), y: k * 0.1, z: r * Math.sin(yaw), yaw, speed: r }, distance: 0, flags: 0 };
    });
    const p = filled(samples).poseAt(80 + 24, createGhostPose());
    expect(Math.hypot(p.x + r * Math.cos(104 * w), p.z - r * Math.sin(104 * w))).toBeLessThan(0.3); // 곧게 이으면 1.2m
    expect(Math.abs(p.yaw - 104 * w)).toBeLessThan(0.06); // 멈추면 0.2
    expect(p.y).toBeCloseTo(1.3, 6);
  });

  /** +x를 보고 틱마다 g(m/틱)씩 빨라지는 차의 표본 셋과, 그 끝에서 t틱 뒤의 참값. 끝의 빠르기가 v. */
  const speeding = (v: number, g: number): { samples: PoseSample[]; after(t: number): number } => {
    const x = (t: number): number => v * t + (g * t * t) / 2;
    return { samples: [-16, -8, 0].map((t) => straight(16 + t, 0, { x: x(t), v: v + g * t })), after: x };
  };

  it('빨라지거나 줄던 차는 그 기세까지 이어 간다', () => {
    for (const [v, g] of [[0.5, -0.0014], [0.1, 0.0007], [-0.05, -0.0003]] as const) { // 제동 20m/s², 출발 10m/s², 후진 4m/s²
      const { samples, after } = speeding(v, g);
      expect(Math.abs(xAt(filled(samples), 16 + 28) - after(28))).toBeLessThan(0.2); // 기세를 버리면 제동에서 0.55m
    }
  });

  it('줄던 차는 거기 서고, 지나쳐 거꾸로 가지 않는다(후진하던 차도)', () => {
    for (const v of [0.03, 0.02, 0.01, 0, -0.01, -0.02]) {
      const way = Math.sign(v) || 1, { samples } = speeding(Math.abs(v), -0.0014);
      const buffer = filled(samples.map((s) => ({ ...s, frame: { ...s.frame, x: s.frame.x * way, speed: s.frame.speed * way } })));
      let x = 0;
      for (let tick = 17; tick < 140; tick++) {
        const step = (xAt(buffer, tick) - x) * way;
        expect(step).toBeGreaterThan(-1e-9);
        x += step * way;
      }
      expect(Math.abs(x)).toBeLessThan(v ** 2 / 0.0014 / 2 + 0.2); // 실제로 서는 데서 20cm 안
    }
  });

  it('선 차는 서 있고, 막 떠난 차는 앞으로만 간다', () => {
    const at = (...xs: number[]): LivePoseBuffer => filled(xs.map((x, k) => straight(k * 8, 0, { x, v: 0 })));
    expect(xAt(at(3, 3, 3), 100)).toBe(3);
    expect(Math.abs(xAt(at(0, 0.115, 0.143), 100) - 0.143)).toBeLessThan(0.01); // 두 표본 사이에서 섰다
    for (const buffer of [at(0, 0, 0.02), at(0, 0.02, 0.09)]) for (let tick = 17, x = xAt(buffer, 16); tick < 130; tick++) {
      const now = xAt(buffer, tick);
      expect(now).toBeGreaterThan(x);
      x = now;
    }
  });

  it('미끄러지며 도는 차는 차가 도는 만큼 길이 휘지 않는다', () => {
    const w = 0.017; // 1초에 117도
    const buffer = filled([0, 8, 16].map((tick) => { const s = straight(tick, 0, { x: tick * 0.4 }); return { ...s, frame: { ...s.frame, yaw: s.frame.yaw + tick * w } }; }));
    const p = buffer.poseAt(16 + 28, createGhostPose());
    expect(Math.hypot(p.x - 44 * 0.4, p.z)).toBeLessThan(1); // 차가 도는 대로 휘면 2.4m
    expect(p.yaw - Math.PI / 2).toBeGreaterThan(30 * w); // 차는 계속 돈다
  });

  it('벽에 부딪힌 순간 표본이 끊겨도, 줄던 기세대로 뒤로 날아가지 않는다', () => {
    const buffer = filled([...line(0, 80), straight(88, 41)]); // 시속 216km로 달리다 8틱에 1m
    for (let tick = 88; tick < 208; tick += 4) {
      expect(xAt(buffer, tick)).toBeGreaterThanOrEqual(41);
      expect(xAt(buffer, tick)).toBeLessThan(57);
    }
  });

  it('벽에 튕긴 순간 표본이 끊기면, 꺾이던 기세대로 돌지 않고 튕긴 쪽으로 곧게 간다', () => {
    const step = 3.2, turned = 0.35, way = { x: Math.cos(turned), z: Math.sin(turned) }; // 8틱에 20도
    const at = (tick: number, x: number, z: number): PoseSample => { const s = straight(tick, 0, { x, v: 0.4 }); return { ...s, frame: { ...s.frame, z } }; };
    const p = filled([at(0, 0, 0), at(8, step, 0), at(16, step + step * way.x, step * way.z)]).poseAt(16 + 28, createGhostPose());
    const far = step + 0.4 * 28;
    expect(Math.hypot(p.x - step - far * way.x, p.z - far * way.z)).toBeLessThan(1); // 더 꺾으면 3m
  });

  it('1초 넘게 빈 두 표본 사이는 잇지 않는다(코스를 가로지르지 않게)', () => {
    const buffer = filled([...line(0, 80), ...line(400, 480)]);
    expect(buffer.fadeAt(300)).toBe(0);
    expect(xAt(buffer, 390)).toBeCloseTo(100, 6);
    expect(buffer.fadeAt(400)).toBe(0);
    expect(xAt(buffer, 401)).toBeCloseTo(200.5, 6);
    expect(buffer.fadeAt(440)).toBe(1);
  });

  it('20초 넘게 끊겼다 돌아온 차도 그 자리에 불쑥 서 있지 않고 서서히 나타난다', () => {
    const buffer = filled(line(0, 80));
    buffer.push(line(4000, 4080), 4100);
    expect([3990, 4000, 4015, 4040].map((tick) => buffer.fadeAt(tick))).toEqual([0, 0, 0.5, 1]);
  });

  const net: Net = { hz: 10, lag: 80, jitter: 30 };

  it('0.3초 끊김: 굽이든 직선이든 벽에 부딪히는 중이든 옅어지지 않고, 되살아날 때 튀지 않는다', () => {
    for (let from = 2000; from < 70_000; from += 1700) {
      const shots = watch(lap, { ...net, stalls: [[from, from + 300]] }, { from: from - 500, to: from + 2000 });
      expect(Math.min(...shots.map((s) => s.fade))).toBe(1);
      expect(Math.max(...jolts(shots))).toBeLessThan(JOLT);
      expect(Math.max(...twists(shots))).toBeLessThan(0.03); // 1.7도
      const step = (key: 'bodyRoll' | 'bodyPitch' | 'steer'): number => Math.max(...shots.slice(1).map((s, i) => Math.abs(s.pose[key] - shots[i]!.pose[key])));
      expect(step('bodyRoll')).toBeLessThan(0.02); // 메우지 않으면 0.11
      expect(step('bodyPitch')).toBeLessThan(0.006); // 메우지 않으면 0.026
      expect(step('steer')).toBeLessThan(0.15);
    }
  });

  it('되살아날 때 기울기와 앞바퀴도 한 장면에 바뀌지 않고 서서히 옮겨 간다', () => {
    const buffer = filled(line(0, 80));
    const lean = { nx: 0.1, nz: -0.1, bodyPitch: 0.05, bodyRoll: -0.1, steer: 0.5 };
    buffer.poseAt(110, createGhostPose());
    buffer.push(line(88, 160).map((s) => ({ ...s, frame: { ...s.frame, ...lean } })), 160);
    const soon = buffer.poseAt(112, createGhostPose()), later = buffer.poseAt(270, createGhostPose());
    for (const key of ['nx', 'nz', 'bodyPitch', 'bodyRoll', 'steer'] as const) {
      expect(Math.abs(soon[key] / lean[key])).toBeLessThan(0.05);
      expect(later[key]).toBeCloseTo(lean[key], 6);
    }
  });

  it('0.6~1.2초 끊김: 보이는 채로 건너뛰거나 툭 꺾이지 않는다', () => {
    for (let from = 2000; from < 70_000; from += 1700) {
      for (const gone of [600, 900, 1200]) {
        const shots = watch(lap, { ...net, stalls: [[from, from + gone]] }, { from: from - 500, to: from + gone + 2000 });
        expect(Math.max(...jolts(shots))).toBeLessThan(0.2);
        expect(shots.at(-1)!.fade).toBe(1);
      }
    }
  });

  it('사라지던 끝에 또 새 표본이 와도 튕겨 나가지 않는다', () => {
    const behind = (from: number, to: number, m: number): PoseSample[] => line(from, to).map((s) => straight(s.tick, s.distance, { x: s.distance - m }));
    const buffer = filled(line(0, 80));
    for (let tick = 110; tick < 200; tick += 0.5) {
      if (tick === 110.5) buffer.push(behind(88, 112, 3.5), 125); // 3m 넘게 어긋나 8틱에 걸쳐 사라진다
      if (tick === 118) buffer.push(behind(120, 200, 2), 205); // 그 마지막 틱에
      const off = Math.abs(xAt(buffer, tick) - tick / 2);
      if (buffer.fadeAt(tick) > 0.1) expect(off).toBeLessThan(4);
    }
  });

  it('와이파이가 3초 멎었다 밀린 묶음이 한꺼번에 와도, 사라졌다가 제자리에서 서서히 나타난다', () => {
    const shots = watch(lap, { ...net, stalls: [[BEND, BEND + 3000]] }, { from: BEND, to: BEND + 6000 });
    const back = shots.findLastIndex((s) => s.fade === 0) + 1;
    expect(shots.slice(0, back).some((s) => s.fade === 0)).toBe(true);
    expect(Math.max(...errors(lap, shots.slice(back)).off)).toBeLessThan(1); // 끊기지 않은 때와 같다
    expect(Math.max(...jolts(shots))).toBeLessThan(JOLT);
    shots.slice(1).forEach((s, i) => expect(Math.abs(s.fade - shots[i]!.fade)).toBeLessThan(0.3));
    expect(shots.at(-1)!.fade).toBe(1);
  });

  it('결승 뒤 표본이 끊기면 코스를 따라 가던 길로 옅어지고 돌아오지 않는다', () => {
    const track = buildTrack(trackById('coast')!.layout), q = createTrackQuery(), end = lap.samples.at(-1)!.tick;
    for (const net of [{ hz: 10, lag: 80, jitter: 30 }, { hz: 5, lag: 200, jitter: 80 }]) {
      const shots = watch(lap, net, { from: 73_000, to: 78_000 }), last = shots.filter((s) => s.tick > end && s.tick < end + 120);
      expect(Math.max(...jolts(shots))).toBeLessThan(JOLT);
      last.forEach((s, i) => {
        track.query(s.pose.x, s.pose.y, s.pose.z, q);
        expect(Math.abs(q.lateral)).toBeLessThan(q.halfWidth);
        if (i > 0) expect(s.fade).toBeLessThanOrEqual(last[i - 1]!.fade);
        const before = last[i - 1]?.pose ?? s.pose;
        expect((s.pose.x - before.x) * q.tx + (s.pose.z - before.z) * q.tz).toBeGreaterThanOrEqual(0);
      });
      expect(shots.filter((s) => s.tick >= end + 120).every((s) => s.fade === 0)).toBe(true);
    }
  });
});

describe('들쭉날쭉한 지연에서 지금 틱을 그리면', () => {
  /** 앞뒤가 차 길이(4.5m)의 넷에 하나 안이면 나란한 차가 나란히 보인다. 옆은 굽이에 들 때 가장 크고, 차 한 대 폭(1.9m) · 먼 나라면 두 대 폭 안이면 차선을 바꾼 것으로 보이지 않는다. */
  it.each([{ lag: 11, jitter: 10, wide: 1.9 }, { lag: 80, jitter: 30, wide: 1.9 }, { lag: 200, jitter: 80, wide: 3.8 }])('$lag ± $jitter ms: 제자리에서 튀지 않고, 옅어지지 않는다', ({ lag, jitter, wide }) => {
    for (const hz of [10, 5]) {
      const shots = watch(lap, { hz, lag, jitter }, { from: 5000, to: 74_000 }), { off, lead } = errors(lap, shots);
      expect(quantile(lead.map(Math.abs), 0.99)).toBeLessThan(1.1);
      expect(quantile(off, 0.99)).toBeLessThan(wide);
      expect(quantile(jolts(shots), 0.99)).toBeLessThan(0.05); // 시속 200km에서 한 장면 걸음(93cm)의 5%
      expect(Math.max(...jolts(shots))).toBeLessThan(JOLT);
      expect(quantile(twists(shots), 0.99)).toBeLessThan(0.005); // 0.3도
      expect(shots.filter((s) => s.fade < 1).length / shots.length).toBeLessThan(0.01); // 벽에 세게 부딪힌 순간 한 번
    }
  });

  it('두 화면이 모두 「내가 앞」이라고 보는 때가 드물다', () => {
    for (const [lag, jitter, most] of [[80, 30, 0.01], [200, 80, 0.02]] as const) for (const hz of [10, 5]) {
      const [a, b] = [1, 2].map((seed) => watch(lap, { hz, lag, jitter }, { from: 5000, to: 74_000, seed }).map((s) => errors(lap, [{ ...s, fade: 1 }]).lead[0]!));
      // 나란한 두 차를 서로의 화면이 이만큼씩 뒤에 그리면, 앞뒤 간격이 그 합보다 작은 동안 둘 다 자기가 앞이다. 간격 20m 안의 접전에서의 몫
      const both = a!.map((lead, i) => Math.max(0, -(lead + b![i]!)) / 40);
      expect(both.reduce((x, y) => x + y) / both.length).toBeLessThan(most); // 재생 지연을 두면 0.5
    }
  });

  it('출발 직후: 막 떠나는 친구가 뒤로 밀리거나 튀지 않는다', () => {
    for (const net of [{ hz: 10, lag: 80, jitter: 30 }, { hz: 5, lag: 200, jitter: 80 }]) {
      const shots = watch(lap, net, { to: 4000 });
      expect(Math.max(...errors(lap, shots).off)).toBeLessThan(1.1);
      expect(Math.max(...jolts(shots))).toBeLessThan(0.05);
      shots.slice(1).forEach(({ pose }, i) => {
        const before = shots[i]!.pose;
        expect((pose.x - before.x) * Math.sin(pose.yaw) + (pose.z - before.z) * Math.cos(pose.yaw)).toBeGreaterThan(-0.001);
      });
    }
  });

  it('아주 나쁜 인터넷(0.2~0.4초에 묶음은 0.2초마다)에서도 깜빡이거나 튀지 않는다', () => {
    const shots = watch(lap, { hz: 5, lag: 300, jitter: 100 }, { from: 5000, to: 74_000 });
    expect(shots.filter((s) => s.fade < 1).length / shots.length).toBeLessThan(0.01);
    expect(quantile(jolts(shots), 0.99)).toBeLessThan(0.08);
    expect(Math.max(...jolts(shots))).toBeLessThan(JOLT);
  });
});

describe('달린 거리와 지난 틱', () => {
  it('거리를 처음 지난 틱을 표본 사이까지 낸다. 아직 닿지 않았거나 받기 전이면 없다', () => {
    const buffer = filled(line(80, 160));
    expect(buffer.tickAt(61)).toBeCloseTo(122, 9);
    expect(buffer.distanceAt(122)).toBeCloseTo(61, 9);
    expect(buffer.tickAt(40)).toBe(80);
    expect(buffer.tickAt(39.9)).toBeUndefined();
    expect(buffer.tickAt(80.1)).toBeUndefined();
    expect(buffer.distanceAt(1e6)).toBe(80);
  });

  it('그 거리에 아직 닿지 않았던 마지막 소식의 틱을 낸다. 닿은 소식은 언제 닿았는지까지 말해 주지 않는다', () => {
    const buffer = filled(line(80, 160)); // 틱마다 0.5m
    expect(buffer.lastBefore(1000)).toBe(160);
    expect(buffer.lastBefore(80)).toBe(152);
    expect(buffer.lastBefore(61)).toBe(120);
    expect(buffer.lastBefore(60)).toBe(112);
    expect(buffer.lastBefore(40)).toBe(-Infinity);
    expect(new LivePoseBuffer().lastBefore(0)).toBe(-Infinity);
  });

  it('표본이 있는 틱에서는 받은 거리 그대로다(순위는 이 틱끼리 견준다)', () => {
    const buffer = filled(lap.samples.slice(0, 200));
    for (const s of lap.samples.slice(0, 200)) expect(buffer.distanceAt(s.tick)).toBe(s.distance);
  });

  it('출발선 뒤의 음수 거리도 낸다', () => {
    const buffer = filled([straight(0, -14), straight(8, -10), straight(16, -2), straight(24, 6)]);
    expect(buffer.tickAt(-10)).toBeCloseTo(8, 9);
    expect(buffer.tickAt(-6)).toBeCloseTo(12, 9);
    expect(buffer.tickAt(0)).toBeCloseTo(18, 9);
  });

  it('뒤로 갔다 다시 지나도 처음 지난 틱이다', () => {
    const buffer = filled([0, 8, 16, 24, 12, 4, 10, 20, 30].map((distance, k) => straight(k * 8, distance)));
    expect(buffer.distanceAt(40)).toBe(4);
    expect(buffer.tickAt(20)).toBeCloseTo(20, 9);
    expect(buffer.tickAt(24)).toBe(24);
    expect(buffer.tickAt(25)).toBeCloseTo(60, 9);
  });

  it('오래전에 지난 거리도 판이 끝날 때까지 안다', () => {
    const buffer = filled(lap.samples);
    for (let tick = 600; tick < lap.frames.length - 1; tick += 97) expect(Math.abs(buffer.tickAt(lap.distance[tick]!)! - tick)).toBeLessThan(0.5);
  });

  it('두 브라우저의 인터넷이 따로 멎어도, 아무리 벌어진 간격이든 똑같이 낸다', () => {
    /** 60fps로 그 장면까지 온 것을 모두 넣고, 새로 견줄 수 있는 틱마다 뒤차가 17~30초 뒤에 지날 때의 답을 적는다(RoomOrder처럼). */
    const answers = (net: Net, seed: number): (number | undefined)[] => {
      const buffer = new LivePoseBuffer(), mail = deliver(lap, net, seed), out: (number | undefined)[] = [];
      for (let t = 0, k = 0, tick = 0; k < mail.length; t += 1000 / 60) {
        for (; k < mail.length && mail[k]!.at <= t; k++) buffer.push(mail[k]!.samples, mail[k]!.at * MS);
        for (; tick <= buffer.lastTick; tick += 8) for (const behind of [2050, 2390, 3000, 3600]) if (tick > behind) out.push(buffer.tickAt(lap.distance[tick - behind]!));
      }
      return out;
    };
    const calm = answers({ hz: 10, lag: 11, jitter: 10 }, 1);
    expect(answers({ hz: 10, lag: 80, jitter: 30, stalls: [[25_000, 28_000], [45_000, 48_000]] }, 2)).toEqual(calm);
    expect(calm).not.toContain(undefined);
  });
});
