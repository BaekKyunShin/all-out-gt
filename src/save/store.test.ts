import { describe, expect, it, vi } from 'vitest';
import { SAVE_KEY, SaveStore, defaultSave, setItemFreeing, type StorageLike } from './store';

/** 시험용 저장소(localStorage와 같은 동작). */
function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k]! : null),
    setItem: (k, v) => {
      data[k] = v;
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

describe('SaveStore', () => {
  it('처음에는 기본값을 쓰고, 고친 값은 저장소에 남는다', () => {
    const storage = memoryStorage();
    const s = new SaveStore(storage);
    expect(s.data).toEqual(defaultSave());
    s.update((d) => {
      d.last.carId = 'mazda-rx7';
    });
    expect(new SaveStore(storage).data.last.carId).toBe('mazda-rx7');
  });

  it('처음 온 사람의 기본 차는 빨간(기본 색) 람보르기니 아벤타도르 SVJ다(첫 화면의 차)', () => {
    const d = defaultSave();
    expect(d.last.carId).toBe('lamborghini-aventador-svj');
    expect(d.last.paint).toBeUndefined();
  });

  it('깨진 저장 데이터는 백업해 두고 기본값으로 시작한다', () => {
    const storage = memoryStorage({ [SAVE_KEY]: '{not json' });
    const s = new SaveStore(storage);
    expect(s.data).toEqual(defaultSave());
    const backup = Object.keys(storage.data).find((k) => k.startsWith(`${SAVE_KEY}:backup`));
    expect(backup).toBeDefined();
    expect(storage.data[backup!]).toBe('{not json');
  });

  it('모르는 값·빠진 항목은 기본값으로 채운다(이전 버전 데이터 호환)', () => {
    const storage = memoryStorage({ [SAVE_KEY]: JSON.stringify({ version: 1, last: { carId: 'bmw-m4-csl' }, settings: { quality: 'ultra' } }) });
    const s = new SaveStore(storage);
    expect(s.data.last.carId).toBe('bmw-m4-csl');
    expect(s.data.last.trackId).toBe(defaultSave().last.trackId);
    expect(s.data.settings.quality).toBe('high');
  });

  it('기본 트랙은 해안 코스(크레센트 베이)', () => {
    expect(defaultSave().last.trackId).toBe('coast');
    expect(defaultSave().version).toBe(4);
  });

  it('해안 코스가 생기기 전 저장(버전 1·버전 없음)은 마지막 트랙을 한 번 해안으로 옮긴다(도심만 고를 수 있던 값이라)', () => {
    for (const version of [1, undefined]) {
      const storage = memoryStorage({ [SAVE_KEY]: JSON.stringify({ version, last: { carId: 'bmw-m4-csl', trackId: 'city', laps: 5 }, records: { city: { bestLapMs: 90_000, carId: 'bmw-m4-csl' } } }) });
      const s = new SaveStore(storage);
      expect(s.data.last.trackId).toBe('coast');
      expect(s.data.version).toBe(4);
      // 나머지 값은 그대로(기록은 계정 사본에 — 이 저장은 읽지 않는다).
      expect(s.data.last.carId).toBe('bmw-m4-csl');
      expect(s.data.last.laps).toBe(5);
    }
  });

  it('옮긴 뒤 사용자가 도심을 고르면 그대로 남는다', () => {
    const storage = memoryStorage({ [SAVE_KEY]: JSON.stringify({ version: 1, last: { trackId: 'city' } }) });
    const s = new SaveStore(storage);
    s.update((d) => (d.last.trackId = 'city'));
    expect(JSON.parse(storage.data[SAVE_KEY]!).version).toBe(4);
    expect(new SaveStore(storage).data.last.trackId).toBe('city');
  });

  it('저장소를 쓸 수 없으면(사파리 개인 정보 보호 모드 등) 메모리에만 두고 오류를 내지 않는다', () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => undefined,
    };
    const s = new SaveStore(broken);
    expect(() => s.update((d) => (d.settings.volume = 0.4))).not.toThrow();
    expect(s.data.settings.volume).toBe(0.4);
    expect(s.persistent).toBe(false);
  });

  it('바뀔 때마다 구독자에게 알린다(설정을 바꾸는 즉시 게임에 적용하려는 것)', () => {
    const s = new SaveStore(memoryStorage());
    const seen: number[] = [];
    s.subscribe((d) => seen.push(d.settings.volume));
    // 구독하는 순간에는 부르지 않는다(지금 값은 data로 읽는다).
    expect(seen).toEqual([]);
    s.update((d) => (d.settings.volume = 0.4));
    s.update((d) => (d.settings.volume = 0));
    expect(seen).toEqual([0.4, 0]);
  });

  it('구독을 끊으면 더 알리지 않고, 다른 구독자는 그대로 받는다', () => {
    const s = new SaveStore(memoryStorage());
    let a = 0;
    let b = 0;
    const offA = s.subscribe(() => a++);
    s.subscribe(() => b++);
    s.update((d) => (d.settings.assists = 1));
    offA();
    s.update((d) => (d.settings.assists = 2));
    expect([a, b]).toEqual([1, 2]);
  });

  it('저장소에 못 써도(메모리에만 둘 때도) 구독자에게는 알린다', () => {
    const broken: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => undefined,
    };
    const s = new SaveStore(broken);
    let calls = 0;
    s.subscribe(() => calls++);
    s.update((d) => (d.settings.volume = 1));
    s.update((d) => (d.settings.volume = 0.4));
    expect(calls).toBe(2);
    expect(s.persistent).toBe(false);
  });

  it('주행 보조 단계는 0·1·2만 받아들인다', () => {
    const load = (assists: unknown): number => new SaveStore(memoryStorage({ [SAVE_KEY]: JSON.stringify({ settings: { assists } }) })).data.settings.assists;
    expect(load(1)).toBe(1);
    expect(load(2)).toBe(2);
    expect(load(3)).toBe(0);
    expect(load('2')).toBe(0);
  });
});

