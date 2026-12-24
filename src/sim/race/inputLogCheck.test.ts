import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from '../../core/base64';
import { KeyboardInput } from '../../input/keyboard';
import { MAX_RECORD_TICKS } from '../step';
import { emptyInput } from '../vehicle/types';
import { decodeInputs, encodeInputs } from './ghostCodec';
import { GhostRecorder } from './ghostRecorder';
import type { InputLog } from './ghostTypes';
import { checkInputLog, MAX_CHANGES, MAX_RECOVERS } from './inputLogCheck';
import fixture from './lapFixture.json';
import { soloStart, startSoloRun } from './soloStart';

const ok = (): InputLog => ({
  ticks: 100,
  recovers: [],
  changes: [{ tick: 0, throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false, steerMode: 'keyboard' }],
});

/** 키보드에서 키를 누르고 떼는 흉내(게임과 같은 KeyboardInput.readDriver로 조작을 읽는다). */
function fakeKeys(): { kb: KeyboardInput; set: (codes: readonly string[]) => void } {
  const target = new EventTarget();
  const kb = new KeyboardInput(target);
  let down: readonly string[] = [];
  const send = (type: string, code: string): void => {
    target.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
  };
  return {
    kb,
    set(codes) {
      for (const c of down) if (!codes.includes(c)) send('keyup', c);
      for (const c of codes) if (!down.includes(c)) send('keydown', c);
      down = codes;
    },
  };
}

