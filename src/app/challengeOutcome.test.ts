import { describe, expect, it } from 'vitest';
import type { SubmitResult } from '../save/ghostStore';
import { formatLapTime } from '../ui/hud/format';
import { CLOSE_MS, TOO_LONG_NOTE, UNSAVED_NOTE, outcomeView, rivalOutcomeView, tooLongView } from './challengeOutcome';

const r = (o: Partial<SubmitResult>): SubmitResult => ({ newBest: false, carBest: false, prevBestMs: undefined, prevCarBestMs: undefined, ...o });
const NEXT = '다음 판부터는 방금 달린 그대로 함께 달리는 차와 겨룹니다';
const UNSAVED = '기록을 저장하지 못했습니다';

describe('outcomeView', () => {
  it('첫 기록: 다음 판부터 방금 달린 그대로 함께 달리는 차가 나온다는 안내', () => {
    expect(outcomeView(r({ newBest: true, carBest: true }), 92410)).toEqual({
      kind: 'first',
      title: '첫 기록',
      rows: [{ k: '이번', v: '1:32.410' }],
      note: NEXT,
    });
  });

  it('신기록: 이번은 보라(--best), 이전 최고, 차이는 초록(--gain, 세 자리). 안내 줄 없음(안내 카드가 이미 가르쳤다)', () => {
    expect(outcomeView(r({ newBest: true, carBest: true, prevBestMs: 92410, prevCarBestMs: 92410 }), 91990)).toEqual({
      kind: 'best',
      title: 'NEW BEST',
      rows: [
        { k: '이번', v: '1:31.990', tone: 'best' },
        { k: '이전 최고', v: '1:32.410' },
        { k: '차이', v: '−0.420', tone: 'gain' },
      ],
    });
  });

  it('차이는 화면에 쓴 두 시각(내림)의 차라 셈이 맞는다(랩 시각은 틱 안에서 보간해 소수 ms가 있다)', () => {
    const v = outcomeView(r({ newBest: true, carBest: true, prevBestMs: 92410.2 }), 91990.9);
    expect(v.rows.map((row) => row.v)).toEqual(['1:31.990', '1:32.410', '−0.420']);
    // 1ms 안으로 깼어도 신기록이면 앞선 쪽(−, 초록)으로 쓴다.
    const tie = outcomeView(r({ newBest: true, carBest: true, prevBestMs: 90000.9 }), 90000.1);
    expect(tie.rows[2]).toEqual({ k: '차이', v: '−0.000', tone: 'gain' });
    expect(outcomeView(r({ prevBestMs: 90000.1, prevCarBestMs: 90000.1 }), 90080.9).rows[2]).toEqual({ k: '차이', v: '+0.080', tone: 'behind' });
  });

  it('이 차로는 가장 빠름(그 차의 이전 기록을 줄임, 전체 최고는 못 깸): 제목만(설명 줄 없음)', () => {
    const v = outcomeView(r({ carBest: true, prevBestMs: 90000, prevCarBestMs: 95612.9 }), 95200.4);
    expect(v).toEqual({
      kind: 'carBest',
      title: '이 차로는 가장 빠른 기록',
      rows: [
        { k: '이번', v: '1:35.200' },
        { k: '최고', v: '1:30.000' },
        { k: '차이', v: '+5.200', tone: 'behind' },
      ],
    });
  });

  it('그 차로 처음 달린 판(전체 최고는 못 깸)은 따로 알리지 않는다: 늘 참이라 소식이 아니다 — 그냥 못 깸과 같다(제목 없음)', () => {
    const v = outcomeView(r({ carBest: true, prevBestMs: 90000 }), 95000);
    expect(v).toEqual({
      kind: 'slower',
      rows: [
        { k: '이번', v: '1:35.000' },
        { k: '최고', v: '1:30.000' },
        { k: '차이', v: '+5.000', tone: 'behind' },
      ],
    });
    expect(outcomeView(r({ carBest: true, prevBestMs: 90000 }), 90080).kind).toBe('close');
    expect(outcomeView(r({ carBest: true, prevBestMs: 90000 }), 90000.5).kind).toBe('tie');
  });

  it('그 차의 기록을 줄였으면 같은 시각·아까움보다 먼저', () => {
    expect(outcomeView(r({ carBest: true, prevBestMs: 90000, prevCarBestMs: 91000 }), 90080).kind).toBe('carBest');
    const same = outcomeView(r({ carBest: true, prevBestMs: 90000, prevCarBestMs: 91000 }), 90000.5);
    expect(same.kind).toBe('carBest');
    expect(same.rows[2]).toEqual({ k: '차이', v: '±0.000' });
  });

  it('0.2초 안으로 못 깸: 「거의 다 왔습니다」(숫자 없이 — 차이는 바로 아래 줄에 세 자리로 있다)', () => {
    const v = outcomeView(r({ prevBestMs: 90000, prevCarBestMs: 90000 }), 90080);
    expect(v.kind).toBe('close');
    expect(v.title).toBe('거의 다 왔습니다');
    expect(v.rows[2]).toEqual({ k: '차이', v: '+0.080', tone: 'behind' });
    expect(v.note).toBeUndefined();
    const at = (ms: number) => outcomeView(r({ prevBestMs: 90000, prevCarBestMs: 90000 }), ms);
    expect(at(90004).title).toBe('거의 다 왔습니다');
    expect(at(90000 + CLOSE_MS).kind).toBe('close');
    expect(at(90001 + CLOSE_MS).kind).toBe('slower');
  });

  it('최고 기록과 같은 시각(내림한 ms가 같고 신기록이 아님): 똑같다는 제목, 차이는 색 없는 ±0.000, 안내 없음', () => {
    const v = outcomeView(r({ prevBestMs: 90000.2, prevCarBestMs: 90000.2 }), 90000.7);
    expect(v).toEqual({
      kind: 'tie',
      title: '최고 기록과 똑같습니다',
      rows: [
        { k: '이번', v: '1:30.000' },
        { k: '최고', v: '1:30.000' },
        { k: '차이', v: '±0.000' },
      ],
    });
  });

  /*
   * 목표를 모르고 출발한 판(targetUnknown — 이 PC 사본이 서버 「내 기록」을 받지 못한 채 출발: 못 받음 · 기다리다 8초를 넘김): 칸 최고가 없어 보여도
   * 서버에는 더 빠른 기록이 있을 수 있다 — 「첫 기록」이라 단정하지 않고 제목·안내 없이 이번 시각만(순위 줄은 올리기 답이 말한다 — showsRankLine).
   */
  it('목표를 모르고 낸 판: 칸 최고가 없어 보여도 「첫 기록」이라 하지 않는다 — 제목·안내 없이 이번 시각만', () => {
    const blind = { kind: 'unknown', rows: [{ k: '이번', v: '1:32.410' }] };
    expect(outcomeView(r({ newBest: true, carBest: true }), 92410, true, undefined, true)).toEqual(blind);
    expect(outcomeView(r({}), 92410, false, undefined, true)).toEqual(blind);
    // 견줄 기록이 있으면(이 PC에 남은 기록) 그 기록과 견준다 — 지금과 같다
    expect(outcomeView(r({ newBest: true, carBest: true, prevBestMs: 92410, prevCarBestMs: 92410 }), 91990, true, undefined, true).kind).toBe('best');
    // 기본은 목표를 안다(지금 호출 그대로)
    expect(outcomeView(r({ newBest: true, carBest: true }), 92410, true, undefined).kind).toBe('first');
  });

  it('저장하지 못한 판(saved = false): 「다음 판부터 …」 없음, 더 빨랐으면 앞선 차이(−)와 저장하지 못했다는 안내만(제목 없음)', () => {
    expect(outcomeView(r({}), 92410, false)).toEqual({ kind: 'first', title: '첫 기록', rows: [{ k: '이번', v: '1:32.410' }] });
    const v = outcomeView(r({ prevBestMs: 92410 }), 91990, false);
    expect(v).toEqual({
      kind: 'unsaved',
      rows: [
        { k: '이번', v: '1:31.990' },
        { k: '최고', v: '1:32.410' },
        { k: '차이', v: '−0.420', tone: 'gain' },
      ],
      note: UNSAVED,
    });
    // 0.2초 안으로 앞섰어도 「거의 다 왔습니다」가 아니다.
    expect(outcomeView(r({ prevBestMs: 92410 }), 92300, false).kind).toBe('unsaved');
    // 더 느렸으면 잃은 것이 없다: 그냥 못 깸.
    const slow = outcomeView(r({ prevBestMs: 92410 }), 93000, false);
    expect(slow.kind).toBe('slower');
    expect(slow.note).toBeUndefined();
  });

  describe('직전보다 빨라졌으면(못 깬 판만): 「직전보다 0.35초 빨라졌습니다」', () => {
    // 최고 기록 1:30.000, 이번 1:33.000(그냥 못 깸) · 1:30.080(아깝게 못 깸).
    const best = r({ prevBestMs: 90000, prevCarBestMs: 90000 });

    it('그냥 못 깸·아깝게 못 깸에서 바로 전 판보다 빨랐으면 안내 줄(소수 두 자리)', () => {
      const slower = outcomeView(best, 93000, true, 93350);
      expect(slower.kind).toBe('slower');
      expect(slower.title).toBeUndefined();
      expect(slower.note).toBe('직전보다 0.35초 빨라졌습니다');
      const close = outcomeView(best, 90080, true, 90500);
      expect(close.kind).toBe('close');
      expect(close.note).toBe('직전보다 0.42초 빨라졌습니다');
      // 1초 넘게 줄여도 같은 꼴, 화면에 쓴 시각(내림)끼리의 차를 반올림한다.
      expect(outcomeView(best, 93000.9, true, 94205.2).note).toBe('직전보다 1.21초 빨라졌습니다');
    });

    it('바로 전 판보다 느렸으면 아무것도 쓰지 않는다(나무라지 않는다)', () => {
      expect(outcomeView(best, 93000, true, 92650).note).toBeUndefined();
    });

    it('바로 전 판과 같으면(화면 시각이 같으면) 쓰지 않는다', () => {
      expect(outcomeView(best, 93000, true, 93000).note).toBeUndefined();
      expect(outcomeView(best, 93000.2, true, 93000.9).note).toBeUndefined();
    });

    it('반올림해 0.00초면 쓰지 않는다', () => {
      expect(outcomeView(best, 93000, true, 93004).note).toBeUndefined();
      expect(outcomeView(best, 93000, true, 93005).note).toBe('직전보다 0.01초 빨라졌습니다');
    });

    it('바로 전 판이 없으면(묶음의 첫 판) 쓰지 않는다', () => {
      expect(outcomeView(best, 93000, true).note).toBeUndefined();
      expect(outcomeView(best, 93000, true, undefined).note).toBeUndefined();
    });

    it('첫 기록·신기록·같은 시각·저장 못 함·이 차로는 가장 빠름에는 쓰지 않는다(그 판의 안내 그대로)', () => {
      const prev = 99999;
      expect(outcomeView(r({ newBest: true, carBest: true }), 92410, true, prev).note).toBe(NEXT);
      expect(outcomeView(r({ newBest: true, carBest: true, prevBestMs: 92410 }), 91990, true, prev).note).toBeUndefined();
      expect(outcomeView(best, 90000.5, true, prev)).toMatchObject({ kind: 'tie' });
      expect(outcomeView(best, 90000.5, true, prev).note).toBeUndefined();
      expect(outcomeView(r({ prevBestMs: 92410 }), 91990, false, prev).note).toBe(UNSAVED);
      const carBest = outcomeView(r({ carBest: true, prevBestMs: 90000, prevCarBestMs: 95612 }), 95200, true, prev);
      expect(carBest.kind).toBe('carBest');
      expect(carBest.note).toBeUndefined();
    });
  });

  it('그냥 못 깸: 제목·안내 없음', () => {
    const v = outcomeView(r({ prevBestMs: 90000, prevCarBestMs: 90000 }), 93000);
    expect(v.kind).toBe('slower');
    expect(v.title).toBeUndefined();
    expect(v.note).toBeUndefined();
    expect(v.rows).toHaveLength(3);
  });
});

