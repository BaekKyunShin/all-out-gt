import { describe, expect, it } from 'vitest';
import { firstCar, withLastCar } from './links';

const O = 'https://all-out-gt.vercel.app';

describe('withLastCar', () => {
  it('옵션이 붙은 게임 링크에 지난번 차를 붙인다', () => {
    expect(withLastCar(`${O}/play/?track=coast`, 'bmw-m4')).toBe(`${O}/play/?track=coast&car=bmw-m4`);
  });
  it('차가 이미 있거나, 메뉴로 가는 /play/거나, 지난 차가 없으면 그대로', () => {
    expect(withLastCar(`${O}/play/?car=audi-r8`, 'bmw-m4')).toBe(`${O}/play/?car=audi-r8`);
    expect(withLastCar(`${O}/play/`, 'bmw-m4')).toBe(`${O}/play/`);
    expect(withLastCar(`${O}/play/?track=city`, undefined)).toBe(`${O}/play/?track=city`);
  });
  it('전체 화면 표시(fullscreen=1)만 붙은 링크는 메뉴로 가는 링크다 — 차를 붙이면 메뉴를 건너뛰니 그대로', () => {
    expect(withLastCar(`${O}/play/?fullscreen=1`, 'bmw-m4')).toBe(`${O}/play/?fullscreen=1`);
    expect(withLastCar(`${O}/play/?fullscreen=1&track=coast`, 'bmw-m4')).toBe(`${O}/play/?fullscreen=1&track=coast&car=bmw-m4`);
  });
  it('처음 화면(screen=account, 로그인 단추)만 붙은 링크도 메뉴로 가는 링크다 — 차를 붙이면 메뉴를 건너뛰어 바로 달리니 그대로', () => {
    expect(withLastCar(`${O}/play/?screen=account`, 'bmw-m4')).toBe(`${O}/play/?screen=account`);
    expect(withLastCar(`${O}/play/?fullscreen=1&screen=account`, 'bmw-m4')).toBe(`${O}/play/?fullscreen=1&screen=account`);
    expect(firstCar(`${O}/play/?screen=account`, 'bmw-m4')).toBe('bmw-m4');
    expect(firstCar(`${O}/play/?screen=account`, undefined)).toBeUndefined();
  });
});

describe('firstCar', () => {
  it('주소의 차 → 지난번 차 → 바로 시작 기본 차 → (메뉴) 지난번 차', () => {
    expect(firstCar(`${O}/play/?car=audi-r8`, 'bmw-m4')).toBe('audi-r8');
    expect(firstCar(`${O}/play/?track=city`, 'bmw-m4')).toBe('bmw-m4');
    expect(firstCar(`${O}/play/?track=city`, undefined)).toBe('porsche-911-gt3-rs');
    expect(firstCar(`${O}/play/`, 'bmw-m4')).toBe('bmw-m4');
    expect(firstCar(`${O}/play/`, undefined)).toBeUndefined();
    expect(firstCar(`${O}/play/?fullscreen=1`, 'bmw-m4')).toBe('bmw-m4');
    expect(firstCar(`${O}/play/?fullscreen=1`, undefined)).toBeUndefined();
  });
});
