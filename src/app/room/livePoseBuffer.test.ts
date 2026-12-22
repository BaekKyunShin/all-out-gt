import { describe, expect, it } from 'vitest';
import { POSE_RECOVERED, type PoseSample } from '../../online/room/poseCodec';
import { createGhostPose, GhostPlayback } from '../../sim/race/ghostPlayback';
import { MOTION_EVERY } from '../../sim/race/ghostTypes';
import { LivePoseBuffer } from './livePoseBuffer';
import { deliver, errors, fixtureLap, jolts, MS, quantile, truthAt, watch, type Net } from './livePoseTestKit';

const lap = fixtureLap();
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
      const p = buffer.poseAt(now - 30, createGhostPose());
      expect(buffer.fadeAt(now - 30)).toBe(1);
      if (now < 30) expect(Math.hypot(p.x - x, p.z - z)).toBeLessThan(0.001);
    }
    expect([60, 90, 120].map((tick) => silent.fadeAt(tick))).toEqual([1, 0.5, 0]);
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

  it('실제 주행에서도 복귀하는 차가 보이는 채로 튀지 않는다', () => {
    const drive = fixtureLap([2400, 5000]);
    for (const net of [{ hz: 10, lag: 80, jitter: 30 }, { hz: 5, lag: 200, jitter: 80 }]) expect(Math.max(...jolts(watch(drive, net)))).toBeLessThan(0.12);
  });
});

describe('표본이 늦을 때', () => {
  it('마지막 표본 뒤로 0.5초는 이어 가고, 다음 0.5초에 걸쳐 옅어진다', () => {
    const buffer = filled(line(0, 80));
    expect(xAt(buffer, 140)).toBeCloseTo(70, 6);
    expect(buffer.fadeAt(140)).toBe(1);
    expect(buffer.fadeAt(170)).toBeCloseTo(0.5, 9);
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

  it('벽에 부딪힌 순간 표본이 끊겨도, 줄던 기세대로 뒤로 날아가지 않는다', () => {
    const buffer = filled([...line(0, 80), straight(88, 41)]); // 시속 216km로 달리다 8틱에 1m
    for (let tick = 88; tick < 208; tick += 4) {
      expect(xAt(buffer, tick)).toBeGreaterThanOrEqual(41);
      expect(xAt(buffer, tick)).toBeLessThan(57);
    }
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

  it('0.3초 끊김: 굽이든 직선이든 옅어지지 않고, 되살아날 때 튀지 않는다', () => {
    for (let from = 2000; from < 70_000; from += 1700) {
      const shots = watch(lap, { ...net, stalls: [[from, from + 300]] }, { from: from - 500, to: from + 2000 });
      const { slip, spin } = errors(lap, shots);
      expect(Math.min(...shots.map((s) => s.fade))).toBe(1);
      expect(Math.max(...jolts(shots))).toBeLessThan(0.12);
      expect(Math.max(...slip)).toBeLessThan(0.2);
      expect(Math.max(...spin)).toBeLessThan(0.09); // 벽에 부딪혀 도는 순간. 끊기지 않아도 0.08이다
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
    const { off, slip } = errors(lap, shots.slice(back));
    expect(Math.max(...off)).toBeLessThan(0.05);
    expect(Math.max(...slip)).toBeLessThan(0.05);
    shots.slice(1).forEach((s, i) => expect(Math.abs(s.fade - shots[i]!.fade)).toBeLessThan(0.3));
    expect(shots.at(-1)!.fade).toBe(1);
  });

  it('결승 뒤 표본이 끊기면 가던 길로 옅어지고 돌아오지 않는다', () => {
    const shots = watch(lap, net, { from: 73_000, to: 78_000 });
    const gone = shots.findIndex((s) => s.fade === 0);
    expect(gone).toBeGreaterThan(0);
    expect(shots.slice(gone).every((s) => s.fade === 0)).toBe(true);
    shots.slice(1, gone).forEach((s, i) => expect(s.pose.speed > 5 && s.pose.x === shots[i]!.pose.x && s.pose.z === shots[i]!.pose.z).toBe(false));
  });
});

describe('들쭉날쭉한 지연', () => {
  it.each([{ lag: 11, jitter: 10 }, { lag: 80, jitter: 30 }, { lag: 200, jitter: 80 }])('$lag ± $jitter ms: 다음 표본이 아직 없는 장면이 40에 하나를 넘지 않고, 있어도 티가 나지 않는다', ({ lag, jitter }) => {
    for (const hz of [10, 5]) {
      const shots = watch(lap, { hz, lag, jitter }, { from: 5000 });
      expect(shots.filter((s) => s.late).length / shots.length).toBeLessThan(0.025);
      expect(Math.min(...shots.map((s) => s.fade))).toBe(1);
      expect(quantile(errors(lap, shots).off, 0.99)).toBeLessThan(0.02);
      expect(quantile(jolts(shots), 0.99)).toBeLessThan(0.015); // 참값은 0.011. 지연을 켰다 껐다 하며 맞추면 0.02를 넘는다
    }
  });

  it('지연의 한계(0.45초)로 모자란 인터넷에서도 옅어지거나 튀지 않는다', () => {
    for (const hz of [10, 5]) {
      const shots = watch(lap, { hz, lag: 400, jitter: 160 }, { from: 5000 });
      expect(shots.filter((s) => s.late).length / shots.length).toBeGreaterThan(0.5);
      expect(Math.min(...shots.map((s) => s.fade))).toBe(1);
      expect(quantile(jolts(shots), 0.99)).toBeLessThan(0.05);
      expect(Math.max(...jolts(shots))).toBeLessThan(0.15);
    }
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
