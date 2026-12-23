import { describe, expect, it } from 'vitest';
import { finishRace as race, inAt } from './finishTestKit';
import { resultBoard, type ResultLine } from './roomResultsModel';
import type { RoomAiFinisher, RoomFinisher, RoomFinishState } from './types';

const names = (s: RoomFinishState): string[] => resultBoard(s).rows.map((r) => r.name);
/** 순위 · 이름 · 기록 칸. */
const rows = (s: RoomFinishState): string[] => resultBoard(s).rows.map((r) => `${r.rank ?? '-'} ${r.name} ${r.time}`);
const lost: Partial<RoomFinisher> = { state: 'lost', heardMs: 90_000 };
const bot = (id: number, ms: number | null, leftM?: number): RoomAiFinisher => ({ id, name: `AI ${id}`, car: '720S', color: '#0b3d91', ms, leftM });

describe('줄의 차례', () => {
  it('들어온 사람은 기록 순, 그 아래로 달리는 사람, 맨 아래 완주 못 한 사람. 같은 무리끼리는 받은 차례', () => {
    expect(names(race([{ state: 'out' }, {}, inAt(150_000), inAt(149_000)]))).toEqual(['달리는거북이', '민수_02', '새벽질주', '나']);
    // 남은 거리가 더 짧아도 앞뒤는 순위표가 정한다(나란히 달릴 때 줄이 오르내리지 않게)
    expect(names(race([inAt(149_000), { leftM: 300 }, { leftM: 299 }, {}]))).toEqual(['나', '새벽질주', '민수_02', '달리는거북이']);
  });

  it('판이 닫히면 남은 사람은 모두 완주 못 함이다', () => {
    expect(rows(race([inAt(150_000), {}, { state: 'lost' }, inAt(149_000)], { backMs: 8000 }))).toEqual(['1 달리는거북이 2:29.000', '2 나 +1.000', '- 새벽질주 완주 못 함', '- 민수_02 완주 못 함']);
  });
});

describe('기록 칸', () => {
  it('1등은 기록, 나머지는 1등과의 차이. 달리는 사람은 남은 거리(10m 단위로 올린다)', () => {
    expect(rows(race([inAt(131_407.8), inAt(131_067.8), { leftM: 611 }, { leftM: 2480.2 }]))).toEqual(['1 새벽질주 2:11.067', '2 나 +0.340', '- 민수_02 620m 남음', '- 달리는거북이 2,490m 남음']);
    for (const leftM of [0.3, 0]) expect(rows(race([inAt(151_000), { leftM }]))[1]).toBe('- 새벽질주 10m 남음');
  });

  it('남은 거리를 모르면 달리는 랩, 끊겼으면 끊김', () => {
    expect(rows(race([inAt(151_000), { leftM: undefined, laps: 1 }, lost])).slice(1)).toEqual(['- 새벽질주 2/2랩', '- 민수_02 끊김']);
    // 다 돌았는데 기록만 늦는 사이에도 없는 랩을 말하지 않는다
    expect(rows(race([inAt(151_000), { leftM: undefined, laps: 2 }]))[1]).toBe('- 새벽질주 2/2랩');
  });

  it('말을 쓴 칸과 달리는 줄 · 완주 못 한 줄을 가른다', () => {
    const board = resultBoard(race([inAt(151_000), {}, lost, { state: 'out' }]));
    expect(board.rows.map(({ state, word }) => [state, word])).toEqual([['in', false], ['running', true], ['running', true], ['out', true]]);
  });

  it('최고 랩은 사람 가운데 가장 빠른 것을 알린다. 아직 없으면 빈칸', () => {
    const board = resultBoard(race([{ ...inAt(151_000), bestLapMs: 75_100 }, { bestLapMs: 74_900 }, { bestLapMs: null }], { ai: [bot(1, 140_000)] }));
    expect(board.rows.map(({ name, best, fastest }) => [name, best, fastest])).toEqual([['AI 1', '', false], ['나', '1:15.100', false], ['새벽질주', '1:14.900', true], ['민수_02', '', false]]);
  });

  it('내가 끊겨 순위를 비워 둔 동안에는 가장 빠른 랩도 아직 말하지 않는다. 순위가 다 정해지면 말한다', () => {
    const quick = (over: Partial<RoomFinishState>): boolean[] => resultBoard(race([inAt(151_204), inAt(151_124)], over)).rows.map((r) => r.fastest);
    expect(quick({ offline: true, received: false })).toEqual([false, false]);
    expect(quick({ offline: true, received: true })).toEqual([false, true]);
    expect(quick({})).toEqual([false, true]);
    // 이어져 있으면 남의 늦은 기록 때문에 순위가 비어 있어도 그대로 둔다
    expect(resultBoard(race([inAt(151_204), { state: 'lost', heardMs: 90_000 }])).rows.map((r) => r.fastest)).toEqual([true, false]);
  });
});

