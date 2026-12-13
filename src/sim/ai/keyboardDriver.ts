import { SURFACE_GRIP } from '../../data/challenge';
import type { Track } from '../track/track';
import type { DriverInput } from '../vehicle/types';
import type { Vehicle } from '../vehicle/vehicle';
import { purePursuitSteer } from './purePursuit';
import { targetSpeed } from './testDriver';

/** 조향 키를 누르기 시작하는 문턱 · 놓는 문턱(순수 추종 조향의 비율) · 키를 바꾼 뒤 최소 유지 틱. */
const STEER_ON = 0.1;
const STEER_OFF = 0;
const STEER_HOLD = 12;
/** 목표 속도와의 차(m/s): 가속·제동을 바꾸는 폭, 부스트를 누르는·놓는 차. */
const SPEED_BAND = 2;
const BOOST_ON = 15;
const BOOST_OFF = 5;
/** 핸드브레이크: 앞 HB_LOOK m 안의 곡률이 이보다 크고(반지름 50m 미만) 이보다 빠르면(m/s) 조향 중에 당긴다. 당기는 틱 · 다시 당기기까지 쉬는 틱. */
const HB_CURVE = 0.02;
const HB_LOOK = 25;
const HB_SPEED = 12;
const HB_HOLD = 24;
const HB_REST = 120;

/**
 * 키보드처럼 0/±1만 누르는 각본 운전자(시험 도구 — 게임은 쓰지 않는다). 기록 도전 기준값(race/soloGolden.test.ts)과
 * 한 바퀴 조작 고정본(race/lapFixture.slow.test.ts)의 조작을 새로 만들 때만 돈다 — 만든 조작은 JSON에 저장하므로 이것을 고쳐도
 * 저장된 기준은 깨지지 않는다(다시 만들 때만 달라진다).
 * 순수 추종 조향을 데드존·히스테리시스로 −1/0/1로, 가속·제동은 앞 곡률로 정한 목표 속도로 0/1(가속 → 놓기 → 제동 사이에 폭을 둔다),
 * 목표보다 한참 느리면 부스트, 급한 굽이에 빠르게 들어가며 꺾는 중이면 핸드브레이크를 잠깐 당긴다(드리프트 보조·핸드브레이크 경로).
 * 바뀌는 틱이 적어 기록이 작다. gripScale = 목표 속도를 정할 노면 접지 배수(기본 마른 노면).
 */
export function keyboardDriver(track: Track, v: Vehicle, gripScale = SURFACE_GRIP.dry): (t: number, out: DriverInput) => void {
  let key = 0;
  let held = STEER_HOLD;
  let pedal: 'gas' | 'coast' | 'brake' = 'gas';
  let boost = false;
  /** 양수 = 당기는 중(남은 틱), 음수 = 쉬는 중(남은 틱). */
  let hb = 0;
  return (_t, out) => {
    const want = purePursuitSteer(v, track, Math.max(10, v.speed * 0.6), 0);
    held++;
    if (held >= STEER_HOLD) {
      const next = key === 0 ? (Math.abs(want) > STEER_ON ? Math.sign(want) : 0) : want * key > STEER_OFF ? key : 0;
      if (next !== key) {
        key = next;
        held = 0;
      }
    }
    const gap = targetSpeed(track, v, 0.8, gripScale) - v.speed;
    if (pedal === 'gas' && gap < 0) pedal = 'coast';
    else if (pedal === 'brake' && gap > 0) pedal = 'coast';
    else if (pedal === 'coast' && Math.abs(gap) > SPEED_BAND) pedal = gap > 0 ? 'gas' : 'brake';
    boost = pedal === 'gas' && gap > (boost ? BOOST_OFF : BOOST_ON);
    if (hb > 0) {
      if (--hb === 0) hb = -HB_REST;
    } else if (hb < 0) hb++;
    else if (key !== 0 && v.speed > HB_SPEED) {
      let k = 0;
      for (let d = 0; d < HB_LOOK; d += 2) k = Math.max(k, Math.abs(track.curvature[(Math.max(0, v.q.index) + Math.round(d / track.spacing)) % track.count]!));
      if (k > HB_CURVE) hb = HB_HOLD;
    }
    out.handbrake = hb > 0;
    out.steerMode = 'keyboard';
    out.steer = key;
    out.throttle = pedal === 'gas' ? 1 : 0;
    out.brake = pedal === 'brake' ? 1 : 0;
    out.nitro = boost;
  };
}
