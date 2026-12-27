import { describe, expect, it } from 'vitest';
import { buildRacingLine, type RacingLine } from '../../sim/ai/racingLine';
import { buildTrack, type Track } from '../../sim/track/track';
import { CITY_CIRCUIT } from './city';
import { COAST_CIRCUIT } from './coast';

const track = buildTrack(COAST_CIRCUIT.layout);

function minRadius(t: Track): number {
  let r = Infinity;
  for (let i = 0; i < t.count; i++) {
    const k = Math.abs(t.curvature[i]!);
    if (k > 1e-6) r = Math.min(r, 1 / k);
  }
  return r;
}

describe('Crescent Bay Circuit 레이아웃', () => {
  it('길이 3.0~3.6km', () => {
    expect(track.length).toBeGreaterThan(3000);
    expect(track.length).toBeLessThan(3600);
  });

  it('가장 좁은 코너 반지름 80m 이상(직각·헤어핀 없음)', () => {
    expect(minRadius(track)).toBeGreaterThanOrEqual(80);
  });

  it('100m 안에서 방향이 60° 넘게 꺾이지 않는다', () => {
    const win = Math.round(100 / track.spacing);
    let minDot = Infinity;
    for (let i = 0; i < track.count; i++) {
      const j = (i + win) % track.count;
      minDot = Math.min(minDot, track.tx[i]! * track.tx[j]! + track.tz[i]! * track.tz[j]!);
    }
    expect(minDot).toBeGreaterThan(Math.cos((60 * Math.PI) / 180));
  });

  it('도로 폭 16m, 런오프 8m 이상(바다 쪽 해안 구간 s ≥ 2100의 오른쪽만 2.5m 안팎: 2.2m 이상)', () => {
    let seaMin = Infinity;
    for (let i = 0; i < track.count; i += 5) {
      expect(track.halfWidth[i]! * 2).toBeGreaterThanOrEqual(15.9);
      expect(track.wallLeft[i]! - track.halfWidth[i]!).toBeGreaterThanOrEqual(8);
      const right = track.wallRight[i]! - track.halfWidth[i]!;
      if (i * track.spacing < 2100) expect(right).toBeGreaterThanOrEqual(8);
      else {
        expect(right).toBeGreaterThanOrEqual(2.2);
        seaMin = Math.min(seaMin, right);
      }
    }
    // 해안 구간은 벽이 도로 가까이 온다(바다가 더 보이게).
    expect(seaMin).toBeLessThan(3);
  });

  it('서로 다른 구간의 도로·벽이 겹치지 않는다(입체 교차 없음)', () => {
    let overlaps = 0;
    for (let i = 0; i < track.count; i += 3) {
      for (let j = i + 3; j < track.count; j += 3) {
        const sep = Math.min(j - i, track.count - (j - i)) * track.spacing;
        if (sep < 120) continue;
        const d = Math.hypot(track.px[i]! - track.px[j]!, track.pz[i]! - track.pz[j]!);
        const need = Math.max(track.wallLeft[i]!, track.wallRight[i]!) + Math.max(track.wallLeft[j]!, track.wallRight[j]!) + 2;
        if (d < need) overlaps++;
      }
    }
    expect(overlaps).toBe(0);
  });

  it('출발선이 직선 위에 있다(앞뒤 ±60 샘플 곡률 거의 0)', () => {
    const i = Math.round(COAST_CIRCUIT.startS / track.spacing);
    for (let k = -60; k <= 60; k += 10) {
      expect(Math.abs(track.curvature[(i + k + track.count) % track.count]!)).toBeLessThan(0.002);
    }
  });

  it('레이싱 라인 최저 속도가 도심보다 훨씬 높다(쉬움의 수치 기준)', () => {
    const opts = { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 };
    const minV = (l: RacingLine): number => l.speed.reduce((a, b) => Math.min(a, b), Infinity);
    const coast = minV(buildRacingLine(track, opts));
    const city = minV(buildRacingLine(buildTrack(CITY_CIRCUIT.layout), opts));
    expect(coast).toBeGreaterThan(28); // ≈100km/h
    expect(coast).toBeGreaterThan(city * 1.8);
  });

  it('출발 직선이 서쪽 x=0 위를 +z로 달린다(도심 코스와 같은 방향)', () => {
    const i = Math.round(COAST_CIRCUIT.startS / track.spacing);
    expect(Math.abs(track.px[i]!)).toBeLessThan(1);
    expect(track.tz[i]!).toBeGreaterThan(0.99);
  });

  it('남쪽 해안 스위퍼는 방파제 위 도로: 수면(−1.2)보다 3.5~4.2m 위(노면 y 2.3~3.0)', () => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < track.count; i++) {
      if (track.pz[i]! >= -150) continue;
      lo = Math.min(lo, track.py[i]!);
      hi = Math.max(hi, track.py[i]!);
    }
    expect(lo).toBeGreaterThanOrEqual(2.3);
    expect(hi).toBeLessThanOrEqual(3.0);
    let minY = Infinity;
    for (let i = 0; i < track.count; i++) minY = Math.min(minY, track.py[i]!);
    expect(minY).toBeGreaterThanOrEqual(2.3);
  });

  it('오르내림이 완만하다(20m 구간 경사 2.5% 이하)', () => {
    const w = Math.round(20 / track.spacing);
    let grade = 0;
    for (let i = 0; i < track.count; i++) grade = Math.max(grade, Math.abs(track.py[(i + w) % track.count]! - track.py[i]!) / 20);
    expect(grade).toBeLessThanOrEqual(0.025);
  });

  it('기본(1번) 트랙: 트랙 목록 맨 앞, 그 뒤는 알프스 → 협곡 → 도심(사용자 결정 2026-12-26)', async () => {
    const { TRACKS } = await import('./index');
    expect(TRACKS.map((t) => t.id)).toEqual(['coast', 'alpine', 'canyon', 'city', 'proving']);
  });
});