describe('기록은 계정 사본으로(버전 4 — 손님은 기록을 남기지 않는다)', () => {
  const v3 = {
    version: 3,
    settings: { quality: 'medium', assists: 2, volume: 0.3, qualityCheck: 'answered' },
    last: { carId: 'mazda-rx7', paint: 0x2366c4, trackId: 'city', timeOfDay: 'night', weather: 'rain', laps: 5, opponents: 3 },
    records: { city: { bestLapMs: 90_000, carId: 'mazda-rx7', timeOfDay: 'night', weather: 'rain', date: '2026-12-01T00:00:00.000Z' } },
    stats: { races: 12, wins: 4, distanceKm: 88.5 },
    seen: { challengeIntro: true },
  };

  it('옛 저장(버전 3)은 설정·마지막 고른 것·본 안내만 읽고 기록(트랙별 최고 랩·통산)은 버린다', () => {
    const s = new SaveStore(memoryStorage({ [SAVE_KEY]: JSON.stringify(v3) }));
    expect(s.data).toEqual({ version: 4, settings: v3.settings, last: v3.last, seen: v3.seen });
  });

  it('다시 쓰면 저장소에도 기록 칸이 남지 않는다', () => {
    const storage = memoryStorage({ [SAVE_KEY]: JSON.stringify(v3) });
    new SaveStore(storage).update((d) => (d.settings.volume = 0.4));
    expect(Object.keys(JSON.parse(storage.data[SAVE_KEY]!)).sort()).toEqual(['last', 'seen', 'settings', 'version']);
  });
});

