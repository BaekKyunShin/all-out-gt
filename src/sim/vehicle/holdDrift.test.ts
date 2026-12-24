import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { SURFACE_GRIP } from '../../data/challenge';
import { assistsFor } from './assistLevels';
import { bend, brakedTurn, cruising, drive, gripSlideDeg, hitWall, holdDrift, ninety, release, slideDeg, sliding, speedKmh, type DriftCase } from './driftMeasure';
import { emptyInput, type DriverInput } from './types';
import { slopeTrack } from './testTracks';
import { Vehicle } from './vehicle';
import { calibrate } from './calibrate';

/**
 * 누르는 동안만 드리프트(사용자 결정 2026-12-24, docs/plans/2026-12-24-hold-drift-design.md 4절 합격 기준).
 * Space를 누르는 동안만 미끄러지고, 떼면 ↑와 방향키를 누르고 있어도 곧 그립 주행으로 돌아온다. 도는 폭은 그냥 돌 때와 비슷하다.
 */
const SPEEDS = [100, 150, 200];
const TURN: Partial<DriverInput> = { steer: -1, throttle: 1 };
const HOLD: Partial<DriverInput> = { ...TURN, handbrake: true };

/** 그 차의 속도 × 노면 아홉 경우. 이름은 실패 문장에 쓴다. */
function casesOf(id: string): { c: DriftCase; name: string }[] {
  return Object.entries(SURFACE_GRIP).flatMap(([surface, grip]) => SPEEDS.map((kmh) => ({ c: { id, kmh, grip }, name: `${id} 시속 ${kmh}km ${surface}` })));
}

describe('떼면 곧 풀린다(↑와 방향키는 누른 채)', () => {
  for (const { id } of CARS) {
    it(`${id}: 0.1·0.5·1.5초 눌렀다 떼면 0.6초 안에 그냥 돌 때의 각 + 3° 안으로 들어오고 4초 동안 다시 미끄러지지 않는다`, () => {
      for (const { c, name } of casesOf(id)) {
        const limit = gripSlideDeg(c) + 3;
        for (const hold of [0.1, 0.5, 1.5]) {
          const r = release(sliding(c, hold), c, limit);
          expect(r.settle, `${name} ${hold}초: 풀리는 시간`).toBeLessThan(0.6);
          expect(r.modeTime, `${name} ${hold}초: 뗀 뒤 드리프트 모드`).toBe(0);
        }
      }
    });

    it(`${id}: 매끄럽게 풀린다 — 반대쪽으로 5° 넘게 넘어가지 않고 요가 튀지 않는다`, () => {
      for (const { c, name } of casesOf(id)) {
        for (const hold of [0.1, 0.5, 1.5]) {
          const r = release(sliding(c, hold), c, 0);
          expect(r.opposite, `${name} ${hold}초: 반대쪽 각`).toBeLessThan(5);
          // 견줄 값: 드리프트 없이 왼쪽·오른쪽으로 확 꺾을 때 마른 노면에서 차마다 최대 16~29rad/s²(driftMeasure의 gripYawJolt).
          expect(r.yawJolt, `${name} ${hold}초: 요 각가속도`).toBeLessThan(24);
          expect(r.yawStep, `${name} ${hold}초: 떼는 틱의 요 각가속도 변화`).toBeLessThan(8);
        }
      }
    });

    it(`${id}: ↑를 떼도, 방향키를 놓아도, 반대로 꺾어도 1초 안에 풀린다`, () => {
      for (const { c, name } of casesOf(id)) {
        const limit = gripSlideDeg(c) + 3;
        const after = { '방향키만': { steer: -1 }, '↑만': { throttle: 1 }, '반대로': { steer: 1, throttle: 1 }, '모두 놓음': {} };
        for (const [what, input] of Object.entries(after)) {
          const r = release(sliding(c, 1.2), c, limit, input, 3);
          expect(r.settle, `${name} ${what}`).toBeLessThan(1);
          expect(r.modeTime, `${name} ${what}: 드리프트 모드`).toBe(0);
        }
      }
    });
  }
});