describe('tooLongView(기록 한도 10분을 넘겨 저장하지 않은 판)', () => {
  it('안내는 「10분이 넘은 주행은 저장하지 않습니다」(마침표 없음, 한도에서 나온 숫자)', () => {
    expect(TOO_LONG_NOTE).toBe('10분이 넘은 주행은 저장하지 않습니다');
  });

  it('기록이 있으면: 제목 없이 이번 · 최고 · 차이(뒤짐 노랑)와 안내', () => {
    const v = tooLongView(r({ prevBestMs: 92410, prevCarBestMs: 92410 }), 612_345);
    expect(v.kind).toBe('unsaved');
    expect(v.title).toBeUndefined();
    expect(v.rows).toEqual([
      { k: '이번', v: formatLapTime(612_345) },
      { k: '최고', v: formatLapTime(92410) },
      { k: '차이', v: '+519.935', tone: 'behind' },
    ]);
    expect(v.note).toBe(TOO_LONG_NOTE);
  });

  it('첫 판이어도 「첫 기록」이라 하지 않는다: 이번 시각과 안내만', () => {
    expect(tooLongView(r({}), 612_345)).toEqual({ kind: 'unsaved', rows: [{ k: '이번', v: formatLapTime(612_345) }], note: TOO_LONG_NOTE });
  });

  it('상대와 겨룬 판이면 줄은 「이번 · 닉네임 · 차이」(상대와) — 제목·mine 없이 같은 까닭 한 줄(순위 줄·효과음 없음)', () => {
    const rival = { name: '달리는거북이', lapMs: 92410 };
    const rows = [
      { k: '이번', v: formatLapTime(612_345) },
      { k: '달리는거북이', v: '1:32.410', name: true },
      { k: '차이', v: '+519.935', tone: 'behind' },
    ];
    // 신기록·첫 기록이 될 판이어도 저장하지 않았으니 따지지 않는다(이번 시각은 흰색)
    expect(tooLongView(r({ newBest: true, carBest: true, prevBestMs: 700_000 }), 612_345, rival)).toEqual({ kind: 'unsaved', rows, note: TOO_LONG_NOTE });
    expect(tooLongView(r({}), 612_345, rival)).toEqual({ kind: 'unsaved', rows, note: TOO_LONG_NOTE });
  });
});

