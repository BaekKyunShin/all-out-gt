import { describe, expect, it } from 'vitest';
import { CARS } from '../../../data/cars';
import { carBestOf, type ChallengeSlot, type GhostEntry } from '../../../save/ghostStore';
import { STILL_MOTION, testGhosts } from '../../../save/ghostTestKit';
import { MemStorage } from '../../../save/storageTestKit';
import { SIM_VERSION } from '../../../sim/version';
import type { RivalView } from '../types';
import { RIVAL_FAILED, challengeCells, challengeTarget, rivalFailedTarget, rivalOn, rivalTarget, surfaceLine, withRo } from './challengeModel';

const entry = (over: Partial<GhostEntry> = {}): GhostEntry => ({
  format: 1,
  sim: SIM_VERSION,
  trackId: 'coast',
  surface: 'dry',
  carId: 'porsche-911-gt3-rs',
  paint: -1,
  timeOfDay: 'day',
  weather: 'clear',
  assists: 0,
  lapMs: 92410,
  date: '2026-12-05T00:00:00.000Z',
  motion: STILL_MOTION,
  inputs: 'AAAA',
  marks: '',
  ...over,
});

const slotOf = (e: GhostEntry): ChallengeSlot => ({ best: e, cars: { [e.carId]: carBestOf(e) } });
/** 맥락의 온전한 글만. */
const texts = (t: { notes: readonly { text: string }[] }): string[] => t.notes.map((n) => n.text);

