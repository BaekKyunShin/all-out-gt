import { expect, it } from 'vitest';
import { PassTally } from './OvertakePop';

it('판이 떠 있는 동안 또 앞지르면 모은다', () => {
  const tally = new PassTally();
  expect(tally.add(0)).toBe(1);
  expect(tally.add(900)).toBe(2);
  expect(tally.add(900)).toBe(3); // 한 번에 둘을 지났다
});

it('모일 때마다 판이 다시 머무는 만큼 더 모은다', () => {
  const tally = new PassTally();
  tally.add(0);
  tally.add(1600);
  expect(tally.add(1600 + 1400)).toBe(3);
});

it('판이 사라진 뒤에는 다시 1부터', () => {
  const tally = new PassTally();
  tally.add(0);
  expect(tally.add(1700)).toBe(1);
  tally.add(2000);
  expect(tally.add(2000 + 1500)).toBe(1); // 모인 판은 들어오는 시간 없이 머문다
});

it('추월당하면 거기서 끊는다', () => {
  const tally = new PassTally();
  tally.add(0);
  tally.add(100);
  tally.cut();
  expect(tally.add(200)).toBe(1);
});