describe('순위 칸', () => {
  it('같은 기록은 같은 순위', () => {
    expect(rows(race([inAt(151_000), inAt(151_000.3), inAt(151_002), inAt(153_000)])).map((r) => r[0])).toEqual(['1', '1', '3', '4']);
  });

  it('더 빠른 기록이 늦게 올 수 있는 줄부터 비운다', () => {
    const s = (heardMs: number): string[] => rows(race([inAt(151_204), inAt(151_124), { state: 'lost', heardMs, leftM: 0 }, {}])).map((r) => r[0]!);
    expect(s(151_100)).toEqual(['-', '-', '-', '-']);
    expect(s(151_150)).toEqual(['1', '-', '-', '-']);
    expect(s(151_204)).toEqual(['1', '2', '-', '-']);
  });

  it('내가 끊긴 채 들어와 방이 아직 모르면 내 줄부터 비운다', () => {
    const s = (over: Partial<RoomFinishState>): string[] => rows(race([inAt(151_204), inAt(151_124), inAt(152_000), {}], over)).map((r) => r[0]!);
    expect(s({ offline: true, received: false })).toEqual(['1', '-', '-', '-']);
    expect(s({ offline: true, received: true })).toEqual(['1', '2', '3', '-']);
    expect(s({ offline: false, received: false })).toEqual(['1', '2', '3', '-']);
  });
});

