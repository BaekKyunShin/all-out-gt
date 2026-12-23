import { describe, expect, it } from 'vitest';
import { clockText, finishCard, isLate, placed, settled } from './roomFinishModel';
import { finishRace as race, inAt as IN } from './finishTestKit';
import type { RoomFinisher } from './types';

describe('결승 순위', () => {
  it('기록 순이고, 같은 기록(0.5ms 안)은 같은 순위다', () => {
    const { racers } = race([IN(151_000), IN(150_000.4), IN(150_000), {}]);
    expect(placed(racers).map(({ racer, rank }) => [racer.name, rank])).toEqual([['민수_02', 1], ['새벽질주', 1], ['나', 3]]);
  });

  it('바로 앞사람이 아니라 그 순위의 첫 사람과 견준다', () => {
    const { racers } = race([IN(150_000.8), IN(150_000.4), IN(150_000), {}]);
    expect(placed(racers).map(({ rank }) => rank)).toEqual([1, 1, 3]);
  });
});

describe('순위가 정해졌나', () => {
  it('남은 사람이 모두 내가 들어온 뒤에도 달리고 있었으면 정해졌다', () => {
    const s = race([IN(150_000), { heardMs: 150_001, leftM: 1 }, { heardMs: 150_001, leftM: 1 }, IN(149_000)]);
    expect(settled(s, 150_000)).toBe(true);
  });

  it('한 사람이라도 그 전에 들어왔을 수 있으면 아직이다', () => {
    const s = race([IN(150_000), { heardMs: 149_900, leftM: 5 }, {}, IN(149_000)]);
    expect(settled(s, 150_000)).toBe(false);
    expect(settled(s, 149_000)).toBe(true);
  });

  it('그때까지 닿을 수 없는 거리면 기다리지 않는다', () => {
    const at = (leftM: number | undefined): boolean => settled(race([IN(150_000), { heardMs: 149_900, leftM }, {}, {}]), 150_000);
    expect(at(14)).toBe(false);
    expect(at(16)).toBe(true);
    expect(at(undefined)).toBe(false);
  });

  it('멈춘 사람은 기다리지 않고, 판이 닫히면 아무도 기다리지 않는다', () => {
    const late = { heardMs: 10_000, leftM: 3000 };
    expect(settled(race([IN(150_000), { ...late, state: 'out' }, {}, {}]), 150_000)).toBe(true);
    expect(settled(race([IN(150_000), { ...late, state: 'lost' }, {}, {}]), 150_000)).toBe(false);
    expect(settled(race([IN(150_000), { ...late, state: 'lost' }, {}, {}], { backMs: 8000 }), 150_000)).toBe(true);
  });
});

