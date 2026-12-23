import { expect, it } from 'vitest';
import { copyNumbers, copyState } from './copyState';

class Inner { a = 0; list = [0, 0]; view = new Float64Array(2) }
class Outer { n = 0; name = 'x'; maybe?: number = undefined; last: number[] | undefined = undefined; readonly inner = new Inner(); readonly wheels = [new Inner(), new Inner()] }

it('안쪽 물체와 배열까지 값을 옮기고, 물체는 저마다의 것으로 둔다', () => {
  const from = new Outer(), to = new Outer(), { inner, wheels } = to;
  Object.assign(from, { n: 3, name: 'y', maybe: 2, last: [1, 2, 3] });
  Object.assign(from.inner, { a: 5, list: [7, 8] });
  from.inner.view[1] = 9;
  from.wheels[1]!.a = 4;
  copyState(from, to);
  expect(to).toEqual(from);
  expect([to.inner, to.wheels, to.last === from.last]).toEqual([inner, wheels, false]);
  from.inner.list[0] = 100;
  expect(to.inner.list[0]).toBe(7);
});

it('-0도 비트 그대로, 없어진 값도 없는 것으로 옮긴다', () => {
  const from = new Outer(), to = new Outer();
  from.n = from.inner.a = -0;
  Object.assign(to, { maybe: 2, last: [1] });
  copyState(from, to);
  expect([Object.is(to.n, -0), Object.is(to.inner.a, -0), to.maybe, to.last]).toEqual([true, true, undefined, undefined]);
});

it('copyNumbers는 물체가 든 칸을 건드리지 않는다', () => {
  const from = new Outer(), to = new Outer();
  from.n = 3;
  from.inner.a = 5;
  copyNumbers(from, to);
  expect([to.n, to.inner.a]).toEqual([3, 0]);
});
