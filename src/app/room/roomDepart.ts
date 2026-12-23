import { Group, Mesh, type EventDispatcher } from 'three';
import { smoothstep } from '../../core/math';

/**
 * 대기실에서 판으로 도는 동안의 시간표(초). 대기실에 서 있던 친구의 불투명한 차와 달릴 때의 반투명한 차가 같은 때에 맞바뀐다
 * — roomCars.ts가 앞의 것을 지우고 roomRivals.ts가 뒤의 것을 띄운다.
 */
const SPAN = 0.45;
/** 돌기 시작한 뒤 이만큼 있다가 바뀌기 시작한다. */
export const MELT_AT = 0.05;
/** 카메라가 서는 사이: 도는 동안 낮춘 것(가까운 차의 짙기 · 미등)을 되돌린다. */
const SETTLE = { from: 1.7, to: 2.4 } as const;

/** 맞바뀐 만큼(0~1). since = 바뀌기 시작한 뒤로. */
export const meltedAt = (since: number): number => smoothstep(0, SPAN, since);

/** 카메라가 선 만큼(0~1). t = 돌기 시작한 뒤로. */
export const settledAt = (t: number): number => smoothstep(SETTLE.from, SETTLE.to, t);

/** 그릴 것 하나. */
export type Part = Pick<Mesh, 'geometry' | 'material' | 'castShadow' | 'customDepthMaterial'>;

/**
 * 떠나며 처음 그릴 것을 대기실에서 한 번씩 그려 둔다: 셰이더를 미리 지어도 그래픽 카드는 처음 그리는 프레임에 나머지를 짓고 모양을 올린다. 일곱 대가
 * 한꺼번에 처음 나오면 1초 넘게 멈춘다. 어느 카메라에도 보이지 않는 먼 아래에서, 한 프레임에 하나씩 그리고 스스로 다음으로 넘어간다.
 */
export class Rehearsal {
  readonly root = new Group();
  private readonly waiting = new Set<Mesh>();

  constructor() {
    this.root.position.y = -1e5;
  }

  add(parts: Iterable<Part>): void {
    for (const { geometry, material, castShadow, customDepthMaterial } of parts) {
      const mesh = Object.assign(new Mesh(geometry, material), { castShadow, customDepthMaterial });
      const owned = [geometry, ...[material].flat()] as EventDispatcher<{ dispose: object }>[];
      // 그렸거나, 그 전에 버려졌다: 버린 것을 그리면 그래픽 카드에 다시 올라가 남는다
      const done = (): void => {
        for (const o of owned) o.removeEventListener('dispose', done);
        this.waiting.delete(mesh);
        mesh.removeFromParent();
        this.next();
      };
      for (const o of owned) o.addEventListener('dispose', done);
      mesh.frustumCulled = false;
      mesh.onAfterRender = done;
      this.waiting.add(mesh);
    }
    this.next();
  }

  private next(): void {
    const [mesh] = this.waiting;
    if (!mesh || this.root.children.length > 0) return;
    this.waiting.delete(mesh);
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox(); // 모션 블러가 처음 보는 차마다 잰다
    this.root.add(mesh);
  }
}
