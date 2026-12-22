import { describe, expect, it } from 'vitest';
import { REQUEST_TIMEOUT_MS } from '../online/api';
import { HOLD_NOTE_MS, RECORDS_WAIT_MS, RecordsWait, holdNoteFor } from './recordsWait';

/** 받는 중인지(바꿔 가며)와 가짜 시계(ms). */
function make(): { wait: RecordsWait; set(pending: boolean): void; at(ms: number): void } {
  let pending = false;
  let now = 1000;
  const wait = new RecordsWait(
    () => pending,
    () => now,
  );
  return { wait, set: (p) => (pending = p), at: (ms) => (now = 1000 + ms) };
}

describe('RecordsWait — 기록 도전 출발 전 「내 기록」 받기 기다리기', () => {
  it('판을 준비하지 않았으면(arm 전) 받는 중이어도 붙잡지 않는다', () => {
    const t = make();
    t.set(true);
    expect(t.wait.holds()).toBe(false);
  });

  it('받는 중이 아니면(사본이 이미 답을 받았다 · 사본이 없다 — 손님 메모리 · 자동 주행) 붙잡지 않는다', () => {
    const t = make();
    t.wait.arm();
    expect(t.wait.holds()).toBe(false);
    expect(t.wait.holds()).toBe(false);
  });

  it('받는 중이면 붙잡고, 답이 오면(받는 중이 아님 — 받음 · 못 받음) 풀린다 — 그 판에서는 다시 붙잡지 않는다', () => {
    const t = make();
    t.set(true);
    t.wait.arm();
    expect(t.wait.holds()).toBe(true);
    t.at(500);
    expect(t.wait.holds()).toBe(true);
    t.set(false);
    expect(t.wait.holds()).toBe(false);
    // 그사이 다시 받기가 돌아도(계정이 바뀜 등) 이 판은 그대로 출발
    t.set(true);
    expect(t.wait.holds()).toBe(false);
  });

  it(`받기가 끝나지 않아도 ${RECORDS_WAIT_MS}ms가 지나면 풀고 목표 없이 출발 — 그 판에서는 다시 붙잡지 않는다`, () => {
    const t = make();
    t.set(true);
    t.wait.arm();
    expect(t.wait.holds()).toBe(true);
    t.at(RECORDS_WAIT_MS - 1);
    expect(t.wait.holds()).toBe(true);
    t.at(RECORDS_WAIT_MS);
    expect(t.wait.holds()).toBe(false);
    t.at(RECORDS_WAIT_MS + 1);
    expect(t.wait.holds()).toBe(false);
  });

  it('받기가 판을 준비한 뒤 늦게 시작되면(주소로 바로 연 판 — 받기는 첫 프레임 뒤) 그때부터 붙잡고 시간도 그때부터 잰다', () => {
    const t = make();
    t.wait.arm();
    expect(t.wait.holds()).toBe(false);
    t.at(300);
    t.set(true);
    expect(t.wait.holds()).toBe(true);
    t.at(300 + RECORDS_WAIT_MS - 1);
    expect(t.wait.holds()).toBe(true);
    t.at(300 + RECORDS_WAIT_MS);
    expect(t.wait.holds()).toBe(false);
  });

  it('다시 준비하면(다시 시작) 새 판은 또 기다릴 수 있다 · cancel이면 그 판은 기다리지 않는다', () => {
    const t = make();
    t.set(true);
    t.wait.arm();
    t.wait.holds();
    t.at(RECORDS_WAIT_MS);
    expect(t.wait.holds()).toBe(false);
    t.wait.arm();
    expect(t.wait.holds()).toBe(true);
    t.wait.cancel();
    expect(t.wait.holds()).toBe(false);
  });

  it(`기다리는 시간은 요청 제한(15초)보다 짧고, 느린 망에서도 「내 기록」(랩만)과 코스 최고 하나(상한 약 121K자, 1Mbps에서 1초 안)를 받을 만큼`, () => {
    expect(RECORDS_WAIT_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
    expect(RECORDS_WAIT_MS).toBeGreaterThan(7_000);
  });
});

describe(`holdNoteFor — 신호등을 ${HOLD_NOTE_MS}ms 넘게 붙잡을 때만 그 자리에 한 줄`, () => {
  it('붙잡지 않았으면 없다 · 붙잡은 지 1초 전엔 없고 넘으면 지금 기다리는 것을 보인다(빠른 답에는 아무것도 안 보인다)', () => {
    expect(holdNoteFor(undefined, 'mine', undefined, 5000)).toBeUndefined();
    expect(holdNoteFor(undefined, 'mine', 1000, 1000)).toBeUndefined();
    expect(holdNoteFor(undefined, 'mine', 1000, 1000 + HOLD_NOTE_MS - 1)).toBeUndefined();
    expect(holdNoteFor(undefined, 'mine', 1000, 1000 + HOLD_NOTE_MS)).toBe('mine');
    expect(holdNoteFor(undefined, 'rival', 1000, 1000 + HOLD_NOTE_MS)).toBe('rival');
  });

  it('한 번 뜬 글자는 기다리는 것이 바뀌어도 풀릴 때까지 그대로다(상대를 포기하고 내 기록을 마저 되살리는 사이 바뀌지 않게) — 다음 붙잡기는 새로', () => {
    expect(holdNoteFor('rival', 'mine', 1000, 9000)).toBe('rival');
    expect(holdNoteFor('rival', 'mine', undefined, 9100)).toBeUndefined();
    expect(holdNoteFor('rival', 'mine', 9200, 9200)).toBeUndefined();
  });
});
