import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from '../src/core/base64';
import type { Surface } from '../src/data/challenge';
import { decodeInputs, encodeInputs } from '../src/sim/race/ghostCodec';
import type { InputChange, InputLog } from '../src/sim/race/ghostTypes';
import fixture from '../src/sim/race/lapFixture.json';
import type { AssistLevel } from '../src/sim/vehicle/assistLevels';
import { SIM_VERSION } from '../src/sim/version';
import { fixtureSubmission } from './testKit';
import { verifySubmission } from './verify';

/** 고정본 조작 기록을 고쳐 다시 base64로. */
function spoiled(edit: (log: InputLog) => void): string {
  const log = decodeInputs(fromBase64(fixture.inputs));
  edit(log);
  return toBase64(encodeInputs(log));
}

describe('기록 검증(설계 3-3)', () => {
  it('고정본은 지금 물리로 만든 것이다(아니면 lapFixture.slow.test.ts의 다시 만들기 명령으로 새로 만든다)', () => {
    expect(fixture.sim).toBe(SIM_VERSION);
  });

  it('진짜 한 바퀴 → 서버가 다시 달린 랩과 차 등급(911 GT3 RS = A)', () => {
    expect(verifySubmission(fixtureSubmission())).toEqual({ ok: true, lapMs: fixture.lapMs, carClass: 'A', inputs: fixture.inputs });
  });

  it('브라우저가 보낸 랩은 믿지 않는다(위조해도 서버 값)', () => {
    expect(verifySubmission(fixtureSubmission({ clientLapMs: 1 }))).toEqual({ ok: true, lapMs: fixture.lapMs, carClass: 'A', inputs: fixture.inputs });
  });

  it.each([SIM_VERSION - 1, SIM_VERSION + 1])('다른 물리 버전(%i) → version', (sim) => {
    expect(verifySubmission(fixtureSubmission({ sim }))).toEqual({ ok: false, reason: 'version' });
  });

  it.each([
    ['기록 도전에 없는 트랙(시험 트랙)', { trackId: 'proving' }],
    ['모르는 트랙', { trackId: 'nowhere' }],
    ['모르는 차', { carId: 'tesla-roadster' }],
    ['없는 보조 단계', { assists: 3 as AssistLevel }],
    ['없는 노면', { surface: 'ice' as Surface }],
  ] as const)('%s → cell', (_, over) => {
    expect(verifySubmission(fixtureSubmission(over))).toEqual({ ok: false, reason: 'cell' });
  });

  it.each([
    ['base64가 아닌 글자', '!!!'],
    ['잘린 바이트', 'AAAA'],
  ])('%s → decode', (_, inputs) => {
    expect(verifySubmission(fixtureSubmission({ inputs }))).toEqual({ ok: false, reason: 'decode' });
  });

  it.each([
    ['1바이트', 1],
    ['432KB', 432 * 1024],
  ])('조작 기록 뒤에 군더더기(%s)가 붙음 → decode(저장되어 남에게 내려가지 않게)', (_, extra) => {
    const bytes = fromBase64(fixture.inputs);
    const padded = new Uint8Array(bytes.length + extra);
    padded.set(bytes);
    expect(verifySubmission(fixtureSubmission({ inputs: toBase64(padded) }))).toEqual({ ok: false, reason: 'decode' });
  });

  it('저장할 조작 기록은 다시 인코딩한 표준 꼴(base64 사이의 공백·빠진 = 같은 다른 꼴을 받아도)', () => {
    const loose = fixture.inputs.replace(/=+$/, '').replace(/(.{76})/g, '$1\n');
    expect(loose).not.toBe(fixture.inputs);
    expect(verifySubmission(fixtureSubmission({ inputs: loose }))).toEqual({ ok: true, lapMs: fixture.lapMs, carClass: 'A', inputs: fixture.inputs });
  });

  it('결승선 전에 끝나는 기록(마지막 1000틱을 잘라 냄) → unfinished', () => {
    const inputs = spoiled((log) => {
      log.ticks -= 1000;
      log.changes = log.changes.filter((c) => c.tick < log.ticks);
      log.recovers = log.recovers.filter((r) => r < log.ticks);
    });
    expect(verifySubmission(fixtureSubmission({ inputs }))).toEqual({ ok: false, reason: 'unfinished' });
  });

  it.each([
    ['틱 수만 늘림', (log: InputLog) => void (log.ticks += 1)],
    [
      '결승 뒤에 조작 변화·복귀를 덧붙임(다시 달리기는 결승에서 멈춰 한 번도 쓰이지 않는다)',
      (log: InputLog) => {
        const finish = log.ticks, last = log.changes.at(-1)!, other = last.steer === 1 ? 0 : 1;
        log.ticks += 3000;
        for (let k = 0; k < 1000; k++) log.changes.push({ ...last, tick: finish + 2 * k, steer: k % 2 ? last.steer : other });
        log.recovers.push(finish + 2500);
      },
    ],
  ])('결승선을 지난 틱보다 기록이 김(%s) → overrun(받은 그대로 저장되어 「내 기록」 답을 부풀리지 않게)', (_, edit) => {
    expect(verifySubmission(fixtureSubmission({ inputs: spoiled(edit) }))).toEqual({ ok: false, reason: 'overrun' });
  });

  it.each([
    ['null', null],
    ['숫자', 42],
    ['글자', 'coast'],
    ['배열', [fixtureSubmission()]],
    ['빈 객체', {}],
    ['물리 버전이 글자', { ...fixtureSubmission(), sim: String(SIM_VERSION) }],
    ['트랙 없음', { ...fixtureSubmission(), trackId: undefined }],
    ['트랙이 숫자', { ...fixtureSubmission(), trackId: 7 }],
    ['차가 null', { ...fixtureSubmission(), carId: null }],
    ['노면이 숫자', { ...fixtureSubmission(), surface: 1 }],
    ['보조 단계가 글자', { ...fixtureSubmission(), assists: '0' }],
  ])('모양이 틀린 요청(%s) → 예외 없이 cell', (_, body) => {
    expect(verifySubmission(body)).toEqual({ ok: false, reason: 'cell' });
  });

  it.each([
    ['없음', undefined],
    ['숫자', 123],
    ['null', null],
    ['배열', [fixture.inputs]],
  ])('조작 기록이 글자가 아님(%s) → 예외 없이 decode', (_, inputs) => {
    expect(verifySubmission({ ...fixtureSubmission(), inputs })).toEqual({ ok: false, reason: 'decode' });
  });

  it('바로 앞과 값이 같은 변화(결승 전에 끼워 넣어도 주행은 그대로) → 다시 달리기 전에 repeat', () => {
    const inputs = spoiled((log) => {
      const [a, b] = log.changes as [InputChange, InputChange];
      expect(b.tick - a.tick).toBeGreaterThan(1);
      log.changes.splice(1, 0, { ...a, tick: a.tick + 1 });
    });
    expect(verifySubmission(fixtureSubmission({ inputs }))).toEqual({ ok: false, reason: 'repeat' });
  });

  it('키보드로 낼 수 없는 값(조향 0.5) → 다시 달리기 전에 value', () => {
    const inputs = spoiled((log) => {
      log.changes[1]!.steer = 0.5;
    });
    expect(verifySubmission(fixtureSubmission({ inputs }))).toEqual({ ok: false, reason: 'value' });
  });
});