describe('조작 기록 검사(설계 3-3, R-1 · R-6)', () => {
  it(`변화는 ${MAX_CHANGES.toLocaleString()}개까지(넘으면 order), 복귀는 ${MAX_RECOVERS.toLocaleString()}번까지(넘으면 recover) — 요청 크기 상한 안에 들게`, () => {
    const many = (n: number): InputLog => ({
      ticks: MAX_RECORD_TICKS,
      recovers: [],
      changes: Array.from({ length: n }, (_, tick) => ({ ...ok().changes[0]!, tick, steer: tick % 2 })),
    });
    // 키보드 운전자 432판 실측 최대 660개의 약 4.5배(10분 내내 초당 5번)
    expect(MAX_CHANGES).toBe(3_000);
    expect(checkInputLog(many(MAX_CHANGES))).toBeUndefined();
    expect(checkInputLog(many(MAX_CHANGES + 1))).toBe('order');
    const recovers = (n: number): InputLog => ({ ...ok(), ticks: MAX_RECORD_TICKS, recovers: Array.from({ length: n }, (_, i) => i) });
    expect(checkInputLog(recovers(MAX_RECOVERS))).toBeUndefined();
    expect(checkInputLog(recovers(MAX_RECOVERS + 1))).toBe('recover');
  });

  it('받는 가장 큰 기록(변화·복귀 상한, 10분)도 base64로 125,000자 안 — 서버에 저장되고 반투명한 차 조작 기록으로 내려가는 한 줄의 상한', () => {
    const log: InputLog = {
      ticks: MAX_RECORD_TICKS,
      changes: Array.from({ length: MAX_CHANGES }, (_, tick) => ({ ...ok().changes[0]!, tick, steer: tick % 2 })),
      recovers: Array.from({ length: MAX_RECOVERS }, (_, i) => MAX_CHANGES + i),
    };
    expect(checkInputLog(log)).toBeUndefined();
    expect(toBase64(encodeInputs(log)).length).toBeLessThanOrEqual(125_000);
  });

  it('고정본(키보드로 낸 진짜 한 바퀴)은 통과', () => {
    expect(checkInputLog(decodeInputs(fromBase64(fixture.inputs)))).toBeUndefined();
  });

  it('게임과 같은 길(키보드 → 기록기)로 남긴 기록은 통과: 모든 키 조합 · 트랙 복귀 · 첫 틱부터 아무 키도 안 누른 판', () => {
    const start = soloStart({ trackId: 'coast', carId: 'porsche-911-gt3-rs', surface: 'dry', assists: 0 });
    const keys = fakeKeys();
    const input = emptyInput();
    // 틱 범위마다 누르고 있는 키(방향키 넷 · Space 핸드브레이크 · Shift 부스트, 좌우를 같이 누르면 조향 0)
    const plan: [number, readonly string[]][] = [
      [0, []],
      [30, ['ArrowUp']],
      [90, ['ArrowUp', 'ArrowRight', 'ShiftLeft']],
      [150, ['ArrowLeft', 'ArrowRight', 'Space']],
      [210, ['ArrowDown', 'ArrowLeft']],
      [270, ['ArrowUp', 'ArrowDown', 'ShiftRight']],
    ];
    const run = startSoloRun(start);
    const rec = new GhostRecorder();
    rec.begin(run);
    for (let t = 0; t < 330; t++) {
      const step = plan.findLast(([from]) => from <= t)!;
      keys.set(step[1]);
      keys.kb.readDriver(input);
      if (t === 200) run.requestRecover();
      rec.onTick(run, input, run.tick(input));
    }
    keys.kb.dispose();
    const log = decodeInputs(encodeInputs(rec.log()));
    expect(log.changes[0]!.tick).toBe(0);
    expect(log.recovers).toEqual([200]);
    expect(new Set(log.changes.map((c) => c.steer))).toEqual(new Set([0, 1, -1]));
    expect(checkInputLog(log)).toBeUndefined();
  });

  it.each([
    ['ticks', (l: InputLog) => { l.ticks = 0; }],
    ['ticks', (l: InputLog) => { l.ticks = MAX_RECORD_TICKS + 1; }],
    ['ticks', (l: InputLog) => { l.ticks = 1.5; }],
    ['ticks', (l: InputLog) => { l.ticks = NaN; }],
    ['empty', (l: InputLog) => { l.changes = []; }],
    ['empty', (l: InputLog) => { l.changes[0]!.tick = 3; }],
    ['order', (l: InputLog) => { l.changes.push({ ...l.changes[0]!, tick: 0 }); }],
    ['order', (l: InputLog) => { l.changes.push({ ...l.changes[0]!, tick: 50, steer: 1 }, { ...l.changes[0]!, tick: 40 }); }],
    ['order', (l: InputLog) => { l.changes.push({ ...l.changes[0]!, tick: 100 }); }],
    ['order', (l: InputLog) => { l.changes.push({ ...l.changes[0]!, tick: 2.5 }); }],
    ['mode', (l: InputLog) => { l.changes[0]!.steerMode = 'analog'; }],
    ['mode', (l: InputLog) => { l.changes.push({ ...l.changes[0]!, tick: 9, steerMode: 'direct' }); }],
    ['value', (l: InputLog) => { l.changes[0]!.throttle = 0.5; }],
    ['value', (l: InputLog) => { l.changes[0]!.steer = 0.3; }],
    ['value', (l: InputLog) => { l.changes[0]!.steer = 2; }],
    ['value', (l: InputLog) => { l.changes[0]!.brake = NaN; }],
    ['value', (l: InputLog) => { l.changes[0]!.throttle = -1; }],
    ['repeat', (l: InputLog) => { l.changes.push({ ...l.changes[0]!, tick: 50 }); }],
    ['repeat', (l: InputLog) => { l.changes.push({ ...l.changes[0]!, tick: 10, nitro: true }, { ...l.changes[0]!, tick: 20, nitro: true }); }],
    ['recover', (l: InputLog) => { l.recovers = [5, 5]; }],
    ['recover', (l: InputLog) => { l.recovers = [7, 3]; }],
    ['recover', (l: InputLog) => { l.recovers = [100]; }],
    ['recover', (l: InputLog) => { l.recovers = [1.5]; }],
    ['recover', (l: InputLog) => { l.recovers = [-1]; }],
  ] as const)('%s', (want, spoil) => {
    const l = ok();
    spoil(l);
    expect(checkInputLog(l)).toBe(want);
  });

  it('바로 앞과 다른 변화는 하나만 달라도 받는다(가속·제동·조향·핸드브레이크·부스트 어느 것이든)', () => {
    const base = ok().changes[0]!;
    const one = [{ throttle: 0 }, { brake: 1 }, { steer: -1 }, { handbrake: true }, { nitro: true }];
    for (const diff of one) {
      const l = ok();
      l.changes.push({ ...base, ...diff, tick: 10 }, { ...base, tick: 20 });
      expect(checkInputLog(l), JSON.stringify(diff)).toBeUndefined();
    }
  });

  it('한도 끝(MAX_RECORD_TICKS틱)까지 돈 기록은 받는다', () => {
    const l = ok();
    l.ticks = MAX_RECORD_TICKS;
    l.recovers = [MAX_RECORD_TICKS - 1];
    expect(checkInputLog(l)).toBeUndefined();
  });
});
