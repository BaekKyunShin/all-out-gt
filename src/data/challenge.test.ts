import { describe, expect, it } from 'vitest';
import { TIMES_OF_DAY, WEATHERS, resolveConditions } from './conditions';
import { SURFACES, SURFACE_GRIP, SURFACE_RECORD_LABEL, SURFACE_WEATHER, sameCourse, slotKey, surfaceOf } from './challenge';

describe('기록 도전 칸', () => {
  it('날씨를 노면으로 묶는다: 맑음·안개 = 마름, 비 = 젖음, 눈 = 눈', () => {
    expect(surfaceOf('clear')).toBe('dry');
    expect(surfaceOf('fog')).toBe('dry');
    expect(surfaceOf('rain')).toBe('wet');
    expect(surfaceOf('snow')).toBe('snow');
  });

  it('노면 접지 배수는 SURFACE_GRIP 한 곳에 있다: 마름 1 · 젖음 0.82 · 눈 0.68', () => {
    expect(SURFACE_GRIP).toEqual({ dry: 1, wet: 0.82, snow: 0.68 });
    expect(Object.keys(SURFACE_GRIP).sort()).toEqual([...SURFACES].sort());
  });

  it('날씨의 접지력(레이스·AI·화면이 읽는 resolveConditions().grip)은 그 노면의 SURFACE_GRIP 그대로다', () => {
    for (const t of TIMES_OF_DAY) for (const w of WEATHERS) expect(resolveConditions(t, w).grip, `${t} ${w}`).toBe(SURFACE_GRIP[surfaceOf(w)]);
  });

  it('노면마다 대표 날씨 하나(마름 = 맑음 · 젖음 = 비 · 눈 = 눈) — 그 날씨의 노면은 그 노면이다', () => {
    expect(SURFACE_WEATHER).toEqual({ dry: 'clear', wet: 'rain', snow: 'snow' });
    for (const s of SURFACES) expect(surfaceOf(SURFACE_WEATHER[s]), s).toBe(s);
  });

  it('칸 이름은 트랙:노면', () => {
    expect(slotKey('coast', 'wet')).toBe('coast:wet');
  });

  it('같은 코스는 트랙과 노면이 둘 다 같을 때만이다(다른 칸은 보지 않는다)', () => {
    const choice = { trackId: 'coast', surface: 'wet' as const, nickname: 'x', carClass: 'S' };
    expect(sameCourse({ trackId: 'coast', surface: 'wet' }, choice)).toBe(true);
    expect(sameCourse({ trackId: 'coast', surface: 'wet' }, { trackId: 'coast', surface: 'dry' })).toBe(false);
    expect(sameCourse({ trackId: 'coast', surface: 'wet' }, { trackId: 'city', surface: 'wet' })).toBe(false);
  });

  it('노면마다 화면 이름이 있다', () => {
    expect(SURFACE_RECORD_LABEL).toEqual({ dry: '마른 노면 기록', wet: '젖은 노면 기록', snow: '눈 덮인 노면 기록' });
  });
});