describe('challengeTarget — 설정 화면의 목표 줄', () => {
  it('기록이 없으면 첫 기록이 된다고 알린다(맥락 없음)', () => {
    expect(challengeTarget(undefined, { carId: 'porsche-911-gt3-rs', assists: 0 })).toEqual({
      goal: '이번 주행이 첫 기록이 됩니다',
      notes: [],
    });
  });

  it('최고 기록이 버려진 칸(차별 시각만 남음)도 기록 없음이다', () => {
    expect(challengeTarget({ cars: { 'mazda-rx7': carBestOf(entry({ carId: 'mazda-rx7', lapMs: 90000 })) } }, { carId: 'mazda-rx7', assists: 0 }).goal).toBe('이번 주행이 첫 기록이 됩니다');
  });

  it('같은 차·같은 보조·같은 물리 버전이면 목표 시각만(게임 표기, 소수 세 자리)', () => {
    expect(challengeTarget(slotOf(entry()), { carId: 'porsche-911-gt3-rs', assists: 0 })).toEqual({ goal: '목표 1:32.410', time: '1:32.410', notes: [] });
  });

  it('차가 다르면 그 기록의 차(표시 이름 = 브랜드 + 모델) — 화면이 이름만 줄여 쓸 수 있게 이름과 뒷말을 나눠 준다', () => {
    const t = challengeTarget(slotOf(entry()), { carId: 'mazda-rx7', assists: 0 });
    expect(t.notes).toEqual([{ text: 'Porsche 911 GT3 RS로 세운 기록', car: { name: 'Porsche 911 GT3 RS', rest: '로 세운 기록' } }]);
    const mustang = challengeTarget(slotOf(entry({ carId: 'ford-mustang-gt500' })), { carId: 'mazda-rx7', assists: 0 }).notes[0]!;
    expect(mustang.car).toEqual({ name: 'Ford Mustang Shelby GT500', rest: '으로 세운 기록' });
    expect(mustang.car!.name + mustang.car!.rest).toBe(mustang.text);
  });

  it('주행 보조가 다르면 그 단계 이름(설정 화면과 같은 이름 — 이름으로 읽히게 ‘’로 묶고, 조사는 이름 끝 소리대로)', () => {
    expect(challengeTarget(slotOf(entry({ assists: 2 })), { carId: 'porsche-911-gt3-rs', assists: 0 }).notes).toEqual([{ text: '주행 보조 ‘끔’으로 세운 기록' }]);
    expect(texts(challengeTarget(slotOf(entry({ assists: 0 })), { carId: 'porsche-911-gt3-rs', assists: 2 }))).toEqual(['주행 보조 ‘모두 켬’으로 세운 기록']);
    expect(texts(challengeTarget(slotOf(entry({ assists: 1 })), { carId: 'porsche-911-gt3-rs', assists: 0 }))).toEqual(['주행 보조 ‘드리프트만’으로 세운 기록']);
  });

  it('물리 버전이 다르면 「업데이트 전 기록」(버전 숫자는 쓰지 않는다) — 플레이에 영향 없는 맥락이라 작게(minor)', () => {
    expect(challengeTarget(slotOf(entry({ sim: SIM_VERSION - 1 })), { carId: 'porsche-911-gt3-rs', assists: 0 }).notes).toEqual([{ text: '업데이트 전 기록', minor: true }]);
  });

  it('차와 보조가 둘 다 다르면 한 맥락으로 합치고 꼬리(「로 세운 기록」)는 한 번만 — 조사는 마지막 낱말(보조 단계 이름)의 끝소리로', () => {
    const t = challengeTarget(slotOf(entry({ assists: 1 })), { carId: 'mazda-rx7', assists: 0 });
    // 화면은 두 줄로 놓는다: 「차 이름 ·」 / 「주행 보조 …로 세운 기록」(둘째 줄은 「·」로 시작하지 않는다).
    expect(t.notes).toEqual([
      {
        text: 'Porsche 911 GT3 RS · 주행 보조 ‘드리프트만’으로 세운 기록',
        car: { name: 'Porsche 911 GT3 RS', sep: ' ·', rest: '주행 보조 ‘드리프트만’으로 세운 기록' },
      },
    ]);
    // 차 이름이 「으로」를 받는 차여도 조사는 보조 단계 이름을 따른다.
    const mustang = challengeTarget(slotOf(entry({ carId: 'ford-mustang-gt500', assists: 0 })), { carId: 'mazda-rx7', assists: 1 }).notes[0]!;
    expect(mustang.text).toBe('Ford Mustang Shelby GT500 · 주행 보조 ‘모두 켬’으로 세운 기록');
    const car = mustang.car!;
    expect(`${car.name}${car.sep} ${car.rest}`).toBe(mustang.text);
  });

  it('차만 다르면 나눔표 없이 한 줄(이름 + 뒷말)', () => {
    const car = challengeTarget(slotOf(entry()), { carId: 'mazda-rx7', assists: 0 }).notes[0]!.car!;
    expect(car.sep).toBeUndefined();
  });

  it('맥락은 차·보조 한 줄 → 업데이트(따로 작게) 순서', () => {
    const t = challengeTarget(slotOf(entry({ carId: 'ford-mustang-gt500', assists: 2, sim: SIM_VERSION + 1 })), { carId: 'mazda-rx7', assists: 1 });
    expect(texts(t)).toEqual(['Ford Mustang Shelby GT500 · 주행 보조 ‘끔’으로 세운 기록', '업데이트 전 기록']);
    expect(t.notes[1]).toEqual({ text: '업데이트 전 기록', minor: true });
  });

  it('지금은 없는 차의 기록이면 id를 그대로 쓴다', () => {
    expect(texts(challengeTarget(slotOf(entry({ carId: 'old-car' })), { carId: 'mazda-rx7', assists: 0 }))).toEqual(['old-car로 세운 기록']);
  });
});

