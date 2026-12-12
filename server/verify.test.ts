import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from '../src/core/base64';
import type { Surface } from '../src/data/challenge';
import type { Submission } from '../src/online/submission';
import { decodeInputs, encodeInputs } from '../src/sim/race/ghostCodec';
import type { InputLog } from '../src/sim/race/ghostTypes';
import fixture from '../src/sim/race/lapFixture.json';
import type { AssistLevel } from '../src/sim/vehicle/assistLevels';
import { SIM_VERSION } from '../src/sim/version';
import { verifySubmission } from './verify';

/** 키보드로 낸 진짜 한 바퀴(해안 · 911 GT3 RS · 마른 노면 · 보조 0)를 올린 것. */
const real = (over: Partial<Submission> = {}): Submission => ({
  trackId: fixture.trackId,
  surface: fixture.surface as Surface,
  carId: fixture.carId,
  assists: fixture.assists as AssistLevel,
  sim: SIM_VERSION,
  inputs: fixture.inputs,
  ...over,
});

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
    expect(verifySubmission(real())).toEqual({ ok: true, lapMs: fixture.lapMs, carClass: 'A', inputs: fixture.inputs });
  });

  it('브라우저가 보낸 랩은 믿지 않는다(위조해도 서버 값)', () => {
    expect(verifySubmission(real({ clientLapMs: 1 }))).toEqual({ ok: true, lapMs: fixture.lapMs, carClass: 'A', inputs: fixture.inputs });
  });

  it.each([SIM_VERSION - 1, SIM_VERSION + 1])('다른 물리 버전(%i) → version', (sim) => {
    expect(verifySubmission(real({ sim }))).toEqual({ ok: false, reason: 'version' });
  });

  it.each([
    ['기록 도전에 없는 트랙(시험 트랙)', { trackId: 'proving' }],
    ['모르는 트랙', { trackId: 'nowhere' }],
    ['모르는 차', { carId: 'tesla-roadster' }],
    ['없는 보조 단계', { assists: 3 as AssistLevel }],
    ['없는 노면', { surface: 'ice' as Surface }],
  ] as const)('%s → cell', (_, over) => {
    expect(verifySubmission(real(over))).toEqual({ ok: false, reason: 'cell' });
  });

  it.each([
    ['base64가 아닌 글자', '!!!'],
    ['잘린 바이트', 'AAAA'],
  ])('%s → decode', (_, inputs) => {
    expect(verifySubmission(real({ inputs }))).toEqual({ ok: false, reason: 'decode' });
  });

  it.each([
    ['1바이트', 1],
    ['432KB', 432 * 1024],
  ])('조작 기록 뒤에 군더더기(%s)가 붙음 → decode(저장되어 남에게 내려가지 않게)', (_, extra) => {
    const bytes = fromBase64(fixture.inputs);
    const padded = new Uint8Array(bytes.length + extra);
    padded.set(bytes);
    expect(verifySubmission(real({ inputs: toBase64(padded) }))).toEqual({ ok: false, reason: 'decode' });
  });

  it('저장할 조작 기록은 다시 인코딩한 표준 꼴(base64 사이의 공백·빠진 = 같은 다른 꼴을 받아도)', () => {
    const loose = fixture.inputs.replace(/=+$/, '').replace(/(.{76})/g, '$1\n');
    expect(loose).not.toBe(fixture.inputs);
    expect(verifySubmission(real({ inputs: loose }))).toEqual({ ok: true, lapMs: fixture.lapMs, carClass: 'A', inputs: fixture.inputs });
  });

  it('결승선 전에 끝나는 기록(마지막 1000틱을 잘라 냄) → unfinished', () => {
    const inputs = spoiled((log) => {
      log.ticks -= 1000;
      log.changes = log.changes.filter((c) => c.tick < log.ticks);
      log.recovers = log.recovers.filter((r) => r < log.ticks);
    });
    expect(verifySubmission(real({ inputs }))).toEqual({ ok: false, reason: 'unfinished' });
  });

  it.each([
    ['null', null],
    ['숫자', 42],
    ['글자', 'coast'],
    ['배열', [real()]],
    ['빈 객체', {}],
    ['물리 버전이 글자', { ...real(), sim: String(SIM_VERSION) }],
    ['트랙 없음', { ...real(), trackId: undefined }],
    ['트랙이 숫자', { ...real(), trackId: 7 }],
    ['차가 null', { ...real(), carId: null }],
    ['노면이 숫자', { ...real(), surface: 1 }],
    ['보조 단계가 글자', { ...real(), assists: '0' }],
  ])('모양이 틀린 요청(%s) → 예외 없이 cell', (_, body) => {
    expect(verifySubmission(body)).toEqual({ ok: false, reason: 'cell' });
  });

  it.each([
    ['없음', undefined],
    ['숫자', 123],
    ['null', null],
    ['배열', [fixture.inputs]],
  ])('조작 기록이 글자가 아님(%s) → 예외 없이 decode', (_, inputs) => {
    expect(verifySubmission({ ...real(), inputs })).toEqual({ ok: false, reason: 'decode' });
  });

  it('키보드로 낼 수 없는 값(조향 0.5) → 다시 달리기 전에 value', () => {
    const inputs = spoiled((log) => {
      log.changes[1]!.steer = 0.5;
    });
    expect(verifySubmission(real({ inputs }))).toEqual({ ok: false, reason: 'value' });
  });
});
