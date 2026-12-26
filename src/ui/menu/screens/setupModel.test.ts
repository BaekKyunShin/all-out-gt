import { describe, expect, it } from 'vitest';
import { WEATHERS, type TimeOfDay, type Weather } from '../../../data/conditions';
import { TRACKS } from '../../../data/tracks';
import { CITY_CIRCUIT } from '../../../data/tracks/city';
import { PROVING_GROUND } from '../../../data/tracks/proving';
import type { RaceBests } from '../model';
import { bestLap, CAP_CHOICES, capSays, distanceCell, findCorners, gridCell, ROOM_LAP_CHOICES, selectableTracks, trackAspect, trackFactCells, trackFacts, trackHeadData, trackMap, weatherEffect } from './setupModel';

const DEG = Math.PI / 180;

/** 곡률 표본(1m 간격)을 조각으로 이어 붙인다: 직선 = straight(m), 굽이 = arc(반지름 m, 꺾는 각 °, 왼쪽 +). */
function profile(...parts: number[][]): number[] {
  return parts.flat();
}
const straight = (m: number): number[] => new Array<number>(m).fill(0);
function arc(radius: number, deg: number): number[] {
  const n = Math.round(radius * Math.abs(deg) * DEG);
  return new Array<number>(n).fill(Math.sign(deg) / radius);
}

describe('findCorners — 곡률에서 코너 세기', () => {
  it('직선 넷과 직각 굽이 넷으로 된 한 바퀴는 코너 넷', () => {
    const lap = profile(straight(200), arc(30, 90), straight(100), arc(30, 90), straight(200), arc(30, 90), straight(100), arc(30, 90));
    const corners = findCorners(lap, 1);
    expect(corners).toHaveLength(4);
    for (const c of corners) expect(Math.abs(c.angle / DEG - 90)).toBeLessThan(3);
  });

  it('좌우로 잇달아 꺾는 시케인은 둘(방향이 바뀌면 다른 코너)', () => {
    const lap = profile(straight(300), arc(16, 40), arc(16, -40), straight(300), arc(40, 180), straight(600), arc(40, 180));
    const corners = findCorners(lap, 1);
    expect(corners.map((c) => Math.sign(c.angle))).toEqual([1, -1, 1, 1]);
  });

  it('완만한 스위퍼(반지름이 큰 굽이)와 조금만 꺾는 굽이는 세지 않는다', () => {
    const lap = profile(straight(200), arc(450, 30), straight(200), arc(40, 8), straight(200), arc(40, 90));
    expect(findCorners(lap, 1)).toHaveLength(1);
    // 기준을 풀어 주면 스위퍼도 센다.
    expect(findCorners(lap, 1, { maxRadius: 600 })).toHaveLength(2);
    expect(findCorners(lap, 1, { minAngleDeg: 5 })).toHaveLength(2);
  });

  it('같은 방향의 두 굽이 사이 직선이 아주 짧으면 한 코너, 길면 두 코너', () => {
    const joined = profile(straight(300), arc(20, 90), straight(4), arc(20, 90), straight(300));
    expect(findCorners(joined, 1)).toHaveLength(1);
    expect(Math.abs(findCorners(joined, 1)[0]!.angle / DEG - 180)).toBeLessThan(5);
    const apart = profile(straight(300), arc(20, 90), straight(16), arc(20, 90), straight(300));
    expect(findCorners(apart, 1)).toHaveLength(2);
  });

  it('배열의 끝과 처음에 걸친 코너(이음매)도 하나로 센다', () => {
    const lap = profile(arc(30, 45), straight(300), arc(30, 90), straight(300), arc(30, 45));
    const corners = findCorners(lap, 1);
    expect(corners).toHaveLength(2);
    for (const c of corners) expect(Math.abs(c.angle / DEG - 90)).toBeLessThan(3);
  });

  it('정점은 꺾는 각의 한가운데: 조였다 푸는 코너에서는 가장 급한 구간 안', () => {
    const lap = profile(straight(100), arc(80, 30), arc(20, 60), arc(80, 30), straight(100));
    const [corner] = findCorners(lap, 1);
    const tight = { from: 100 + arc(80, 30).length, to: 100 + arc(80, 30).length + arc(20, 60).length };
    expect(corner!.apex).toBeGreaterThanOrEqual(tight.from);
    expect(corner!.apex).toBeLessThan(tight.to);
  });

  it('표본 간격이 달라도 같은 결과', () => {
    const half = profile(straight(400), arc(30, 90), straight(400), arc(30, 90), straight(400), arc(60, 180)).flatMap((k) => [k, k]);
    expect(findCorners(half, 0.5)).toHaveLength(3);
  });

  it('굽이가 없으면(직선·빈 배열) 코너도 없다', () => {
    expect(findCorners(straight(500), 1)).toEqual([]);
    expect(findCorners([], 1)).toEqual([]);
  });
});

