import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { HANDLING_META, shownHandlingG } from '../../data/handling';
import { defaultSave } from '../../save/store';
import { TRACKS } from '../../data/tracks';
import { PAINTS, carGroups, carSpecCells, formatKm, formatRecordDate, nextRace, opponentsLabel, outlinePath, paintCss, statRows, trackLengthKm, trackOutline, unitGap, withUnit, type RaceBests } from './model';

const car = (id: string) => CARS.find((c) => c.id === id)!;

/** 그 트랙에만 최고 랩이 있는 레이스 사본(지금 계정). */
const bestOn = (trackId: string, lapMs: number, carId = 'porsche-911-gt3-rs'): RaceBests => ({
  best: (id) => (id === trackId ? { lapMs, carId, timeOfDay: 'night', weather: 'rain', date: '2026-11-12T03:00:00.000Z' } : undefined),
});

describe('nextRace — 메인 화면 "다음 레이스" 요약', () => {
  it('마지막으로 고른 설정을 트랙·조건 칸·차로 풀어 준다', () => {
    const n = nextRace(defaultSave(), undefined);
    expect(n.track).toBe('크레센트 베이 서킷');
    expect(n.trackEn).toBe('Crescent Bay Circuit');
    expect(n.cells).toEqual([
      { k: '시간대', v: '노을' },
      { k: '날씨', v: '맑음' },
      { k: '랩', v: '3' },
      { k: '상대', v: '7대' },
    ]);
    expect(n.carBrand).toBe('Lamborghini');
    expect(n.carModel).toBe('Aventador SVJ');
  });

  it('그 트랙의 최고 랩(지금 계정의 레이스 사본)이 없으면 null, 있으면 랩 타임 글자 — 로그인 전(사본 없음)도 null', () => {
    const save = defaultSave();
    expect(nextRace(save, undefined).bestLap).toBeNull();
    expect(nextRace(save, bestOn('coast', 83184)).bestLap).toBe('1:23.184');
    // 다른 트랙(도심)의 기록은 보이지 않는다.
    expect(nextRace(save, bestOn('city', 83184)).bestLap).toBeNull();
  });

  it('상대가 없으면 "없음"', () => {
    const save = defaultSave();
    save.last.opponents = 0;
    expect(nextRace(save, undefined).cells[3]).toEqual({ k: '상대', v: '없음' });
  });

  it('저장된 차·트랙 id를 모르면 첫 차, 트랙 이름은 id 그대로', () => {
    const save = defaultSave();
    save.last.carId = 'no-such-car';
    save.last.trackId = 'moon';
    const n = nextRace(save, undefined);
    expect(n.carModel).toBe(CARS[0]!.model);
    expect(n.track).toBe('moon');
  });
});

describe('opponentsLabel', () => {
  it('0은 없음, 나머지는 n대', () => {
    expect(opponentsLabel(0)).toBe('없음');
    expect(opponentsLabel(5)).toBe('5대');
  });
});

