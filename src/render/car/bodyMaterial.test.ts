import { Texture } from 'three';
import { expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
import { buildCar } from './buildCar';

it('직접 만든 차체를 버리면 글자 그림도 함께 버린다: 판마다 차를 새로 세워도 그래픽 카드에 쌓이지 않는다', () => {
  const gone = vi.spyOn(Texture.prototype, 'dispose'), car = buildCar(CARS[0]!);
  car.dispose();
  expect(gone).toHaveBeenCalledTimes(1);
});