describe('온라인 순위 상태(online)', () => {
  it('결과 내기는 순위 상태를 정하지 않는다 — 올릴 판인지는 올리기가 정해 붙인다(challengeRank.ts)', () => {
    const views = [
      outcomeView(r({ newBest: true, carBest: true }), 92410),
      outcomeView(r({ newBest: true, carBest: true, prevBestMs: 92410 }), 91990),
      outcomeView(r({ prevBestMs: 95000 }), 93000, false),
      outcomeView(r({ carBest: true, prevBestMs: 90000, prevCarBestMs: 95000 }), 93000),
      outcomeView(r({ prevBestMs: 90000 }), 90000),
      outcomeView(r({ prevBestMs: 90000 }), 90100),
      outcomeView(r({ prevBestMs: 90000 }), 95000),
      tooLongView(r({}), 612_345),
      outcomeView(r({ newBest: true, carBest: true }), 92410, true, undefined, true),
    ];
    expect(views.map((v) => v.kind)).toEqual(['first', 'best', 'unsaved', 'carBest', 'tie', 'close', 'slower', 'unsaved', 'unknown']);
    for (const v of views) expect('online' in v, v.kind).toBe(false);
  });
});


/*
 * 상대(남의 기록)와 견준 판(설계 docs/plans/2026-12-21-rival-ghost-design.md 2-5): 줄은 늘 「이번 · (닉네임) · 차이」, 제목·차이 색은 상대와 견준 것.
 * 내 기록 소식은 안내 한 줄로만 — 저장 못 함 > 내 신기록 > 첫 기록 > 직전보다 빨라짐(진 판만). 순위 줄을 낼 판인지는 mine(첫 기록·신기록·모름)이 말한다.
 */