describe('selectableTracks — 메뉴에서 고를 수 있는 트랙', () => {
  it('개발용 시험 트랙은 빼고, 나머지는 원래 순서대로', () => {
    expect(selectableTracks().map((t) => t.id)).toEqual(['coast', 'alpine', 'canyon', 'city']);
    const more = [PROVING_GROUND, CITY_CIRCUIT, { ...CITY_CIRCUIT, id: 'coast', theme: 'coastal' as const }];
    expect(selectableTracks(more).map((t) => t.id)).toEqual(['city', 'coast']);
  });

  it('TRACKS에 있는 것만 다룬다', () => {
    for (const t of selectableTracks()) expect(TRACKS).toContain(t);
  });
});

describe('trackFacts — 트랙 카드의 수치', () => {
  it('네오 시티 서킷: 길이·코너 수·고저차', () => {
    const f = trackFacts(CITY_CIRCUIT);
    expect(f.lengthKm).toBeGreaterThan(3.2);
    expect(f.lengthKm).toBeLessThan(3.5);
    // T1 직각 · 시케인 둘 · T4 · 계단 코너 둘 · 항구 직각 · 항구 헤어핀(직각 둘) · 마지막 코너. 해안 스위퍼(반지름 450m)는 세지 않는다.
    expect(f.corners).toBe(10);
    expect(f.elevationM).toBeGreaterThanOrEqual(5.5);
    expect(f.elevationM).toBeLessThan(8);
  });

  it('칸으로: 길이는 소수 한 자리(다른 화면과 같은 표기)', () => {
    const cells = trackFactCells(CITY_CIRCUIT);
    expect(cells.map((c) => c.k)).toEqual(['길이', '코너', '고저차']);
    expect(cells[0]!.v).toBe('3.3 km');
    expect(cells[1]!.v).toBe('10');
    expect(cells[2]!.v).toMatch(/^\d+ m$/);
  });

  it('가로세로 비: 네오 시티 서킷은 세로가 조금 더 길다(지도 상자를 트랙 모양에 맞출 때 쓴다)', () => {
    const a = trackAspect(CITY_CIRCUIT);
    expect(a).toBeGreaterThan(0.8);
    expect(a).toBeLessThan(1);
  });

  it('시험 트랙도 말이 되는 값(헤어핀·시케인이 있는 긴 코스)', () => {
    const f = trackFacts(PROVING_GROUND);
    expect(f.corners).toBeGreaterThanOrEqual(5);
    expect(f.corners).toBeLessThanOrEqual(16);
    expect(f.elevationM).toBeGreaterThan(15);
  });
});