describe('누르는 동안', () => {
  for (const { id } of CARS) {
    it(`${id}: 3초 넘게 18~45°로 이어지고 돌아 버리지 않는다`, () => {
      for (const { c, name } of casesOf(id)) {
        const h = holdDrift(c, 3.5);
        expect(h.modeTime, `${name}: 이어진 시간`).toBeGreaterThan(3);
        expect(h.lo, `${name}: 가장 작은 각`).toBeGreaterThan(18);
        expect(h.hi, `${name}: 가장 큰 각`).toBeLessThan(45);
      }
    });

    it(`${id}: 90도 꺾일 때까지 나간 거리가 그냥 돌 때와 비슷하고(15% 안), 속도가 조금 더 줄어 그냥 도는 쪽이 빠르다`, () => {
      for (const { c, name } of casesOf(id)) {
        const grip = ninety(c, false);
        const slide = ninety(c, true);
        // 눈길 시속 100km 부가티만 0.98배다(그냥 돌 때 뒷바퀴가 아직 한계에 닿지 않아 조금 넓게 돈다).
        expect(slide.ahead / grip.ahead, `${name}: 나간 거리 배수`).toBeGreaterThan(0.97);
        expect(slide.ahead / grip.ahead, `${name}: 나간 거리 배수`).toBeLessThan(1.15);
        // 젖은 길·눈길에서는 90도를 도는 데 3~5초가 걸려 차마다의 작은 차이가 쌓인다.
        const [lo, hi] = c.grip === SURFACE_GRIP.dry ? [0, 12.5] : [-3, 15.5];
        expect(grip.kmh - slide.kmh, `${name}: 그냥 돌 때보다 느린 만큼`).toBeGreaterThan(lo);
        expect(grip.kmh - slide.kmh, `${name}: 그냥 돌 때보다 느린 만큼`).toBeLessThan(hi);
        expect(slide.seconds, `${name}: 걸린 시간`).toBeGreaterThan(grip.seconds);
      }
    });

    it(`${id}: 방향키를 놓으면 펴지고(반대쪽 5° 안), 반대로 꺾으면 1초 안에 반대쪽 드리프트로 넘어간다`, () => {
      for (const { c, name } of casesOf(id)) {
        const straight = sliding(c, 1.2);
        let opposite = 0;
        const letGo = { throttle: 1, handbrake: true };
        drive(straight, c, 1, letGo, () => (opposite = Math.max(opposite, -slideDeg(straight))));
        expect(opposite, `${name}: 방향키를 놓고 1초까지 반대쪽 각`).toBeLessThan(5);
        // 그 뒤로도 누르고 있으면 뒷바퀴가 다시 잠겨 조금 흔들린다(직진 핸드브레이크와 같다).
        drive(straight, c, 2, letGo, () => (opposite = Math.max(opposite, Math.abs(slideDeg(straight)))));
        expect(opposite, `${name}: 계속 누를 때 가장 큰 각`).toBeLessThan(13);

        const swap = sliding(c, 1.2);
        let at = Infinity;
        let far = 0;
        drive(swap, c, 2.5, { steer: 1, throttle: 1, handbrake: true }, (t) => {
          const other = -slideDeg(swap);
          if (at === Infinity && other > 12) at = t;
          far = Math.max(far, other);
        });
        expect(at, `${name}: 반대쪽 12°까지`).toBeLessThan(1);
        expect(far, `${name}: 반대쪽 가장 큰 각`).toBeLessThan(48);
        expect(swap.driftMode, `${name}: 반대쪽 드리프트가 이어진다`).toBe(true);
      }
    });
  }

  it('부스트는 미끄러지는 동안에도 듣는다', () => {
    for (const { id } of CARS) {
      const c = { id, kmh: 150 };
      const [plain, boosted] = [false, true].map((nitro) => {
        const v = sliding(c, 0.5);
        drive(v, c, 1.5, { ...HOLD, nitro });
        return speedKmh(v);
      });
      expect(boosted! - plain!, id).toBeGreaterThan(3);
    }
  });
});

describe('누르는 동안 브레이크', () => {
  it('↑를 밟은 채라도 브레이크를 밟으면 밟지 않을 때보다 확실히 느려진다', () => {
    for (const { id } of CARS) {
      const c = { id, kmh: 150 };
      const [plain, braked] = [0, 1].map((brake) => {
        const v = sliding(c, 0.6);
        drive(v, c, 0.8, { ...HOLD, brake });
        return speedKmh(v);
      });
      expect(plain! - braked!, id).toBeGreaterThan(12);
    }
  });
});

