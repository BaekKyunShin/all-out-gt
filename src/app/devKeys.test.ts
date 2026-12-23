import { describe, expect, it } from 'vitest';
import { devKeysActive, type DevKeyState } from './devKeys';
import type { ShowPhase } from './showtime';

const driving: DevKeyState = { dev: true, mode: 'race', paused: false, phase: 'race' };

const phases: ShowPhase[] = ['intro', 'grid', 'race', 'finish', 'results'];

describe('개발 키(1~7 · [ ] · T · F4)를 받는 때', () => {
  it('개발 서버에서 달리는 중(카운트다운·경주)에만 받는다', () => {
    expect(devKeysActive(driving)).toBe(true);
    expect(devKeysActive({ ...driving, phase: 'grid' })).toBe(true);
  });

  it('배포 빌드에서는 어떤 상태에서도 받지 않는다', () => {
    for (const phase of phases) expect(devKeysActive({ ...driving, dev: false, phase }), phase).toBe(false);
  });

  it('일시정지 중에는 무시한다(멈춘 화면에서 조건이 바뀌어 다시 시작에 묻어가지 않게)', () => {
    expect(devKeysActive({ ...driving, paused: true })).toBe(false);
  });

  it('메뉴에서는 무시한다(메뉴 숫자·글자 입력과 겹치지 않게)', () => {
    expect(devKeysActive({ ...driving, mode: 'menu' })).toBe(false);
    expect(devKeysActive({ ...driving, mode: 'menu', phase: 'grid' })).toBe(false);
  });

  it('결승선을 지난 뒤(결승 연출·결과표)에는 무시한다: 바뀐 차·조건이 기록에 저장되지 않게', () => {
    expect(devKeysActive({ ...driving, phase: 'finish' })).toBe(false);
    expect(devKeysActive({ ...driving, phase: 'results' })).toBe(false);
  });

  it('출발 전 시네마틱에서는 무시한다(아무 키나 건너뛰기라 겹친다)', () => {
    expect(devKeysActive({ ...driving, phase: 'intro' })).toBe(false);
  });
});

describe('기록 도전에서는', () => {
  it('어떤 단계에서도 받지 않는다: 차·보조·시간대·날씨가 그 판의 기록 조건과 어긋나지 않게', () => {
    for (const phase of phases) expect(devKeysActive({ ...driving, kind: 'challenge', phase }), phase).toBe(false);
    expect(devKeysActive({ ...driving, kind: 'race' })).toBe(true);
  });
});

describe('친구 방에서는', () => {
  it('어떤 단계에서도 받지 않는다: 내 차 · 날씨만 바뀌면 친구들이 보는 것과 어긋난다', () => {
    for (const phase of phases) expect(devKeysActive({ ...driving, kind: 'room', phase }), phase).toBe(false);
  });
});
