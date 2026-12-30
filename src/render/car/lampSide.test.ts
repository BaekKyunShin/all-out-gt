import { describe, expect, it } from 'vitest';
import { createLampSide, LAMP_OFF } from './lampSide';

/** z = 깊이인 xy 사각형(삼각형 둘) — 차 루트 좌표(m, +z 앞). */
function quad(x0: number, y0: number, x1: number, y1: number, z: number): number[] {
  return [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z];
}

/** RX-7 뒤 램프 한쪽을 줄인 모습: 투명 덮개가 램프 셋을 다 덮고, 빨간 렌즈는 안쪽 둘 위에만(바깥은 주황 방향지시등). */
const COVER = quad(0.3, 0.6, 0.8, 0.8, -2.05);
const RED = [...quad(0.3, 0.62, 0.45, 0.78, -2.0), ...quad(0.47, 0.62, 0.62, 0.78, -2.0)];

describe('createLampSide(램프 속 정점의 빛 표시: 앞 +1 흰빛 · 뒤 −1 붉은빛 · 미등이 아닌 뒤 LAMP_OFF)', () => {
  it('미등이 아닌 표시는 ±1 사이 밖이다: 앞(+1)·뒤(−1)를 잇는 면의 보간값이 꺼진 값에 닿지 않는다', () => {
    expect(Math.abs(LAMP_OFF)).toBeGreaterThan(1.5);
  });

  it('앞쪽 정점은 렌즈와 상관없이 +1(전조등·주간등)', () => {
    const side = createLampSide(0, { tail: RED, cover: COVER });
    expect(side(0.4, 0.7, 1.9)).toBe(1);
    expect(side(0.7, 0.7, 0.01)).toBe(1);
  });

  it('뒤 투명 덮개가 없고 미등의 높이도 정하지 않은 차는 뒤가 모두 −1', () => {
    const side = createLampSide(0, { tail: RED, cover: [] });
    expect(side(0.4, 0.7, -1.95)).toBe(-1);
    expect(side(0.7, 0.7, -1.95)).toBe(-1);
    expect(createLampSide(0, { tail: [], cover: [] })(0, 0, -2)).toBe(-1);
  });

  it('미등이 있는 높이를 정한 차는 그 밖의 뒤(반사판·번호판등·후진등·보조 제동등)가 미등이 아니다. 앞은 상관없다', () => {
    const side = createLampSide(0, { tail: [], cover: [] }, [0.64, 0.9]);
    expect(side(0.6, 0.8, -1.7)).toBe(-1);
    expect(side(0.45, 0.52, -1.85)).toBe(LAMP_OFF);
    expect(side(0, 0.95, -1)).toBe(LAMP_OFF);
    expect(side(0.7, 0.5, 1.9)).toBe(1);
  });

  it('덮개 뒤에 빨간 렌즈도 있으면 미등(−1)', () => {
    const side = createLampSide(0, { tail: RED, cover: COVER });
    expect(side(0.4, 0.7, -1.95)).toBe(-1);
    expect(side(0.55, 0.66, -1.95)).toBe(-1);
  });

  it('투명 덮개만 있는 곳(방향지시등·후진등·덮개 아래 판)은 미등이 아니다', () => {
    const side = createLampSide(0, { tail: RED, cover: COVER });
    expect(side(0.7, 0.7, -1.95)).toBe(LAMP_OFF);
    // 빨간 렌즈 사이 틈
    expect(side(0.46, 0.7, -1.95)).toBe(LAMP_OFF);
  });

  it('덮개 밖(옆)이면 덮개가 없는 것과 같다(−1)', () => {
    const side = createLampSide(0, { tail: RED, cover: COVER });
    expect(side(0.9, 0.7, -1.95)).toBe(-1);
    expect(side(0.5, 0.9, -1.95)).toBe(-1);
  });

  it('뒤쪽(−z)에 있는 렌즈만 본다: 정점보다 차 안쪽(+z)에 있는 덮개는 덮지 않는다', () => {
    const inside = quad(0.3, 0.6, 0.8, 0.8, -1.5);
    expect(createLampSide(0, { tail: [], cover: inside })(0.7, 0.7, -1.95)).toBe(-1);
  });

  it('렌즈 면과 거의 같은 깊이(5mm 안)의 정점도 그 렌즈 뒤로 본다(렌즈 가장자리가 램프 속에 붙어 있다)', () => {
    const red = quad(0.3, 0.6, 0.8, 0.8, -1.948);
    expect(createLampSide(0, { tail: red, cover: COVER })(0.5, 0.7, -1.95)).toBe(-1);
    const deep = quad(0.3, 0.6, 0.8, 0.8, -1.94);
    expect(createLampSide(0, { tail: deep, cover: COVER })(0.5, 0.7, -1.95)).toBe(LAMP_OFF);
  });

  it('기울어진 렌즈: 정점 바로 뒤(같은 xy) 렌즈 면의 깊이로 판단한다', () => {
    // x가 커질수록 앞(+z)으로 꺾이는 덮개(차 모서리를 감싼다): x=0.3에서 −2.1, x=0.8에서 −1.6.
    const slanted = [0.3, 0.6, -2.1, 0.8, 0.6, -1.6, 0.8, 0.8, -1.6, 0.3, 0.6, -2.1, 0.8, 0.8, -1.6, 0.3, 0.8, -2.1];
    // 빨간 렌즈는 멀리 하나(빨간 렌즈가 없는 차는 예전 규칙이라).
    const side = createLampSide(0, { tail: quad(5, 5, 6, 6, -2), cover: slanted });
    // x=0.4: 덮개 깊이 −2.0 → −1.95인 정점의 뒤에 있다.
    expect(side(0.4, 0.7, -1.95)).toBe(LAMP_OFF);
    // x=0.75: 덮개 깊이 −1.65 → 정점(−1.95)보다 안쪽이라 덮지 않는다.
    expect(side(0.75, 0.7, -1.95)).toBe(-1);
  });

  it('빨간 렌즈가 하나도 없는 차는 덮개가 있어도 예전 규칙(−1): 붉은색이 텍스처에만 있는 미등이 꺼지지 않게', () => {
    expect(createLampSide(0, { tail: [], cover: COVER })(0.7, 0.7, -1.95)).toBe(-1);
  });

  it('삼각형이 많아도(격자로 찾기) 같은 결과', () => {
    const cover: number[] = [];
    for (let i = 0; i < 50; i++) for (let j = 0; j < 20; j++) cover.push(...quad(0.3 + i * 0.01, 0.6 + j * 0.01, 0.31 + i * 0.01, 0.61 + j * 0.01, -2.05));
    const side = createLampSide(0, { tail: RED, cover });
    expect(side(0.7, 0.7, -1.95)).toBe(LAMP_OFF);
    expect(side(0.4, 0.7, -1.95)).toBe(-1);
    expect(side(0.85, 0.7, -1.95)).toBe(-1);
    expect(side(0.555, 0.605, -1.95)).toBe(LAMP_OFF);
  });
});
