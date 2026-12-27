import { describe, expect, it } from 'vitest';
import { CANYON_CIRCUIT } from '../../data/tracks/canyon';
import { CITY_CIRCUIT } from '../../data/tracks/city';
import { buildTrack } from '../track/track';
import { buildRacingLine, linePoint, RIVAL_LINE, rivalLine } from './racingLine';

const track = buildTrack(CITY_CIRCUIT.layout);
const line = buildRacingLine(track, { margin: 1.4, lateralAccel: 11, brakeAccel: 9, topSpeed: 90 });

describe('buildRacingLine', () => {
  it('주행선은 도로 폭 안(가장자리 여유 포함)에 있다', () => {
    for (let i = 0; i < track.count; i++) {
      expect(Math.abs(line.offset[i]!)).toBeLessThanOrEqual(track.halfWidth[i]! - 1.4 + 1e-3);
    }
  });

  // 처음엔 '곡률 절댓값 합'으로 쟀지만, 90° 코너는 반지름과 상관없이 90°를 돌므로 합은 줄지 않는다.
  // 실제 목표는 코너 반지름을 키워 더 빨리 도는 것이므로 큰 곡률(상위 5%)과 예상 랩타임으로 본다.
  it('코너가 덜 날카롭다(곡률 상위 5% 값이 중앙선보다 25% 이상 작다)', () => {
    const p95 = (a: ArrayLike<number>) => Array.from(a, Math.abs).sort((x, y) => x - y)[Math.floor(a.length * 0.95)]!;
    expect(p95(line.curvature)).toBeLessThan(p95(track.curvature) * 0.75);
  });

  it('주행선의 예상 랩타임이 중앙선보다 3% 이상 빠르다', () => {
    const center = buildRacingLine(track, { margin: 1.4, lateralAccel: 11, brakeAccel: 9, topSpeed: 90, iterations: 0 });
    const lap = (l: typeof line) => Array.from(l.speed).reduce((a, v) => a + track.spacing / v, 0);
    expect(lap(line)).toBeLessThan(lap(center) * 0.97);
  });

  // 시케인에서는 주행선이 도로를 비스듬히 가로질러 옆 이동이 1m당 0.5m까지 커지는 게 정상이다.
  // 매끄러움은 '꺾임이 없는가' = 곡률이 이웃 샘플 사이에서 조금씩만 변하는가로 본다.
  it('주행선에 꺾임이 없다(곡률이 1m마다 조금씩만 변한다)', () => {
    for (let i = 0; i < track.count; i++) {
      const j = (i + 1) % track.count;
      expect(Math.abs(line.curvature[j]! - line.curvature[i]!)).toBeLessThan(0.004);
    }
  });

  it('목표 속도는 코너 한계(√(a/κ))와 제동 한계를 넘지 않는다', () => {
    for (let i = 0; i < track.count; i++) {
      const k = Math.abs(line.curvature[i]!);
      expect(line.speed[i]!).toBeLessThanOrEqual(Math.sqrt(11 / Math.max(k, 1e-6)) + 1e-3);
      const j = (i + 1) % track.count;
      const decel = (line.speed[i]! ** 2 - line.speed[j]! ** 2) / (2 * track.spacing);
      expect(decel).toBeLessThanOrEqual(9 + 1e-3);
    }
  });

  it('긴 직선에서는 최고속도 근처, 헤어핀에서는 훨씬 느리다', () => {
    const max = Math.max(...line.speed);
    const min = Math.min(...line.speed);
    expect(max).toBeGreaterThan(70);
    expect(min).toBeLessThan(25);
  });

  it('linePoint는 주행선 위 점(중앙선에서 offset만큼 왼쪽)', () => {
    const i = 100;
    const p = linePoint(track, line, i);
    expect(p.x).toBeCloseTo(track.px[i]! + track.lx[i]! * line.offset[i]!, 6);
    expect(p.z).toBeCloseTo(track.pz[i]! + track.lz[i]! * line.offset[i]!, 6);
  });
});

describe('언덕 꼭대기(crests)', () => {
  const canyon = buildTrack(CANYON_CIRCUIT.layout);
  const plain = buildRacingLine(canyon, RIVAL_LINE);
  const wary = buildRacingLine(canyon, { ...RIVAL_LINE, crests: true });
  const at = (s: number): number => Math.round(s / canyon.spacing);

  it('꼭대기에서 바로 꺾는 자리(협곡 입구)는 속도를 낮추고, 어디서도 더 빨라지지 않는다. 주행선은 그대로다', () => {
    expect(wary.speed[at(665)]!).toBeLessThan(plain.speed[at(665)]! * 0.95);
    for (let i = 0; i < canyon.count; i++) expect(wary.speed[i]!).toBeLessThanOrEqual(plain.speed[i]!);
    expect(wary.offset).toEqual(plain.offset);
  });

  it('평평한 길에서는 한 비트도 바뀌지 않는다', () => {
    const flat = buildTrack({ ...CANYON_CIRCUIT.layout, points: CANYON_CIRCUIT.layout.points.map((p) => ({ ...p, y: 0 })) });
    expect(buildRacingLine(flat, { ...RIVAL_LINE, crests: true }).speed).toEqual(buildRacingLine(flat, RIVAL_LINE).speed);
  });

  it('상대 차의 주행선은 서킷이 정한다: 켜지 않은 서킷은 전과 같다', () => {
    expect(rivalLine(track, CITY_CIRCUIT)).toEqual(buildRacingLine(track, RIVAL_LINE));
    expect(rivalLine(canyon, CANYON_CIRCUIT)).toEqual(wary);
    expect(wary.crest!.some((k) => k > 0)).toBe(true);
    expect(plain.crest).toBeUndefined();
  });
});