describe('상대 목표 줄(1-c 설계 2-3) — 랭킹에서 고른 남의 기록', () => {
  const view = (over: Partial<RivalView> = {}): RivalView => ({
    choice: { trackId: 'coast', surface: 'dry', nickname: '달리는거북이', lapMs: 72_420.4 },
    state: 'loading',
    name: '달리는거북이',
    ...over,
  });

  it('rivalOn: 그 코스(트랙 × 노면)를 고른 상대만 이 설정의 목표다', () => {
    const v = view();
    expect(rivalOn(v, 'coast', 'dry')).toBe(v);
    expect(rivalOn(v, 'coast', 'wet')).toBeUndefined();
    expect(rivalOn(v, 'city', 'dry')).toBeUndefined();
    expect(rivalOn(undefined, 'coast', 'dry')).toBeUndefined();
  });

  it('받는 중: 시각 자리는 빈 막대(pending — 랭킹 줄의 시각을 알아도 그사이 더 빨라졌을 수 있다, 화면에 쓸 목표 글은 없다), 맥락은 닉네임', () => {
    expect(rivalTarget(view())).toEqual({ pending: true, notes: [{ text: '달리는거북이', who: { name: '달리는거북이' } }] });
  });

  it('받은 뒤 되살리는 동안(아직 받는 중): 빈 막대 그대로, 맥락에 그 기록의 차가 붙는다', () => {
    expect(rivalTarget(view({ lapMs: 72_420.4, carId: 'ferrari-812-competizione' }))).toEqual({
      pending: true,
      notes: [{ text: '달리는거북이 · Ferrari 812', who: { name: '달리는거북이', car: 'Ferrari 812' } }],
    });
  });

  it('준비: 받은 기록의 시각(그사이 더 빨라졌으면 받은 것 — 고른 줄의 시각이 아니다, 남의 기록 theirs — 화면은 보라 대신 흰색) + 「닉네임 · 차의 짧은 이름」(랭킹 줄과 같은 이름)', () => {
    expect(rivalTarget(view({ state: 'ready', lapMs: 72_101.9, carId: 'ferrari-812-competizione' }))).toEqual({
      goal: '목표 1:12.101',
      time: '1:12.101',
      theirs: true,
      notes: [{ text: '달리는거북이 · Ferrari 812', who: { name: '달리는거북이', car: 'Ferrari 812' } }],
    });
    expect(rivalTarget(view({ state: 'ready', lapMs: 72_101.9, carId: 'old-car' }))!.notes).toEqual([{ text: '달리는거북이 · old-car', who: { name: '달리는거북이', car: 'old-car' } }]);
  });

  it('못 받음: 상대 목표가 없다(undefined — 내 최고 기록과 겨룬다)', () => {
    expect(rivalTarget(view({ state: 'failed' }))).toBeUndefined();
  });

  it('rivalFailedTarget: 내 목표(시각 · 첫 기록 한 줄)는 그대로, 맥락 줄 자리는 경고 한 줄 — 겨룰 내 최고 기록이 있으면 그것과 겨룬다고, 없으면 못 불러왔다는 것만', () => {
    expect(RIVAL_FAILED).toEqual({ mine: '상대 기록을 불러오지 못해 내 최고 기록과 겨룹니다', none: '상대 기록을 불러오지 못했습니다' });
    // 다른 차·보조로 세운 내 기록이어도 그 맥락은 뺀다(줄이 늘어 위 줄이 튀지 않게)
    expect(rivalFailedTarget(challengeTarget(slotOf(entry({ assists: 2 })), { carId: 'mazda-rx7', assists: 0 }))).toEqual({
      goal: '목표 1:32.410',
      time: '1:32.410',
      notes: [{ text: RIVAL_FAILED.mine, warn: true }],
    });
    expect(rivalFailedTarget(challengeTarget(undefined, { carId: 'porsche-911-gt3-rs', assists: 0 }))).toEqual({
      goal: '이번 주행이 첫 기록이 됩니다',
      notes: [{ text: RIVAL_FAILED.none, warn: true }],
    });
  });

  it('rivalFailedTarget: 내 목표를 아직 모르면(「내 기록」 받는 중 · 못 받음) 시각 자리는 빈 막대 + 경고 한 줄', () => {
    expect(rivalFailedTarget(undefined)).toEqual({ pending: true, notes: [{ text: RIVAL_FAILED.none, warn: true }] });
  });
});