describe('statRows — 스탯 막대 줄', () => {
  it('네 줄(최고속도·가속·핸들링·제동)을 막대 길이 0~1과 실제 수치로 준다', () => {
    const rows = statRows(car('porsche-911-gt3-rs'));
    expect(rows.map((r) => r.label)).toEqual(['최고속도', '가속', '핸들링', '제동']);
    // 핸들링은 게임 속 선회 한계(실차 수준 환산, handlingMeta.json): 911 1.36 g(실차 제원 1.42).
    expect(rows.map((r) => `${r.text} ${r.unit}`)).toEqual(['300 km/h', '3.6 초', '1.36 g', '29 m']);
    for (const r of rows) {
      expect(r.value).toBeGreaterThanOrEqual(0);
      expect(r.value).toBeLessThanOrEqual(1);
      expect(r.delta).toBeUndefined();
    }
  });

  // 사용자 결정(2026-12-02): 핸들링은 게임 안 실제 선회 한계(실차 수준으로 환산한 g) — 차고의 순서가 게임과 같다.
  it('핸들링 줄은 게임 속 선회 한계를 보여 주고, 막대 순서도 게임 선회 한계 순서다', () => {
    const rows = CARS.map((c) => ({ c, row: statRows(c)[2]! }));
    for (const { c, row } of rows) {
      expect(row.key).toBe('handling');
      expect(row.note).toBe('게임 속 선회 한계');
      expect(row.text).toBe(shownHandlingG(c).toFixed(2));
    }
    const byGame = [...rows].sort((a, b) => HANDLING_META.cars[b.c.id]!.gameG - HANDLING_META.cars[a.c.id]!.gameG);
    for (let i = 1; i < byGame.length; i++) expect(byGame[i]!.row.value).toBeLessThan(byGame[i - 1]!.row.value);
  });

  it('기준 차가 있으면 차이를 붙인다: 클수록 좋은 수치는 늘면 better', () => {
    const rows = statRows(car('bugatti-chiron-super-sport'), car('mazda-rx7'));
    const top = rows[0]!;
    expect(top.delta?.better).toBe(true);
    expect(top.delta?.text).toMatch(/^\+\d+$/);
    const back = statRows(car('mazda-rx7'), car('bugatti-chiron-super-sport'))[0]!;
    expect(back.delta?.better).toBe(false);
    expect(back.delta?.text).toMatch(/^−\d+$/);
  });

  it('작을수록 좋은 수치(가속 시간·제동 거리)는 줄면 better', () => {
    const fast = car('porsche-911-gt3-rs'); // 0→100 3.6초, 제동 29m
    const slow = car('ford-mustang-gt500'); // 4.2초, 40m
    const rows = statRows(fast, slow);
    expect(rows[1]!.delta).toEqual({ better: true, text: '−0.6' });
    expect(rows[3]!.delta).toEqual({ better: true, text: '−11' });
    // 기준 차의 막대 위치(눈금): 느린 차의 막대가 더 짧다.
    expect(rows[1]!.base).toBeLessThan(rows[1]!.value);
    const worse = statRows(slow, fast);
    expect(worse[1]!.delta).toEqual({ better: false, text: '+0.6' });
  });

  it('같은 차·같은 수치면 차이를 붙이지 않는다', () => {
    const c = car('porsche-911-gt3-rs');
    for (const r of statRows(c, c)) {
      expect(r.delta).toBeUndefined();
      expect(r.base).toBeUndefined();
    }
  });
});

describe('withUnit · formatKm — 숫자와 단위 표기(설계 8절)', () => {
  it('라틴 단위는 한 칸 띄운다', () => {
    expect(withUnit(1450, 'kg')).toBe('1450 kg');
    expect(withUnit('300', 'km/h')).toBe('300 km/h');
    expect(withUnit(29, 'm')).toBe('29 m');
  });

  it('%와 한글 단위는 붙인다', () => {
    expect(withUnit(100, '%')).toBe('100%');
    expect(withUnit('−18', '%')).toBe('−18%');
    expect(withUnit(525, '마력')).toBe('525마력');
    expect(withUnit(8, '대')).toBe('8대');
  });

  it('단위가 없으면 숫자만', () => {
    expect(withUnit(10, '')).toBe('10');
  });

  it('단위를 따로 작게 찍는 곳도 같은 규칙으로 띄운다', () => {
    expect(unitGap('km/h')).toBe(' ');
    expect(unitGap('km')).toBe(' ');
    expect(unitGap('%')).toBe('');
    expect(unitGap('초')).toBe('');
  });

  it('길이(km)는 소수 한 자리', () => {
    expect(formatKm(3.29)).toBe('3.3 km');
    expect(formatKm(48.26)).toBe('48.3 km');
    expect(formatKm(0)).toBe('0.0 km');
    expect(formatKm(16)).toBe('16.0 km');
  });
});

describe('carSpecCells — 차 제원 칸', () => {
  it('등급 · 출력 · 무게 · 구동 · 엔진(숫자 칸이 앞, 길이가 들쭉날쭉한 엔진 이름이 맨 뒤)', () => {
    expect(carSpecCells(car('porsche-911-gt3-rs'))).toEqual([
      { k: '등급', v: 'A' },
      { k: '출력', v: '525마력' },
      { k: '무게', v: '1450 kg' },
      { k: '구동', v: 'RR · RWD' },
      { k: '엔진', v: '4.0L Flat-6' },
    ]);
  });
});