describe('trackHeadData — 트랙 머리(지도 + 이름 + 영문·길이)', () => {
  it('이름 · "영문 · 길이" · 지도(출발선·방향·코너 정점)', () => {
    const head = trackHeadData(CITY_CIRCUIT, 60);
    expect(head.name).toBe('네오 시티 서킷');
    expect(head.sub).toBe('Neo City Circuit · 3.3 km');
    expect(head.map.height).toBe(60);
    expect(head.map.d.startsWith('M')).toBe(true);
    expect(head.map.d.endsWith('Z')).toBe(true);
    expect(Math.hypot(head.map.heading.x, head.map.heading.y)).toBeCloseTo(1, 5);
    expect(head.map.apexes).toHaveLength(trackFacts(CITY_CIRCUIT).corners);
  });

  it('지도 폭은 트랙 모양을 따른다(높이는 그대로) — 길의 왼쪽 끝이 상자 왼쪽 끝에 닿는다', () => {
    for (const def of [CITY_CIRCUIT, PROVING_GROUND]) {
      for (const h of [60, 150]) {
        const { map } = trackHeadData(def, h);
        expect(map.height).toBe(h);
        const xs = (map.d.match(/[ML](-?[\d.]+) /g) ?? []).map((m) => Number(m.slice(1)));
        const ys = (map.d.match(/ (-?[\d.]+)(?=[LZ])/g) ?? []).map(Number);
        expect(xs.length).toBeGreaterThan(20);
        // 가장자리 여백(pad)만 남기고 상자를 꽉 채운다: 가로든 세로든 한쪽은 여백에 닿는다.
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(map.pad - 0.1);
        expect(Math.max(...xs)).toBeLessThanOrEqual(map.width - map.pad + 0.1);
        expect(Math.min(...ys)).toBeGreaterThanOrEqual(map.pad - 0.1);
        expect(Math.max(...ys)).toBeLessThanOrEqual(map.height - map.pad + 0.1);
        expect(Math.min(...xs)).toBeLessThan(map.pad + 1.5);
      }
    }
  });

  it('아주 길쭉한 트랙도 지도 폭은 높이의 0.6~1.6배 안', () => {
    for (const def of [CITY_CIRCUIT, PROVING_GROUND]) {
      const { map } = trackHeadData(def, 100);
      expect(map.width).toBeGreaterThanOrEqual(60);
      expect(map.width).toBeLessThanOrEqual(160);
    }
  });
});