describe('withRo — 이름 뒤 「로/으로」(받침이 있으면 으로, ㄹ 받침은 로)', () => {
  it('한글: 받침 없음·ㄹ 받침은 로, 그 밖의 받침은 으로', () => {
    expect(withRo('전체')).toBe('전체로');
    expect(withRo('서울')).toBe('서울로');
    expect(withRo('끔')).toBe('끔으로');
    expect(withRo('드리프트만')).toBe('드리프트만으로');
  });

  it('숫자로 끝나면 읽는 소리대로(0·3·6 = 십·백·삼·육 → 으로)', () => {
    expect(withRo('GT500')).toBe('GT500으로');
    expect(withRo('M3')).toBe('M3으로');
    expect(withRo('Model 6')).toBe('Model 6으로');
    expect(withRo('R8')).toBe('R8로');
    expect(withRo('911')).toBe('911로');
  });

  it('라틴 글자: 대문자(머리글자)는 글자 이름(M·N만 으로), 소문자 낱말은 n·m·ng로 끝나면 으로', () => {
    expect(withRo('SVJ')).toBe('SVJ로');
    expect(withRo('M4 CSL')).toBe('M4 CSL로');
    expect(withRo('GT-R NISMO')).toBe('GT-R NISMO로');
    expect(withRo('Taycan Turbo GTN')).toBe('Taycan Turbo GTN으로');
    expect(withRo('Black Series')).toBe('Black Series로');
    expect(withRo('Super Sport')).toBe('Super Sport로');
    expect(withRo('Mustang')).toBe('Mustang으로');
    expect(withRo('Edition')).toBe('Edition으로');
  });

  it('지금 차 열두 대의 표시 이름: 머스탱(GT500)만 으로', () => {
    const ro = CARS.filter((c) => withRo(`${c.brand} ${c.model}`).endsWith('으로')).map((c) => c.id);
    expect(ro).toEqual(['ford-mustang-gt500']);
  });
});

describe('surfaceLine — 날씨 줄 옆: 어느 기록에 도전하는지(한 문장)', () => {
  it('맑음·비·눈은 그 노면 기록에 도전한다', () => {
    expect(surfaceLine('clear')).toBe('마른 노면 기록에 도전합니다');
    expect(surfaceLine('rain')).toBe('젖은 노면 기록에 도전합니다');
    expect(surfaceLine('snow')).toBe('눈 덮인 노면 기록에 도전합니다');
  });

  it('안개도 한 줄: 안개 속에서도 마른 노면 기록에 도전한다', () => {
    expect(surfaceLine('fog')).toBe('안개 속에서도 마른 노면 기록에 도전합니다');
  });
});

describe('challengeCells — 기록 화면의 「기록 도전」 줄', () => {
  it('기록이 하나도 없으면 노면 세 칸 모두 빈 시간', () => {
    const cells = challengeCells(testGhosts(new MemStorage()), 'coast');
    expect(cells).toEqual([
      { k: '마른 노면', v: '--:--.---', empty: true },
      { k: '젖은 노면', v: '--:--.---', empty: true },
      { k: '눈 덮인 노면', v: '--:--.---', empty: true },
    ]);
  });

  it('있는 칸만 시각과 차(짧은 이름 — 좁은 칸에서 말줄임 없이 알아보게), 다른 트랙의 기록은 섞이지 않는다', () => {
    const store = testGhosts(new MemStorage());
    store.submit(entry({ surface: 'wet', weather: 'rain', lapMs: 95120 }));
    store.submit(entry({ surface: 'snow', weather: 'snow', lapMs: 146673, carId: 'mercedes-amg-gt-black-series' }));
    store.submit(entry({ carId: 'ferrari-812-competizione', lapMs: 54160 }));
    store.submit(entry({ trackId: 'city', lapMs: 80000 }));
    expect(challengeCells(store, 'coast')).toEqual([
      { k: '마른 노면', v: '0:54.160', car: 'Ferrari 812' },
      { k: '젖은 노면', v: '1:35.120', car: '911 GT3 RS' },
      { k: '눈 덮인 노면', v: '2:26.673', car: 'AMG GT' },
    ]);
  });

  it('지금은 없는 차의 기록이면 id를 차 이름으로 쓴다', () => {
    const store = testGhosts(new MemStorage());
    store.submit(entry({ carId: 'old-car' }));
    expect(challengeCells(store, 'coast')[0]).toEqual({ k: '마른 노면', v: '1:32.410', car: 'old-car' });
  });
});