describe('carGroups — 등급별 차 목록', () => {
  it('B → A → S 순서, 각 차는 CARS에서의 번호를 가진다', () => {
    const groups = carGroups();
    expect(groups.map((g) => g.carClass)).toEqual(['B', 'A', 'S']);
    expect(groups.map((g) => g.label)).toEqual(['B 클래스', 'A 클래스', 'S 클래스']);
    const all = groups.flatMap((g) => g.cars);
    expect(all).toHaveLength(CARS.length);
    for (const e of all) expect(CARS[e.index]).toBe(e.car);
    for (const g of groups) for (const e of g.cars) expect(e.car.carClass).toBe(g.carClass);
  });
});

describe('formatRecordDate', () => {
  it('ISO 날짜를 yyyy.mm.dd로, 못 읽으면 빈 글자', () => {
    expect(formatRecordDate('2026-03-05T12:00:00')).toBe('2026.03.05');
    expect(formatRecordDate('')).toBe('');
    expect(formatRecordDate('nope')).toBe('');
  });

  it('기록 날짜가 없던 옛 저장(1970년)은 빈 글자', () => {
    expect(formatRecordDate(new Date(0).toISOString())).toBe('');
  });
});

describe('paintCss', () => {
  it('색 번호를 #rrggbb로(앞자리 0 유지), 기본 색은 null', () => {
    expect(paintCss(0xb5121b)).toBe('#b5121b');
    expect(paintCss(0x0d0e10)).toBe('#0d0e10');
    expect(paintCss(undefined)).toBeNull();
  });

  it('PAINTS 첫 칸은 모델 원래 색', () => {
    expect(PAINTS[0]!.color).toBeUndefined();
    expect(PAINTS.length).toBe(9);
  });

  it('색 이름은 모두 한글(영문과 섞지 않는다)이고 서로 다르다', () => {
    for (const p of PAINTS) expect(p.name).not.toMatch(/[A-Za-z]/);
    expect(new Set(PAINTS.map((p) => p.name)).size).toBe(PAINTS.length);
  });
});

describe('outlinePath — 중심선 → 지도(SVG path)', () => {
  const xs = [0, 100, 100, 0];
  const zs = [0, 0, 50, 50];

  it('닫힌 중심선을 상자에 비율을 지켜 가운데로 맞춘다(x 오른쪽, z 아래)', () => {
    expect(outlinePath(xs, zs, 0, 200, 200, 10).d).toBe('M10 55L190 55L190 145L10 145Z');
  });

  it('출발선 위치는 그 번호의 점(번호가 넘치면 돌아서)', () => {
    expect(outlinePath(xs, zs, 2, 200, 200, 10).start).toEqual({ x: 190, y: 145 });
    expect(outlinePath(xs, zs, 5, 200, 200, 10).start).toEqual({ x: 190, y: 55 });
  });

  it('점이 둘보다 적으면 빈 지도', () => {
    expect(outlinePath([1], [1], 0, 100, 100).d).toBe('');
  });
});

describe('trackOutline · trackLengthKm — 실제 트랙', () => {
  const city = TRACKS.find((t) => t.id === 'city')!;

  it('지도는 상자 안에 들어오고 글자가 길지 않다(점을 줄인다)', () => {
    const o = trackOutline(city, 120, 90, 6);
    const nums = o.d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    expect(nums.length).toBeGreaterThan(40);
    for (let i = 0; i < nums.length; i += 2) {
      expect(nums[i]).toBeGreaterThanOrEqual(6 - 0.06);
      expect(nums[i]).toBeLessThanOrEqual(114 + 0.06);
      expect(nums[i + 1]).toBeGreaterThanOrEqual(6 - 0.06);
      expect(nums[i + 1]).toBeLessThanOrEqual(84 + 0.06);
    }
    expect(o.d.length).toBeLessThan(2500);
    expect(o.start.x).toBeGreaterThanOrEqual(6 - 0.06);
    expect(o.start.x).toBeLessThanOrEqual(114 + 0.06);
  });

  it('도심 서킷은 약 3.3km', () => {
    expect(trackLengthKm(city)).toBeGreaterThan(3.2);
    expect(trackLengthKm(city)).toBeLessThan(3.4);
  });
});

describe('nextRace — 트랙 길이', () => {
  it('트랙 길이를 km 글자로 준다(모르는 트랙이면 빈 글자)', () => {
    expect(nextRace(defaultSave(), undefined).trackLength).toMatch(/^3\.\d km$/);
    const save = defaultSave();
    save.last.trackId = 'moon';
    expect(nextRace(save, undefined).trackLength).toBe('');
  });
});