describe('품질 안내 상태(qualityCheck)', () => {
  it('기본은 pending, 저장한 answered는 남고, 모르는 값은 pending', () => {
    expect(defaultSave().settings.qualityCheck).toBe('pending');
    const storage = memoryStorage();
    new SaveStore(storage).update((d) => (d.settings.qualityCheck = 'answered'));
    expect(new SaveStore(storage).data.settings.qualityCheck).toBe('answered');
    const odd = memoryStorage({ [SAVE_KEY]: JSON.stringify({ version: 2, settings: { qualityCheck: 'maybe' } }) });
    expect(new SaveStore(odd).data.settings.qualityCheck).toBe('pending');
  });

  it('이 항목이 없던 저장(기존 사용자)도 pending: 한 번은 잰다', () => {
    const old = memoryStorage({ [SAVE_KEY]: JSON.stringify({ version: 2, settings: { quality: 'high', assists: 0, volume: 0.8 } }) });
    expect(new SaveStore(old).data.settings.qualityCheck).toBe('pending');
  });
});

describe('본 안내(seen)', () => {
  it('기록 도전 안내 카드: 기본은 안 봄, 본 것은 남고, 잘못된 값·옛 저장(칸 없음)은 안 봄', () => {
    expect(defaultSave().seen.challengeIntro).toBe(false);
    const load = (raw: unknown): boolean => new SaveStore(memoryStorage({ [SAVE_KEY]: JSON.stringify(raw) })).data.seen.challengeIntro;
    expect(load({ version: 2, seen: { challengeIntro: true } })).toBe(true);
    expect(load({ version: 2, seen: { challengeIntro: 'true' } })).toBe(false);
    expect(load({ version: 2, seen: 'yes' })).toBe(false);
    expect(load({ version: 2, seen: null })).toBe(false);
    expect(load({ version: 2, settings: { quality: 'high' } })).toBe(false);
    const storage = memoryStorage();
    new SaveStore(storage).update((d) => (d.seen.challengeIntro = true));
    expect(new SaveStore(storage).data.seen.challengeIntro).toBe(true);
  });
});

describe('setItemFreeing — 한도에 걸리면 비우며 다시 쓰기', () => {
  /** 처음 fails번은 쓰기가 error를 던지는 저장소. */
  function failing(error: unknown, fails = Infinity): StorageLike & { data: Record<string, string> } {
    const s = memoryStorage();
    let n = 0;
    const set = s.setItem;
    s.setItem = (k, v) => {
      if (n++ < fails) throw error;
      set(k, v);
    };
    return s;
  }

  it.each([
    ['QuotaExceededError', new DOMException('가득', 'QuotaExceededError')],
    ['NS_ERROR_DOM_QUOTA_REACHED(옛 파이어폭스)', Object.assign(new Error('가득'), { name: 'NS_ERROR_DOM_QUOTA_REACHED' })],
    ['코드 22', { code: 22 }],
    ['코드 1014', { code: 1014 }],
  ])('한도 오류(%s)면 free가 비울 때마다 다시 쓴다', (_, error) => {
    const s = failing(error, 2);
    const free = vi.fn(() => true);
    expect(setItemFreeing(s, 'k', 'v', free)).toBe(true);
    expect(free).toHaveBeenCalledTimes(2);
    expect(s.data['k']).toBe('v');
  });

  it('free가 더 비울 것이 없다고 하면 쓰지 못한 채 거짓', () => {
    const free = vi.fn(() => false);
    expect(setItemFreeing(failing(new DOMException('가득', 'QuotaExceededError')), 'k', 'v', free)).toBe(false);
    expect(free).toHaveBeenCalledTimes(1);
  });

  it('한도가 아닌 실패(저장소 막힘 등)면 아무것도 비우지 않고 거짓 — 던지지 않는다', () => {
    const free = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    expect(setItemFreeing(failing(new DOMException('막힘', 'SecurityError')), 'k', 'v', free)).toBe(false);
    expect(setItemFreeing(failing(new Error('버그')), 'k', 'v', free)).toBe(false);
    expect(free).not.toHaveBeenCalled();
  });
});