describe('머리', () => {
  const head = (s: RoomFinishState): (string | number | undefined)[] => {
    const { title, sub, place, total } = resultBoard(s);
    return [title, sub, place, total];
  };

  it('채워지는 동안에는 몇 명이 들어왔는지, 다 차면 코스', () => {
    const four = [inAt(151_204), {}, {}, inAt(151_124)];
    expect(head(race(four))).toEqual(['달리는거북이 우승', '4명 중 2명 완주', 2, 4]);
    expect(head(race(four, { backMs: 8000 }))).toEqual(['달리는거북이 우승', '크레센트 베이 서킷 · 2랩 · 낮 · 맑음', 2, 4]);
  });

  it('내가 이기면 VICTORY, 함께 이기면 공동 우승', () => {
    expect(head(race([inAt(150_000), inAt(151_000)]))[0]).toBe('VICTORY');
    expect(head(race([inAt(150_000), inAt(150_000), inAt(151_000)]))[0]).toBe('공동 우승');
    expect(head(race([inAt(151_000), inAt(150_000), inAt(150_000)]))[0]).toBe('2명 공동 우승');
  });

  it('1등이 정해지지 않았으면 FINISH와 기다리는 사람. 내 순위도 비운다', () => {
    expect(head(race([inAt(151_204), lost, {}, inAt(151_124)]))).toEqual(['FINISH', '새벽질주의 기록을 기다리는 중', undefined, 4]);
  });

  it('공동 우승이 될 기록이 아직 올 수 있으면 우승자를 말하지 않는다', () => {
    const at = (heardMs: number, ...ms: number[]): unknown => head(race([...ms.map(inAt), { heardMs, leftM: 0 }]))[0];
    expect(at(150_000.3, 150_000)).toBe('FINISH');
    expect(at(150_000.6, 150_000)).toBe('VICTORY');
    // 이미 함께 이긴 사람이 있으면 그 가운데 늦은 기록부터 센다
    expect(at(150_000.7, 150_000, 150_000.4)).toBe('FINISH');
    expect(at(151_000, 150_000, 150_000.4)).toBe('공동 우승');
  });

  it('내가 끊긴 채 들어와 방이 아직 모르면: 이긴 것이 나면 우승자도 비우고, 남이 먼저면 그 사람은 말한다', () => {
    const cut = { offline: true, received: false };
    expect(head(race([inAt(150_000), inAt(151_000), {}], cut))).toEqual(['FINISH', '다시 연결하는 중입니다.', undefined, 3]);
    expect(head(race([inAt(151_000), inAt(150_000), {}], cut))).toEqual(['새벽질주 우승', '다시 연결하는 중입니다.', undefined, 3]);
    expect(head(race([inAt(150_000), inAt(151_000), {}], { ...cut, received: true }))).toEqual(['VICTORY', '3명 중 2명 완주', 1, 3]);
  });

  it('1등은 정해졌고 내 순위만 모르면 우승자를 말하고 기다리는 사람을 쓴다', () => {
    expect(head(race([inAt(151_204), { state: 'lost', heardMs: 151_150, leftM: 0 }, inAt(151_124)]))).toEqual(['민수_02 우승', '새벽질주의 기록을 기다리는 중', undefined, 3]);
  });

  it('나는 완주하지 못했다: 순위가 없다', () => {
    expect(head(race([{ state: 'out' }, inAt(150_000), {}], {}))).toEqual(['새벽질주 우승', '3명 중 1명 완주', undefined, 3]);
  });

  it('아무도 들어오지 못한 판', () => {
    expect(head(race([{ state: 'out' }, { state: 'out' }], { backMs: 8000 }))[0]).toBe('레이스 결과');
  });
});

describe('발', () => {
  it('채워지는 동안에는 종료 시계(10초부터 노랑), 닫히면 대기실까지 몇 초', () => {
    const foot = (s: Partial<RoomFinishState>): unknown => resultBoard(race([inAt(150_000), {}], { deadlineMs: 180_000, ...s })).foot;
    expect(foot({ nowMs: 153_000 })).toEqual({ until: '0:27', late: false });
    expect(foot({ nowMs: 171_000 })).toEqual({ until: '0:09', late: true });
    expect(foot({ nowMs: 153_000, backMs: 7_200 })).toEqual({ back: 8 });
    expect(foot({ nowMs: 153_000, backMs: -20 })).toEqual({ back: 0 });
    // 내 기록이 방에 닿기 전에는 마감을 모른다
    expect(foot({ deadlineMs: null })).toBeUndefined();
  });

  it('Enter로 먼저 나가기: 방이 판을 닫은 뒤이거나, 끊겨서 방이 데려가 줄 수 없을 때', () => {
    const leave = (s: Partial<RoomFinishState>): boolean => resultBoard(race([inAt(150_000), {}], { deadlineMs: 180_000, ...s })).leave;
    expect(leave({})).toBe(false);
    expect(leave({ backMs: 7_200 })).toBe(true);
    expect(leave({ offline: true })).toBe(true);
    expect(leave({ offline: true, deadlineMs: null })).toBe(true);
  });
});