describe('rivalOutcomeView(상대와 견준 결과)', () => {
  const RIVAL = { name: '달리는거북이', lapMs: 92410 };
  const CUT = (s: string) => `내 최고 기록을 ${s}초 줄였습니다`;
  /** 졌지만 내 신기록인 판의 제목과 안내 줄(제목과 겹치지 않게 줄인 양만). */
  const LOSE_BEST = '내 최고 기록 경신';
  const SHORT = (s: string) => `${s}초 줄였습니다`;
  const FIRST = '이 코스 첫 기록입니다';
  /** 제목 없는 짐 판이 이 코스 첫 기록이면 제목(내 기록 판의 첫 기록과 같은 말). */
  const FIRST_TITLE = '첫 기록';

  // 상대 1:32.410과 견준 네 경우 — 이번 시각 · 제목 · 차이 줄.
  const cases = [
    { lap: 91990, kind: 'rivalWin', title: '상대를 이겼습니다', now: '1:31.990', gap: { k: '차이', v: '−0.420', tone: 'gain' } },
    { lap: 92410.7, kind: 'rivalTie', title: '상대와 같은 기록입니다', now: '1:32.410', gap: { k: '차이', v: '±0.000' } },
    { lap: 92490, kind: 'rivalClose', title: '거의 따라잡았습니다', now: '1:32.490', gap: { k: '차이', v: '+0.080', tone: 'behind' } },
    { lap: 95000, kind: 'rivalLose', title: undefined, now: '1:35.000', gap: { k: '차이', v: '+2.590', tone: 'behind' } },
  ] as const;
  const titled = (title: string | undefined) => (title === undefined ? {} : { title });

  for (const c of cases) {
    describe(c.kind, () => {
      it('내 신기록: 이번 시각은 보라, 안내 한 줄에 줄인 만큼(내 이전 최고와 화면 시각끼리, 세 자리) — 제목 없는 짐 판은 제목 「내 최고 기록 경신」 + 줄인 양만, mine = best', () => {
        const cut = ((96000 - Math.floor(c.lap)) / 1000).toFixed(3);
        const rows = [{ k: '이번', v: c.now, tone: 'best' }, { k: '달리는거북이', v: '1:32.410', name: true }, c.gap];
        expect(rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 96000, prevCarBestMs: 96000 }), c.lap, RIVAL)).toEqual({
          kind: c.kind,
          title: c.title ?? LOSE_BEST,
          rows,
          note: c.title === undefined ? SHORT(cut) : CUT(cut),
          mine: 'best',
        });
      });

      it('이 코스 첫 기록(이번 시각은 흰색, mine = first): 상대 제목 + 안내 「이 코스 첫 기록입니다」 — 제목 없는 짐 판은 제목 「첫 기록」, 안내 줄은 겹쳐 뺀다', () => {
        expect(rivalOutcomeView(r({ newBest: true, carBest: true }), c.lap, RIVAL)).toEqual({
          kind: c.kind,
          title: c.title ?? FIRST_TITLE,
          rows: [{ k: '이번', v: c.now }, { k: '달리는거북이', v: '1:32.410', name: true }, c.gap],
          ...(c.title === undefined ? {} : { note: FIRST }),
          mine: 'first',
        });
      });

      it('내 최고 기록은 못 깸: 안내·mine 없음(그 차의 기록을 줄였어도 — 상대 판은 상대와만 견준다)', () => {
        const expected = { kind: c.kind, ...titled(c.title), rows: [{ k: '이번', v: c.now }, { k: '달리는거북이', v: '1:32.410', name: true }, c.gap] };
        expect(rivalOutcomeView(r({ prevBestMs: 90000, prevCarBestMs: 90000 }), c.lap, RIVAL)).toEqual(expected);
        expect(rivalOutcomeView(r({ carBest: true, prevBestMs: 90000, prevCarBestMs: 99000 }), c.lap, RIVAL)).toEqual(expected);
      });
    });
  }

  it('닉네임이 그대로 줄 이름이 된다(12자도 줄이지 않는다 — 줄임은 화면 몫). 그 줄은 이름 줄(name — 화면이 「이번」·「차이」 같은 이름표와 다르게 쓴다)', () => {
    const v = rivalOutcomeView(r({ prevBestMs: 90000 }), 95000, { name: 'SpeedRacer12', lapMs: 91234.5 });
    expect(v.rows[1]).toEqual({ k: 'SpeedRacer12', v: '1:31.234', name: true });
    expect(v.rows.filter((row) => row.name)).toHaveLength(1);
  });

  describe('1ms 안 차이: 화면 시각(ms 내림)끼리 견준다', () => {
    it('상대와 내리면 같으면 똑같음(±0.000), 1ms라도 앞서면 이김, CLOSE_MS까지 거의, 넘으면 짐', () => {
      const at = (lap: number, rivalMs = 92410.2) => rivalOutcomeView(r({ prevBestMs: 80000 }), lap, { name: 'A', lapMs: rivalMs });
      expect(at(92410.9)).toMatchObject({ kind: 'rivalTie', rows: [{}, {}, { k: '차이', v: '±0.000' }] });
      expect(at(92410.1, 92410.9)).toMatchObject({ kind: 'rivalTie' });
      expect(at(92409.9)).toMatchObject({ kind: 'rivalWin', rows: [{}, {}, { k: '차이', v: '−0.001', tone: 'gain' }] });
      expect(at(92411.0)).toMatchObject({ kind: 'rivalClose', rows: [{}, {}, { k: '차이', v: '+0.001', tone: 'behind' }] });
      expect(at(92410 + CLOSE_MS + 0.9)).toMatchObject({ kind: 'rivalClose', rows: [{}, {}, { k: '차이', v: '+0.200' }] });
      expect(at(92411 + CLOSE_MS)).toMatchObject({ kind: 'rivalLose', rows: [{}, {}, { k: '차이', v: '+0.201' }] });
    });

    it('내 신기록의 줄인 양도 화면 시각끼리 — 내리면 같아지는 신기록(1ms 안으로 깸)은 숫자 없이 「내 최고 기록을 줄였습니다」', () => {
      expect(rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 92790.2 }), 91990.9, RIVAL).note).toBe(CUT('0.800'));
      const hair = rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 91990.9 }), 91990.1, RIVAL);
      expect(hair.note).toBe('내 최고 기록을 줄였습니다');
      expect(hair.rows[0]).toEqual({ k: '이번', v: '1:31.990', tone: 'best' });
      expect(hair.mine).toBe('best');
    });

    it('졌지만 내 신기록(제목 없는 짐 판): 제목 「내 최고 기록 경신」(NEW BEST는 상대보다 빨랐다고 읽힌다), 안내 줄은 줄인 양만 — 1ms 안으로 깨 화면 시각이 같으면 안내 없음', () => {
      const lose = rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 95800.4 }), 95000.2, RIVAL);
      expect(lose).toMatchObject({ kind: 'rivalLose', title: LOSE_BEST, note: SHORT('0.800'), mine: 'best' });
      const hair = rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 95000.9 }), 95000.1, RIVAL);
      expect(hair).toMatchObject({ kind: 'rivalLose', title: LOSE_BEST, mine: 'best' });
      expect('note' in hair).toBe(false);
      // 「거의 따라잡았습니다」 · 「상대를 이겼습니다」 + 신기록은 그 제목 그대로 + 안내
      expect(rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 93290 }), 92490, RIVAL)).toMatchObject({ kind: 'rivalClose', title: '거의 따라잡았습니다', note: CUT('0.800') });
      expect(rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 92790 }), 91990, RIVAL)).toMatchObject({ kind: 'rivalWin', title: '상대를 이겼습니다', note: CUT('0.800') });
      // 짐 판의 첫 기록은 제목 「첫 기록」(안내 줄 없음), 저장 못 함은 안내 줄 그대로 · 제목 없음
      const first = rivalOutcomeView(r({ newBest: true, carBest: true }), 95000, RIVAL);
      expect(first).toMatchObject({ kind: 'rivalLose', title: FIRST_TITLE, mine: 'first' });
      expect('note' in first).toBe(false);
      const unsaved = rivalOutcomeView(r({}), 95000, RIVAL, false);
      expect(unsaved).toMatchObject({ kind: 'rivalLose', note: UNSAVED_NOTE });
      expect('title' in unsaved).toBe(false);
    });
  });

  describe('저장 못 함이 먼저(UNSAVED_NOTE) — 제목·차이는 상대와 견준 그대로', () => {
    it('내 최고 기록보다 빨랐는데 신기록이 아니면(저장 못 함): 「기록을 저장하지 못했습니다」, 보라·mine 없음', () => {
      expect(rivalOutcomeView(r({ prevBestMs: 92790 }), 91990, RIVAL, false)).toEqual({
        kind: 'rivalWin',
        title: '상대를 이겼습니다',
        rows: [{ k: '이번', v: '1:31.990' }, { k: '달리는거북이', v: '1:32.410', name: true }, { k: '차이', v: '−0.420', tone: 'gain' }],
        note: UNSAVED_NOTE,
      });
    });

    it('첫 기록이 될 판을 저장하지 못했으면 「이 코스 첫 기록입니다」 대신 저장하지 못했다고(다음 판도 첫 기록이다)', () => {
      const v = rivalOutcomeView(r({}), 95000, RIVAL, false);
      expect(v.note).toBe(UNSAVED_NOTE);
      expect(v.mine).toBeUndefined();
      expect(v.kind).toBe('rivalLose');
    });

    it('목표를 모르고 낸 첫 판(targetUnknown)도 저장하지 못했으면 저장하지 못했다고(mine 없음 — 순위 줄도 없다)', () => {
      const v = rivalOutcomeView(r({}), 91990, RIVAL, false, undefined, true);
      expect(v.note).toBe(UNSAVED_NOTE);
      expect('mine' in v).toBe(false);
    });

    it('직전보다 빨라짐보다도 먼저', () => {
      expect(rivalOutcomeView(r({ prevBestMs: 96000 }), 95000, RIVAL, false, 95500).note).toBe(UNSAVED_NOTE);
    });

    it('내 최고 기록보다 느렸으면 잃은 것이 없다: 저장 못 함을 말하지 않는다', () => {
      expect(rivalOutcomeView(r({ prevBestMs: 90000 }), 95000, RIVAL, false).note).toBeUndefined();
    });
  });

  describe('직전보다 빨라짐(진 판 — 거의·짐만)', () => {
    const mine = r({ prevBestMs: 90000, prevCarBestMs: 90000 });
    it('진 판에서 바로 전 판보다 빨랐으면 「직전보다 0.35초 빨라졌습니다」', () => {
      expect(rivalOutcomeView(mine, 95000, RIVAL, true, 95350).note).toBe('직전보다 0.35초 빨라졌습니다');
      expect(rivalOutcomeView(mine, 92490, RIVAL, true, 92910).note).toBe('직전보다 0.42초 빨라졌습니다');
    });

    it('이긴 판·똑같은 판에는 쓰지 않는다(제목이 이미 말한다)', () => {
      expect(rivalOutcomeView(mine, 91990, RIVAL, true, 93000).note).toBeUndefined();
      expect(rivalOutcomeView(mine, 92410.5, RIVAL, true, 93000).note).toBeUndefined();
    });

    it('내 신기록·첫 기록 소식이 먼저', () => {
      expect(rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 96000 }), 95000, RIVAL, true, 95500)).toMatchObject({ title: LOSE_BEST, note: SHORT('1.000') });
      expect(rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 93290 }), 92490, RIVAL, true, 92800).note).toBe(CUT('0.800'));
      expect(rivalOutcomeView(r({ newBest: true, carBest: true }), 92490, RIVAL, true, 92800).note).toBe(FIRST);
      const first = rivalOutcomeView(r({ newBest: true, carBest: true }), 95000, RIVAL, true, 95500);
      expect(first).toMatchObject({ title: FIRST_TITLE, mine: 'first' });
      expect('note' in first, '짐 판의 첫 기록은 제목이 말한다 — 직전보다 빨라짐도 쓰지 않는다').toBe(false);
    });
  });

  it('목표를 모르고 낸 판(targetUnknown): 견줄 내 기록이 없어도 「이 코스 첫 기록입니다」라 단정하지 않는다 — 안내 없이 mine = unknown(순위 줄이 말한다)', () => {
    const v = rivalOutcomeView(r({ newBest: true, carBest: true }), 91990, RIVAL, true, undefined, true);
    expect(v).toEqual({
      kind: 'rivalWin',
      title: '상대를 이겼습니다',
      rows: [{ k: '이번', v: '1:31.990' }, { k: '달리는거북이', v: '1:32.410', name: true }, { k: '차이', v: '−0.420', tone: 'gain' }],
      mine: 'unknown',
    });
    // 견줄 내 기록이 있으면(이 PC에 남은 기록) 그 기록과 견준다
    expect(rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 96000 }), 95000, RIVAL, true, undefined, true)).toMatchObject({ title: LOSE_BEST, note: SHORT('1.000'), mine: 'best' });
    // 진 판이면 직전보다 빨라짐은 그대로(첫 기록이라 단정하지 않으니 「첫 기록」 제목도 없다)
    const lose = rivalOutcomeView(r({ newBest: true, carBest: true }), 95000, RIVAL, true, 95500, true);
    expect(lose).toMatchObject({ note: '직전보다 0.50초 빨라졌습니다', mine: 'unknown' });
    expect('title' in lose).toBe(false);
  });

  it('순위 상태(online)는 정하지 않는다 — 올리기가 붙인다(challengeRank.ts)', () => {
    expect('online' in rivalOutcomeView(r({ newBest: true, carBest: true, prevBestMs: 96000 }), 91990, RIVAL)).toBe(false);
  });

  it('상대 판이 아닌 결과에는 mine이 없다(결과 종류가 곧 내 기록 소식)', () => {
    for (const v of [outcomeView(r({ newBest: true, carBest: true }), 92410), outcomeView(r({ newBest: true, carBest: true, prevBestMs: 92410 }), 91990), tooLongView(r({}), 612_345)]) {
      expect('mine' in v, v.kind).toBe(false);
    }
  });
});