describe('trackMap — 트랙 지도', () => {
  const W = 200;
  const H = 140;
  const PAD = 10;
  const map = trackMap(CITY_CIRCUIT, W, H, PAD);
  const inside = (p: { x: number; y: number }): boolean => p.x >= PAD - 0.5 && p.x <= W - PAD + 0.5 && p.y >= PAD - 0.5 && p.y <= H - PAD + 0.5;

  it('닫힌 길과 상자 안의 출발선', () => {
    expect(map.d.startsWith('M')).toBe(true);
    expect(map.d.endsWith('Z')).toBe(true);
    expect(inside(map.start)).toBe(true);
  });

  it('길은 출발선에서 시작해 달리는 방향으로 이어진다(그려지는 연출이 한 바퀴 도는 것처럼 보이게)', () => {
    const pts = [...map.d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
    expect(Math.hypot(pts[0]!.x - map.start.x, pts[0]!.y - map.start.y)).toBeLessThan(0.2);
    const step = { x: pts[1]!.x - pts[0]!.x, y: pts[1]!.y - pts[0]!.y };
    expect(step.x * map.heading.x + step.y * map.heading.y).toBeGreaterThan(0);
  });

  it('출발 방향은 단위 벡터: 메인 직선은 +z(지도에서 아래)로 달린다', () => {
    expect(Math.hypot(map.heading.x, map.heading.y)).toBeCloseTo(1, 5);
    expect(map.heading.y).toBeGreaterThan(0.99);
  });

  it('코너 정점은 코너 수만큼, 전부 상자 안', () => {
    expect(map.apexes).toHaveLength(trackFacts(CITY_CIRCUIT).corners);
    for (const a of map.apexes) expect(inside(a)).toBe(true);
  });

  it('정점은 길 위에 있다(길의 꼭짓점 어느 하나와 가깝다)', () => {
    const pts = [...map.d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
    for (const a of map.apexes) {
      const nearest = Math.min(...pts.map((p) => Math.hypot(p.x - a.x, p.y - a.y)));
      expect(nearest).toBeLessThan(8);
    }
  });
});

describe('weatherEffect — 날씨가 주행에 주는 영향 한 줄', () => {
  it('맑음: 마른 노면, 접지력이 줄지 않는다', () => {
    const e = weatherEffect('clear');
    expect(e.grip).toBe(1);
    expect(e.reduced).toBe(false);
    expect(e.text).toBe('마른 노면 · 접지력 최대');
  });

  it('비: 젖은 노면, 접지력 −18%', () => {
    const e = weatherEffect('rain');
    expect(e.grip).toBeCloseTo(0.82, 5);
    expect(e.reduced).toBe(true);
    expect(e.surface).toBe('젖은 노면');
    expect(e.gripValue).toBe('−18%');
    expect(e.gripText).toBe('접지력 −18%');
    expect(e.text).toBe('젖은 노면 · 접지력 −18%');
  });

  it('눈: 눈 덮인 노면, 접지력 −32%', () => {
    const e = weatherEffect('snow');
    expect(e.grip).toBeCloseTo(0.68, 5);
    expect(e.text).toBe('눈 덮인 노면 · 접지력 −32%');
  });

  it('안개: 접지력은 맑은 날처럼 최대, 가시거리만 짧다', () => {
    const e = weatherEffect('fog');
    expect(e.grip).toBe(1);
    expect(e.reduced).toBe(false);
    expect(e.surface).toBe('가시거리 짧음');
    expect(e.gripValue).toBe('최대');
    expect(e.text).toBe('가시거리 짧음 · 접지력 최대');
  });

  it('모든 날씨에 문구가 있고, 접지력은 0~1', () => {
    for (const w of WEATHERS) {
      const e = weatherEffect(w);
      expect(e.text.length).toBeGreaterThan(4);
      expect(e.grip).toBeGreaterThan(0);
      expect(e.grip).toBeLessThanOrEqual(1);
    }
  });
});

describe('distanceCell · gridCell — 랩·상대에서 나오는 값', () => {
  it('총 거리 = 랩 × 화면에 보이는 한 바퀴 길이(소수 한 자리) — 길이 칸과 곱이 어긋나 보이지 않는다', () => {
    expect(distanceCell(3, 3.34)).toEqual({ k: '총', v: '9.9 km' });
    expect(distanceCell(1, 3.34).v).toBe('3.3 km');
    expect(distanceCell(5, 3.34).v).toBe('16.5 km');
    // 2.84 km는 "2.8 km"로 보인다 → 5랩은 14.2가 아니라 14.0.
    expect(distanceCell(5, 2.84).v).toBe('14.0 km');
    expect(distanceCell(2, 3.29).v).toBe('6.6 km');
  });

  it('출발선에 서는 차 수 = 상대 + 나. 상대가 없으면 혼자 달리는 연습 주행(수치 없음)', () => {
    // 출발 전 시네마틱 정보 카드(Cinema.ts 「출전 8대」)와 같은 낱말
    expect(gridCell(7)).toEqual({ k: '출전', v: '8대' });
    expect(gridCell(3)).toEqual({ k: '출전', v: '4대' });
    expect(gridCell(0)).toEqual({ k: '연습 주행', v: '' });
  });
});

describe('친구 방의 설정', () => {
  it('랩은 1에서 5까지, 차 등급은 제한 없음부터', () => {
    expect(ROOM_LAP_CHOICES.map((c) => c.label)).toEqual(['1랩', '2랩', '3랩', '4랩', '5랩']);
    expect(CAP_CHOICES.map((c) => c.label)).toEqual(['제한 없음', 'A 이하', 'B만']);
  });

  it('고른 등급의 결과 한 문장', () => {
    expect(CAP_CHOICES.map((c) => capSays(c.value))).toEqual(['차는 S, A, B 순으로 빠릅니다.', '가장 빠른 S 등급 차는 고를 수 없습니다.', '모두 B 등급 차로 달립니다.']);
  });
});

describe('bestLap — 이 트랙의 최고 랩(지금 계정의 레이스 사본)', () => {
  /** 그 트랙에만 최고 랩이 있는 사본. */
  const bestOn = (trackId: string, lapMs: number, carId: string, timeOfDay: TimeOfDay, weather: Weather): RaceBests => ({
    best: (id) => (id === trackId ? { lapMs, carId, timeOfDay, weather, date: '2026-11-12T03:00:00.000Z' } : undefined),
  });

  it('기록이 없거나 로그인 전(사본 없음)이면 null', () => {
    expect(bestLap(undefined, 'city')).toBeNull();
    expect(bestLap({ best: () => undefined }, 'city')).toBeNull();
  });

  it('있으면 랩 타임과 그때의 차·조건(좁은 단에서 두 줄로 나눠 쓰도록 따로 준다)', () => {
    const race = bestOn('city', 83184, 'porsche-911-gt3-rs', 'night', 'rain');
    expect(bestLap(race, 'city')).toEqual({ time: '1:23.184', car: '911 GT3 RS', conditions: '밤 · 비' });
    expect(bestLap(race, 'coast')).toBeNull();
  });

  it('모르는 차면 id 그대로', () => {
    expect(bestLap(bestOn('city', 60000, 'ghost', 'day', 'clear'), 'city')).toEqual({ time: '1:00.000', car: 'ghost', conditions: '낮 · 맑음' });
  });
});
