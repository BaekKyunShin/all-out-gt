import { describe, expect, it } from 'vitest';
import { buildRacingLine, type RacingLine } from '../../sim/ai/racingLine';
import { buildTrack } from '../../sim/track/track';
import { CANYON_CIRCUIT, CANYON_ORIGIN } from './canyon';
import { CITY_CIRCUIT } from './city';
import { COAST_CIRCUIT } from './coast';

const track = buildTrack(CANYON_CIRCUIT.layout);
const LINE = { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 };
const line = buildRacingLine(track, LINE);
const slowest = (l: RacingLine): number => l.speed.reduce((a, b) => Math.min(a, b), Infinity);
const at = (s: number): number => Math.round(s / track.spacing) % track.count;

describe('레드 캐니언 서킷 레이아웃', () => {
  it('길이 3.75~3.82km, 가장 좁은 코너(바위탑 헤어핀) 반지름 33~40m', () => {
    expect(track.length).toBeGreaterThan(3750);
    expect(track.length).toBeLessThan(3820);
    let k = 0;
    for (let i = 0; i < track.count; i++) k = Math.max(k, Math.abs(track.curvature[i]!));
    expect(1 / k).toBeGreaterThan(33);
    expect(1 / k).toBeLessThan(40);
  });

  it('도로 폭 14m, 길옆 5.5m 이상(급한 코너 8m 이상)이고 길옆은 흙이다', () => {
    let widest = 0;
    for (let i = 0; i < track.count; i++) {
      expect(track.halfWidth[i]! * 2).toBeCloseTo(14, 5);
      for (const w of [track.wallLeft[i]!, track.wallRight[i]!]) {
        expect(w - track.halfWidth[i]!).toBeGreaterThanOrEqual(5.5);
        widest = Math.max(widest, w - track.halfWidth[i]!);
      }
    }
    expect(widest).toBeGreaterThan(7.9);
    expect(CANYON_CIRCUIT.layout.defaultRunoffSurface).toBe('dirt');
  });

  it('서로 다른 구간의 도로·벽이 겹치지 않는다(입체 교차 없음)', () => {
    let overlaps = 0;
    for (let i = 0; i < track.count; i += 3) {
      for (let j = i + 3; j < track.count; j += 3) {
        if (Math.min(j - i, track.count - (j - i)) * track.spacing < 120) continue;
        const d = Math.hypot(track.px[i]! - track.px[j]!, track.pz[i]! - track.pz[j]!);
        if (d < Math.max(track.wallLeft[i]!, track.wallRight[i]!) + Math.max(track.wallLeft[j]!, track.wallRight[j]!) + 2) overlaps++;
      }
    }
    expect(overlaps).toBe(0);
  });

  it('협곡으로 내려갔다 올라온다: 고저 차 85~95m, 20m 구간 경사 8% 이하', () => {
    const w = Math.round(20 / track.spacing);
    let grade = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < track.count; i++) {
      grade = Math.max(grade, Math.abs(track.py[(i + w) % track.count]! - track.py[i]!) / 20);
      lo = Math.min(lo, track.py[i]!);
      hi = Math.max(hi, track.py[i]!);
    }
    expect(grade).toBeLessThanOrEqual(0.08);
    expect(hi - lo).toBeGreaterThan(85);
    expect(hi - lo).toBeLessThan(95);
  });

  it('출발 직선(180~540m)은 곧고, 출발선 둘레(180~400m)는 거의 평지다: 경사 1.3% 이하(관중석·피트 자리)', () => {
    for (let s = 180; s < 540; s += 10) {
      expect(Math.abs(track.curvature[at(s)]!), `${s}m`).toBeLessThan(0.002);
      if (s <= 380) expect(Math.abs(track.py[at(s + 20)]! - track.py[at(s)]!) / 20, `${s}m`).toBeLessThan(0.013);
    }
    expect(CANYON_CIRCUIT.startS).toBeGreaterThan(320);
    expect(CANYON_CIRCUIT.startS).toBeLessThan(380);
  });

  it('길옆 폭은 서서히 바뀐다: 벽이 갑자기 튀어나와 차가 정면으로 받지 않는다(10m에 1.3m 안)', () => {
    const w = Math.round(10 / track.spacing);
    for (let i = 0; i < track.count; i++) {
      for (const wall of [track.wallLeft, track.wallRight]) expect(Math.abs(wall[(i + w) % track.count]! - wall[i]!), `${Math.round(i * track.spacing)}m`).toBeLessThan(1.3);
    }
  });

  it('언덕 꼭대기에서 차가 뜨지 않는다: 레이싱 라인 속도로 넘을 때 필요한 구심력이 중력의 65% 이하', () => {
    // 세로 곡률은 20m 간격 세 점으로(차 길이보다 짧은 보간 떨림은 서스펜션이 삼킨다).
    const w = Math.round(20 / track.spacing);
    let worst = 0;
    for (let i = 0; i < track.count; i++) {
      const y0 = track.py[(i - w + track.count) % track.count]!;
      const y2 = track.py[(i + w) % track.count]!;
      const k = -(y0 - 2 * track.py[i]! + y2) / 400;
      worst = Math.max(worst, (k * Math.min(line.speed[i]!, 75) ** 2) / 9.81);
    }
    expect(worst).toBeLessThan(0.65);
  });

  it('난이도는 해안과 도심 사이: 레이싱 라인 최저 속도가 도심보다 높고 해안보다 낮다', () => {
    const v = slowest(line);
    expect(v).toBeGreaterThan(slowest(buildRacingLine(buildTrack(CITY_CIRCUIT.layout), LINE)) * 1.25);
    expect(v).toBeLessThan(slowest(buildRacingLine(buildTrack(COAST_CIRCUIT.layout), LINE)) * 0.8);
  });

  it('원점은 실제 자리(UTM 12N, 미국 유타)', () => {
    expect(CANYON_ORIGIN).toEqual({ utm12E: 622022.373, utm12N: 4276633.252, elevation: 1320 });
  });
});