describe('브레이크와 함께', () => {
  // 드리프트로 짧게 도는 비결이 되면 안 된다(사용자 결정: 깔끔하게 도는 쪽이 살짝 빠르게). 견줄 값은 Space 없이 도는 두 방법 가운데 나은 쪽.
  for (const { id } of CARS) {
    it(`${id}: ↓를 밟고 꺾으며 Space를 눌러도 그냥 브레이크 밟고 도는 것보다 짧게도 빠르게도 돌지 않는다`, () => {
      for (const [surface, grip] of Object.entries(SURFACE_GRIP)) {
        for (const [kmh, to] of [[150, 90], [200, 100], [250, 130]] as const) {
          const c = { id, kmh, grip };
          const clean = [brakedTurn(c, to, 'turn'), brakedTurn(c, to, 'straight')];
          for (const how of ['drift', 'driftAll'] as const) {
            const r = brakedTurn(c, to, how);
            const name = `${id} ${surface} ${kmh}→${to}km/h ${how}`;
            expect(r.ahead / Math.min(clean[0]!.ahead, clean[1]!.ahead), `${name}: 거리`).toBeGreaterThan(0.97);
            expect(r.seconds - Math.min(clean[0]!.seconds, clean[1]!.seconds), `${name}: 시간`).toBeGreaterThan(-0.1);
          }
        }
      }
    });
  }

  it('↓를 밟은 채 곧게 가다 Space만 떼도 제동이 끊기거나 튀지 않는다', () => {
    for (const { id } of CARS) {
      const c = { id, kmh: 200 };
      const v = cruising(c);
      drive(v, c, 0.6, { brake: 1, handbrake: true });
      let kmh = speedKmh(v);
      const cut: number[] = [];
      drive(v, c, 0.4, { brake: 1 }, () => {
        cut.push((kmh - speedKmh(v)) / 3.6 * 120 / 9.81);
        kmh = speedKmh(v);
      });
      const jump = Math.max(...cut.slice(1).map((g, i) => Math.abs(g - cut[i]!)));
      expect(jump, `${id}: 한 틱에 바뀐 감속(g)`).toBeLessThan(0.12);
      expect(Math.min(...cut), `${id}: 가장 약한 감속(g)`).toBeGreaterThan(cut[0]! - 0.1);
    }
  });
});

describe('벽에 닿을 때', () => {
  const bends = [40, 80, 150].map((r) => bend(r));

  // 뒤로 밀려갈 때는 각과 회전의 관계가 뒤집혀, 각을 붙잡거나 푸는 힘이 거꾸로 회전을 키운다. 벽에 코부터 박고 돌 때 그렇게 된다.
  it('뒤로 밀려가는 동안에는 드리프트 보조가 회전을 키우지 않는다 — Space를 누르고 있어도, 막 떼었어도', () => {
    const START = 3;
    const spin = (id: string, after: Partial<DriverInput>): number => {
      const c = { id, kmh: 100 };
      const v = sliding(c, 0.6);
      // 달리던 방향은 그대로 두고 차만 반 바퀴 가까이 돌려 놓는다.
      v.yaw += Math.PI * 0.85;
      v.yawRate = START;
      v.refreshSpeed();
      let max = 0;
      drive(v, c, 0.4, after, () => (max = Math.max(max, Math.abs(v.yawRate))));
      return max;
    };
    // 타이어만으로도 0.2쯤 커지는 차가 있다. 보조가 거꾸로 밀면 15까지 커졌다.
    for (const { id } of CARS) {
      expect(spin(id, TURN), `${id}: 막 떼었을 때`).toBeLessThan(START + 0.5);
      expect(spin(id, HOLD), `${id}: 누르고 있을 때`).toBeLessThan(START + 0.5);
    }
  });

  for (const { id } of CARS) {
    it(`${id}: Space를 떼고 곧 벽에 닿아도 차 머리가 홱 돌지 않는다`, () => {
      let hits = 0;
      for (const [surface, grip] of Object.entries(SURFACE_GRIP)) {
        for (const kmh of [90, 120, 150]) {
          for (const track of bends) {
            for (const lateral of [-1, -3]) {
              for (const out of [0.15, 0.35]) {
                const r = hitWall({ id, kmh, grip }, track, lateral, out, 0.15, 0.55, 1.6);
                if (r.at < 0.56 || r.at > 1) continue;
                hits++;
                // 드리프트 없이 벽에 닿을 때 자세 제어가 한 틱에 바꾸는 폭이 최대 0.9rad/s다.
                expect(r.jolt, `${id} ${surface} 시속 ${kmh}km 자리 ${lateral} 각 ${out}: 한 틱의 요 각속도 변화`).toBeLessThan(0.9);
              }
            }
          }
        }
      }
      expect(hits, '떼고 곧 벽에 닿은 판').toBeGreaterThan(5);
    });
  }
});

describe('Space 없이는 드리프트가 없다', () => {
  for (const { id } of CARS) {
    it(`${id}: 꺾은 채 브레이크를 톡 쳐도 드리프트가 걸리지 않고 속도만 준다`, () => {
      const c = { id, kmh: 100 };
      const v = cruising(c);
      let peak = 0;
      let mode = false;
      const watch = (): void => {
        peak = Math.max(peak, Math.abs(slideDeg(v)));
        mode ||= v.driftMode;
      };
      drive(v, c, 0.15, { steer: -1, brake: 1 }, watch);
      const slowed = speedKmh(v);
      drive(v, c, 1.5, TURN, watch);
      expect(slowed).toBeLessThan(98);
      expect(mode).toBe(false);
      expect(peak).toBeLessThan(8);
    });
  }
});