describe('AI 줄', () => {
  const two = [inAt(151_204), inAt(151_124)];

  it('주지 않으면 사람만 선다', () => {
    expect(names(race(two))).toEqual(['새벽질주', '나']);
  });

  it('기록 순으로 사이에 끼되 순위는 비우고, 사람의 순위 · 우승 · 사람 수를 바꾸지 않는다', () => {
    const s = race(two, { ai: [bot(1, 151_180), bot(2, 149_880), bot(3, 152_750)] });
    expect(rows(s)).toEqual(['- AI 2 2:29.880', '1 새벽질주 2:31.124', '- AI 1 +0.056', '2 나 +0.080', '- AI 3 +1.626']);
    expect(resultBoard(s)).toMatchObject({ title: '새벽질주 우승', place: 2, total: 2 });
    expect(resultBoard(s).rows.map((r) => r.ai)).toEqual([true, false, true, false, true]);
  });

  it('아직 달리는 사람과 AI는 남은 거리 순으로 섞인다. 거리를 모르면 아래. 판이 닫혔는데 기록이 없는 AI는 맨 아래. 마감 뒤의 기록도 기록이다', () => {
    const ai = [bot(1, null, 400), bot(2, null), bot(3, 190_000)];
    const s = (over: Partial<RoomFinishState>): string[] => rows(race([inAt(151_000), {}, { state: 'out' }], { ai, deadlineMs: 181_000, ...over }));
    expect(s({})).toEqual(['1 나 2:31.000', '- AI 3 +39.000', '- AI 1 400m 남음', '- 새벽질주 1,000m 남음', '- AI 2 ', '- 민수_02 완주 못 함']);
    expect(s({ backMs: 8000 }).slice(1)).toEqual(['- AI 3 +39.000', '- 새벽질주 완주 못 함', '- 민수_02 완주 못 함', '- AI 1 완주 못 함', '- AI 2 완주 못 함']);
  });

  it('사람끼리의 앞뒤는 순위표가 정한 그대로 두고 AI만 사이에 낀다. 앞선 사람이 하나라도 있으면 그 아래다', () => {
    const ai = [bot(1, null, 900), bot(2, null, 120)];
    expect(names(race([inAt(149_000), { leftM: 300 }, { leftM: 299 }, { leftM: 1500 }], { ai }))).toEqual(['나', 'AI 2', '새벽질주', '민수_02', 'AI 1', '달리는거북이']);
    // 끊긴 사람은 마지막으로 들은 자리에 있다. 순위표가 아직 그 아래에 둔 사람이 AI보다 앞서 있으면 AI는 그 사람 아래다
    expect(names(race([inAt(149_000), { state: 'lost', leftM: 2000 }, { leftM: 500 }], { ai: [bot(1, null, 1000)] }))).toEqual(['나', '새벽질주', '민수_02', 'AI 1']);
    expect(names(race([inAt(149_000), { leftM: undefined }], { ai: [bot(1, null, 2900)] }))).toEqual(['나', 'AI 1', '새벽질주']);
  });

  it('나란히 달리는 사람과 AI의 줄은 오르내리지 않는다: 친구의 자리는 소식이 닿을 때마다 뛴다. 넉넉히 앞서면 바꾼다', () => {
    const at = (human: number, ai: number, before?: ResultLine[]) => resultBoard(race([inAt(149_000), { leftM: human }], { ai: [bot(1, null, ai)] }), before).rows;
    let rows = at(500, 510);
    const seen: string[] = [];
    for (let k = 0; k < 40; k++) {
      rows = at(500 - 8 * (k - (k % 6)), 505 - 8 * k, rows); // 사람의 소식은 여섯 번에 한 번 닿는다
      seen.push(rows.map((r) => r.name).join());
    }
    expect(new Set(seen).size).toBeLessThanOrEqual(2);
    expect(seen.filter((v, i) => i > 0 && v !== seen[i - 1]).length, '한 번보다 많이 바뀌지 않는다').toBeLessThanOrEqual(1);
    rows = at(300, 400, rows);
    expect(rows.map((r) => r.name)).toEqual(['나', '새벽질주', 'AI 1']);
    expect(at(300, 200, rows).map((r) => r.name)).toEqual(['나', 'AI 1', '새벽질주']);
  });

  it('사람과 번호가 같아도 줄의 열쇠는 다르다', () => {
    const keys = resultBoard(race(two, { ai: [bot(0, 1), bot(1, 2)] })).rows.map((r) => r.key);
    expect(new Set(keys).size).toBe(4);
  });
});