describe('결승 순간의 카드', () => {
  it('달리는 중에는 없다', () => {
    expect(finishCard(race([{}, IN(150_000), {}, {}]))).toBeUndefined();
  });

  it('순위가 정해지면 순위와 기록 · 최고 랩', () => {
    expect(finishCard(race([IN(151_000), IN(145_000), {}, {}]))).toEqual({ word: 'FINISH', place: 2, total: 4, ms: 151_000, bestLapMs: 75_000, line: undefined });
  });

  it('한 바퀴짜리 판에는 최고 랩이 없다: 기록과 늘 같다', () => {
    const card = finishCard(race([{ ...IN(75_000), laps: 1 }, {}], { laps: 1 }))!;
    expect([card.ms, card.bestLapMs]).toEqual([75_000, undefined]);
  });

  it('정해지기 전에는 순위를 말하지 않는다. 잠깐이면 까닭도 쓰지 않는다', () => {
    const card = finishCard(race([IN(151_000), { heardMs: 150_900, leftM: 4 }, {}, {}]))!;
    expect(card.place).toBeUndefined();
    expect(card.line).toBeUndefined();
  });

  it('끊긴 사람을 기다리면 누구인지 쓴다', () => {
    expect(finishCard(race([IN(151_000), {}, { state: 'lost', heardMs: 90_000 }, {}]))!.line).toBe('민수_02의 기록을 기다리는 중');
    const lost: Partial<RoomFinisher> = { state: 'lost', heardMs: 90_000 };
    expect(finishCard(race([IN(151_000), lost, lost, {}]))!.line).toBe('2명의 기록을 기다리는 중');
  });

  it('방이 아직 끊긴 줄 몰라도 2초 넘게 조용하면 쓴다', () => {
    const quiet = race([IN(151_000), { heardMs: 150_990, leftM: 0.5 }, {}, {}], { nowMs: 153_000 });
    expect(finishCard(quiet)!.line).toBe('새벽질주의 기록을 기다리는 중');
  });

  it('1초 안쪽이면 앞사람과의 차이, 앞이 멀면 뒷사람과의 차이', () => {
    const line = (...ms: number[]): string | undefined => finishCard(race(ms.map(IN)))!.line;
    expect(line(151_204, 151_124, 151_300, 160_000)).toBe('새벽질주보다 0.08초 늦었습니다.');
    expect(line(151_124, 151_204, 160_000, 160_000)).toBe('새벽질주보다 0.08초 빨랐습니다.');
    expect(line(151_204, 150_100, 151_210, 160_000)).toBe('민수_02보다 0.006초 빨랐습니다.');
    expect(line(151_204, 150_203, 152_205, 160_000)).toBeUndefined();
  });

  it('차이는 결과표의 숫자처럼 버린다(소수 계산의 끝자리에는 흔들리지 않는다)', () => {
    const line = (mine: number, first: number): string | undefined => finishCard(race([IN(mine), IN(first), IN(190_000), IN(190_000)]))!.line;
    expect(line(151_089.9, 151_000)).toBe('새벽질주보다 0.08초 늦었습니다.');
    expect(line(131_407.8, 131_067.8)).toBe('새벽질주보다 0.34초 늦었습니다.'); // 뺄셈은 339.9999…
    expect(line(151_000.7, 151_000)).toBe('새벽질주보다 0.001초 늦었습니다.');
  });

  it('같은 기록이면 같다고 한다', () => {
    const card = finishCard(race([IN(151_000.3), IN(151_000), IN(151_200), {}]))!;
    expect(card).toMatchObject({ place: 1, line: '새벽질주도 같은 기록입니다.' });
    expect(finishCard(race([IN(151_000), IN(151_000.3), IN(150_900), {}]))).toMatchObject({ place: 2, line: '새벽질주도 같은 기록입니다.' });
  });

  it('들어오지 못했으면 TIME UP. 판이 닫혔는데 기록이 없을 때도', () => {
    const want = { word: 'TIME UP', total: 4, line: '완주하지 못했습니다.' };
    expect(finishCard(race([{ state: 'out' }, IN(120_000), {}, {}]))).toEqual(want);
    expect(finishCard(race([{}, IN(120_000), {}, {}], { backMs: 8000 }))).toEqual(want);
  });
});

describe('끊긴 채 들어왔다', () => {
  // 방이 내 기록을 받기 전에 판이 닫히면 그 기록은 없던 것이 되고 나는 완주하지 못한 사람이 된다
  const four = [IN(151_204), IN(151_124), IN(151_300), {}];

  it('방이 내 기록을 받기 전이면 순위도 차이도 말하지 않고, 다시 연결하는 중이라고 한다. 내 기록은 그대로 보인다', () => {
    const card = finishCard(race(four, { offline: true, received: false }))!;
    expect(card).toEqual({ word: 'FINISH', place: undefined, total: 4, ms: 151_204, bestLapMs: 75_000, line: '다시 연결하는 중입니다.' });
    expect(finishCard(race([IN(150_000), IN(151_000)], { offline: true }))!.place).toBeUndefined();
  });

  it('연결이 멀쩡하면 받기 전에도, 받았으면 끊겨도 바로 순위를 말한다', () => {
    const want = { place: 2, line: '새벽질주보다 0.08초 늦었습니다.' };
    expect(finishCard(race(four, { offline: false, received: false }))).toMatchObject(want);
    expect(finishCard(race(four, { offline: true, received: true }))).toMatchObject(want);
  });

  it('내 기록이 없던 것이 되면 바뀌는 순위만 정해지지 않았다', () => {
    const s = race(four, { offline: true, received: false });
    expect([151_124, 151_204, 151_300].map((ms) => settled(s, ms))).toEqual([true, false, false]);
  });

  it('받았어도 끊긴 동안 남의 기록을 모르면, 그 사람이 아니라 내 연결을 기다린다', () => {
    const quiet = { heardMs: 140_000, leftM: 0 };
    expect(finishCard(race([IN(151_000), quiet, quiet], { offline: true, received: true }))).toMatchObject({ place: undefined, line: '다시 연결하는 중입니다.' });
  });

  it('들어오지 못했으면 끊겨 있어도 TIME UP', () => {
    expect(finishCard(race([{ state: 'out' }, IN(120_000)], { offline: true, received: false }))!.line).toBe('완주하지 못했습니다.');
  });
});

describe('종료 시계', () => {
  it('남은 초를 올려 적는다', () => {
    expect([30_000, 29_999, 9_001, 9_000, 1, 0, -500, 61_000].map(clockText)).toEqual(['0:30', '0:30', '0:10', '0:09', '0:01', '0:00', '0:00', '1:01']);
  });

  it('10초로 보일 때부터 늦었다고 알린다', () => {
    expect([10_001, 10_000, 0].map(isLate)).toEqual([false, true, true]);
  });
});
