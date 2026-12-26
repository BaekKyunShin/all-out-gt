import { describe, expect, it } from 'vitest';
import { AskTwice } from './askTwice';

describe('AskTwice — 두 번 눌러야 하는 Esc(레이스 포기 · 타이틀의 게임 종료)', () => {
  it('한 번 누르면 묻기만 하고, 3초 안에 한 번 더 누르면 포기한다', () => {
    const ask = new AskTwice();
    expect(ask.left(1000)).toBeUndefined();
    expect(ask.press(1000)).toBe(false);
    expect([1000, 2500, 3999].map((now) => ask.left(now))).toEqual([1, 0.5, expect.closeTo(0, 3)]);
    expect(ask.press(3999)).toBe(true);
    expect(ask.left(3999)).toBeUndefined();
  });

  it('3초가 지나면 없던 일이라 다시 묻는다', () => {
    const ask = new AskTwice();
    ask.press(1000);
    expect(ask.left(4000)).toBeUndefined();
    expect(ask.press(4000)).toBe(false);
    expect(ask.left(4000)).toBe(1);
  });

  it('연타는 두 번째로 세지 않고, 물은 시간도 늘리지 않는다: 마지막 누름부터 0.5초가 지나야 듣는다', () => {
    const ask = new AskTwice();
    ask.press(1000);
    expect(ask.press(1499)).toBe(false);
    expect(ask.left(1750)).toBe(0.75);
    expect(ask.press(1998)).toBe(false);
    expect(ask.press(2498)).toBe(true);
  });

  it('0.3초마다 끝없이 눌러도 포기가 아니다. 3초마다 새로 물을 뿐이고, 손을 떼었다 누르면 포기다', () => {
    const ask = new AskTwice();
    for (let now = 1000; now <= 11_000; now += 300) expect(ask.press(now), `${now}`).toBe(false);
    expect(ask.left(11_000)).toBeDefined();
    expect(ask.press(11_400)).toBe(true);
  });

  it('거두면 처음부터 묻는다', () => {
    const ask = new AskTwice();
    ask.press(1000);
    ask.cancel();
    expect(ask.left(2000)).toBeUndefined();
    expect(ask.press(2000)).toBe(false);
  });
});