describe('드리프트가 아닌 핸드브레이크는 그대로', () => {
  it('꺾지 않고 달리며 누르면 뒷바퀴가 잠긴 채 감속한다', () => {
    const c = { id: 'mazda-rx7', kmh: 150 };
    const v = cruising(c);
    drive(v, c, 2, { throttle: 0, handbrake: true }, () => {
      expect(v.wheels[2]!.locked && v.wheels[3]!.locked).toBe(true);
      expect(v.driftMode).toBe(false);
    });
    expect(speedKmh(v)).toBeLessThan(120);
    expect(Math.abs(slideDeg(v))).toBeLessThan(1);
  });

  it('드리프트를 편 뒤에도 계속 누르고 있으면 다시 잠겨 감속한다', () => {
    const c = { id: 'mazda-rx7', kmh: 150 };
    const v = sliding(c, 1);
    drive(v, c, 1.5, { handbrake: true });
    expect(v.wheels[2]!.locked).toBe(true);
    const before = speedKmh(v);
    drive(v, c, 1, { handbrake: true });
    expect(before - speedKmh(v)).toBeGreaterThan(10);
  });

  it('비탈에 세워 둔 차는 미끄러져 내려가지 않는다(드리프트하다 멈춘 뒤에도)', () => {
    const track = slopeTrack();
    const v = new Vehicle(calibrate(CARS[0]!));
    v.placeAt(track, 0);
    v.setSpeed(12);
    const env = { track, gripScale: 1, assists: assistsFor(0) };
    const step = (n: number, input: Partial<DriverInput>): void => {
      for (let i = 0; i < n; i++) v.step(1 / 120, { ...emptyInput(), ...input }, env);
    };
    step(40, HOLD);
    step(600, { handbrake: true });
    expect(Math.abs(v.speed)).toBeLessThan(0.05);
  });

  it('보조 「끔」: 드리프트 보조가 없어 누르는 내내 잠겨 있다', () => {
    const c = { id: 'mazda-rx7', kmh: 100, assists: assistsFor(2) };
    const v = cruising(c);
    drive(v, c, 0.3, TURN);
    drive(v, c, 0.7, HOLD, () => {
      expect(v.driftMode).toBe(false);
      // 바깥쪽 뒷바퀴(안쪽은 들려 하중이 없을 때가 있다)
      expect(v.wheels[3]!.locked).toBe(true);
    });
  });
});

describe('보조 「드리프트만」(자세·구동력 제어 끔)', () => {
  const assists = assistsFor(1);
  for (const { id } of CARS) {
    it(`${id}: 가속 페달까지 놓으면 떼고 0.6초 안에 풀리고, 가속하며 돌아도 돌아 버리지 않는다`, () => {
      for (const kmh of SPEEDS) {
        const c = { id, kmh, assists };
        for (const hold of [0.5, 1.5]) {
          const limit = gripSlideDeg({ id, kmh }) + 3;
          expect(release(sliding(c, hold), c, limit, { steer: -1 }, 0.7).settle, `${id} 시속 ${kmh}km ${hold}초: 풀리는 시간`).toBeLessThan(0.6);
          const after = sliding(c, hold);
          let far = 0;
          // 자세 제어가 없어 끝까지 꺾고 있으면 뒤가 다시 조금 밀리지만, 드리프트 보조가 잡아 돌아 버리지는 않는다.
          drive(after, c, 3, { steer: -1 }, (t) => (far = t > 0.7 ? Math.max(far, Math.abs(slideDeg(after))) : 0));
          expect(far, `${id} 시속 ${kmh}km ${hold}초: 페달을 놓은 채 가장 큰 각`).toBeLessThan(35);
          expect(release(sliding(c, hold), c, limit).peak, `${id} 시속 ${kmh}km ${hold}초: 가속하며 가장 큰 각`).toBeLessThan(60);
        }
      }
    });
  }

  it('가속해서 뒤가 미끄러지면 지금처럼 각을 붙잡는다(Space 없이)', () => {
    const c = { id: 'porsche-911-gt3-rs', kmh: 100, assists };
    const v = cruising(c);
    let mode = 0;
    let peak = 0;
    drive(v, c, 4, TURN, () => {
      if (v.driftMode) mode++;
      peak = Math.max(peak, Math.abs(slideDeg(v)));
    });
    expect(mode).toBeGreaterThan(60);
    expect(peak).toBeLessThan(60);
  });
});
