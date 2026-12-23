import { describe, expect, it } from 'vitest';
import { buildRacingLine, type RacingLine } from '../../sim/ai/racingLine';
import { buildTrack, type Track } from '../../sim/track/track';
import { ALPINE_CIRCUIT, ALPINE_ORIGIN } from './alpine';
import { CITY_CIRCUIT } from './city';
import { COAST_CIRCUIT } from './coast';

const track = buildTrack(ALPINE_CIRCUIT.layout);
const LINE = { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 };
const line = buildRacingLine(track, LINE);
const slowest = (l: RacingLine): number => l.speed.reduce((a, b) => Math.min(a, b), Infinity);
const at = (s: number): number => Math.round(s / track.spacing) % track.count;

function minRadius(t: Track): number {
  let k = 0;
  for (let i = 0; i < t.count; i++) k = Math.max(k, Math.abs(t.curvature[i]!));
  return 1 / k;
}

describe('알프스 밸리 서킷 레이아웃', () => {
  it('길이 3.6~3.8km, 가장 좁은 코너 반지름 40~50m(헤어핀 넷)', () => {
    expect(track.length).toBeGreaterThan(3600);
    expect(track.length).toBeLessThan(3800);
    expect(minRadius(track)).toBeGreaterThan(40);
    expect(minRadius(track)).toBeLessThan(50);
  });

  it('도로 폭 14m, 길옆 5.5m 이상(헤어핀 8m)이고 길옆은 풀이다', () => {
    let widest = 0;
    for (let i = 0; i < track.count; i++) {
      expect(track.halfWidth[i]! * 2).toBeCloseTo(14, 5);
      for (const w of [track.wallLeft[i]!, track.wallRight[i]!]) {
        expect(w - track.halfWidth[i]!).toBeGreaterThanOrEqual(5.5);
        widest = Math.max(widest, w - track.halfWidth[i]!);
      }
    }
    expect(widest).toBeGreaterThan(7.9);
    expect(ALPINE_CIRCUIT.layout.defaultRunoffSurface).toBe('grass');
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

  it('산길이지만 가파르지 않다: 20m 구간 경사 8% 이하, 고저 차 55~65m', () => {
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
    expect(hi - lo).toBeGreaterThan(55);
    expect(hi - lo).toBeLessThan(65);
  });

  it('출발선 앞뒤(180~340m)는 곧고, 그 뒤로는 반지름 200m로 살짝만 휜다 — 200~410m는 경사 1%, 450m까지 2% 남짓(관중석·피트 자리)', () => {
    for (let s = 200; s < 440; s += 10) {
      expect(Math.abs(track.curvature[at(s)]!)).toBeLessThan(s < 340 ? 0.002 : 1 / 200);
      expect(Math.abs(track.py[at(s + 20)]! - track.py[at(s)]!) / 20).toBeLessThan(s < 400 ? 0.013 : 0.022);
    }
    expect(ALPINE_CIRCUIT.startS).toBeGreaterThan(280);
    expect(ALPINE_CIRCUIT.startS).toBeLessThan(340);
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

  it('난이도는 두 코스의 중간: 레이싱 라인 최저 속도가 도심보다 높고 해안보다 낮다', () => {
    const v = slowest(line);
    expect(v).toBeGreaterThan(slowest(buildRacingLine(buildTrack(CITY_CIRCUIT.layout), LINE)) * 1.25);
    expect(v).toBeLessThan(slowest(buildRacingLine(buildTrack(COAST_CIRCUIT.layout), LINE)) * 0.8);
  });

  it('원점은 실제 자리(스위스 LV95, 그린델발트 북쪽 비탈)', () => {
    expect(ALPINE_ORIGIN).toEqual({ lv95E: 2647211.97, lv95N: 1165171.06, elevation: 1240 });
  });
});
