import { describe, expect, it } from 'vitest';
import type { SubmitResult } from '../save/ghostStore';
import { formatLapTime } from '../ui/hud/format';
import { CLOSE_MS, TOO_LONG_NOTE, outcomeView, tooLongView } from './challengeOutcome';

const r = (o: Partial<SubmitResult>): SubmitResult => ({ newBest: false, carBest: false, prevBestMs: undefined, prevCarBestMs: undefined, ...o });
const NEXT = '다음 판부터 반투명한 차가 이번 주행 그대로 달립니다';
const UNSAVED = '기록을 저장하지 못했습니다';

describe('outcomeView', () => {
  it('첫 기록: 다음 판부터 반투명한 차가 나온다는 안내', () => {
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
