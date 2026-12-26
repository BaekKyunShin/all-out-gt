import { BackSide, DoubleSide, FrontSide, Mesh, type Material, type Side } from 'three';

/**
 * 투명한 양면 재질(차의 유리 · 배지 · 안쪽)을 뒷면 메시와 앞면 메시로 나눈다. 그림은 화소까지 같다.
 *
 * three는 이런 재질을 뒷면 한 번, 앞면 한 번 그리면서 그때마다 side를 바꾸고 새것으로 표시한다(needsUpdate) → 프로그램을 다시 고르느라 재질의 값을 모두 모아 글로 잇는다.
 * 가까운 상대 차 셋이면 프레임마다 120번쯤이었다: JS 시간의 3분의 1이고, 초당 18MB를 만들고 버린다(2026-12-27).
 */
export interface Faces {
  readonly back: Material;
  readonly front: Material;
}

/** three가 두 번에 나눠 그리는 재질인가. */
export const drawnTwice = (m: Material): boolean => m.transparent && m.side === DoubleSide && !m.forceSinglePass;

/** 뒷면용 · 앞면용 짝. 값과 셰이더 조각은 원래 재질과 같고, 유니폼은 같은 것을 가리킨다. 그 뒤에 바꾸는 값(불빛 · 반사맵)은 둘에 따로 넣어야 한다. */
export function facesOf(m: Material): Faces {
  return { back: oneSide(m, BackSide), front: oneSide(m, FrontSide) };
}

function oneSide(m: Material, side: Side): Material {
  const one = m.clone();
  one.defines = { ...m.defines };
  one.onBeforeCompile = m.onBeforeCompile;
  one.customProgramCacheKey = m.customProgramCacheKey;
  one.side = side;
  return one;
}

/** mesh는 뒷면을, 그 아래에 단 메시가 앞면을 그린다. 같은 자리면 three는 먼저 만든 것부터 그린다 → 뒷면이 먼저. 위 메시를 숨기면 함께 숨는다. */
export function splitMesh(mesh: Mesh, faces: Faces): Mesh {
  mesh.material = faces.back;
  const front = new Mesh(mesh.geometry, faces.front);
  front.receiveShadow = mesh.receiveShadow;
  front.renderOrder = mesh.renderOrder;
  front.layers.mask = mesh.layers.mask;
  mesh.add(front);
  return front;
}
