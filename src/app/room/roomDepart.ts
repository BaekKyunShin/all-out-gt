import { Group, Mesh, type EventDispatcher, type InterleavedBufferAttribute, type Material, type WebGLRenderer } from 'three';
import { smoothstep } from '../../core/math';
import type { AiCarModel } from '../../render/car/modelCar';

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

/** 그래픽 카드가 따로 짓는 단위: 셰이더 × 섞는 법 × 그림자 × 정점 구성. 아직 셰이더를 짓지 않은 재질이면 없다. */
function pipelineOf(renderer: WebGLRenderer, { geometry, material, castShadow }: Mesh): string | undefined {
  const { currentProgram } = renderer.properties.get(material) as { currentProgram?: { readonly id: number } };
  if (!currentProgram) return undefined;
  const layout = Object.entries(geometry.attributes).flatMap(([name, a]) => [name, a.itemSize, a.array.constructor.name, a.normalized, (a as InterleavedBufferAttribute).data?.stride]);
  return [currentProgram.id, (material as Material).blending, castShadow, ...layout].join();
}

/**
 * 떠나며 처음 그릴 것을 대기실에서 한 번씩 그려 둔다: 셰이더를 미리 지어도 그래픽 카드는 처음 그리는 프레임에 나머지를 짓고 모양을 올린다. 일곱 대가
 * 한꺼번에 처음 나오면 1초 넘게 멈춘다. 어느 카메라에도 보이지 않는 먼 아래에서, 한 프레임에 하나씩 그리고 스스로 다음으로 넘어간다.
 */
export class Rehearsal {
  readonly root = new Group();
  private readonly waiting = new Map<Mesh, { readonly shown: boolean; readonly forget: () => void }>();
  /** 그린 것(pipelineOf · 모양의 uuid). */
  private readonly drawn = new Set<string | undefined>();
  private renderer: WebGLRenderer | undefined;

  constructor() {
    this.root.position.y = -1e5;
  }

  /** 아직 그릴 것이 있다. */
  get busy(): boolean {
    return this.root.children.length > 0;
  }

  /** shown = 모양은 이미 장면에 나와 있다(재질만 처음이다). 셰이더도 모양도 처음이 아닌 것은 건너뛴다. */
  add(parts: Iterable<Part>, shown = false): void {
    for (const { geometry, material, castShadow, customDepthMaterial } of parts) {
      const mesh = Object.assign(new Mesh(geometry, material), { castShadow, customDepthMaterial });
      const owned = [geometry, ...[material].flat()] as EventDispatcher<{ dispose: object }>[];
      const forget = (): void => {
        for (const o of owned) o.removeEventListener('dispose', done);
        this.waiting.delete(mesh);
        mesh.removeFromParent();
      };
      // 그렸거나, 그 전에 버려졌다: 버린 것을 그리면 그래픽 카드에 다시 올라가 남는다
      const done = (): void => {
        forget();
        this.next();
      };
      for (const o of owned) o.addEventListener('dispose', done);
      mesh.frustumCulled = false;
      mesh.onAfterRender = (renderer) => {
        this.renderer = renderer;
        this.drawn.add(pipelineOf(renderer, mesh)).add(geometry.uuid);
        done();
      };
      this.waiting.set(mesh, { shown, forget });
    }
    this.next();
  }

  /**
   * 단단한 차가 달리며 처음 그릴 것: 멀리서 쓰는 가벼운 버전과, 서로 지나가며 지우는 모습. 가까운 버전의 모양은 대기실에 서 있는 같은 차가 이미 그렸다.
   * 그 차가 가까운 버전을 쓰지 않는 품질이면(near가 거짓) 가벼운 버전만. 직접 만든 차체는 하나뿐이라 대기실에서 이미 다 그렸다.
   */
  addRacer(car: Pick<AiCarModel, 'root'> & Partial<Pick<AiCarModel, 'near' | 'setNear' | 'dots'>>): void {
    if (!car.dots) return;
    const { near = false } = car;
    const parts = (): Part[] => {
      const whole: Mesh[] = [];
      car.root.traverseVisible((o) => void ((o as Mesh).isMesh && whole.push(o as Mesh)));
      return [...whole, ...car.dots!()];
    };
    const { visible } = car.root;
    car.root.visible = true;
    car.setNear?.(false);
    this.add(parts());
    if (near) {
      car.setNear?.(true);
      this.add(parts(), true);
    }
    car.root.visible = visible;
  }

  private next(): void {
    if (this.root.children.length > 0) return;
    for (const [mesh, { shown, forget }] of this.waiting) {
      const pipeline = this.renderer && pipelineOf(this.renderer, mesh);
      if (pipeline && this.drawn.has(pipeline) && (shown || this.drawn.has(mesh.geometry.uuid))) {
        forget();
        continue;
      }
      this.waiting.delete(mesh);
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox(); // 모션 블러가 처음 보는 차마다 잰다
      this.root.add(mesh);
      return;
    }
  }
}
