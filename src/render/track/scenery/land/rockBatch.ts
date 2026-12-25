import { BatchedMesh, Euler, Matrix4, Quaternion, Vector3, type BufferGeometry, type Camera, type Group, type Material, type Scene, type WebGLRenderer } from 'three';

/** 땅에 박힌 바위 하나. */
export interface Boulder {
  x: number;
  /** 땅 높이. */
  y: number;
  z: number;
  /** 돌린 각(라디안). */
  yaw: number;
  /** 가장 긴 변(m). */
  size: number;
  /** 바위 모양 번호. */
  kind: number;
  /** 앉은 땅의 노멀(x·z). */
  nx: number;
  nz: number;
}

const UP = new Vector3(0, 1, 0);
/** 바위 가운데가 땅 위로 나오는 높이 ÷ 바위 높이: 절반 가까이 묻는다(성긴 땅 메시와의 틈도 가린다). */
const OUT_OF_GROUND = 0.1;

/** 바위 하나를 놓는 행렬: 땅의 비탈을 따라 눕히고 조금 기울여 묻는다. lift = 바위 가운데가 땅 위로 나오는 높이 ÷ 바위 높이. */
export function boulderMatrix(b: Boulder, height: number, out = new Matrix4(), lift = OUT_OF_GROUND): Matrix4 {
  const normal = new Vector3(b.nx, Math.sqrt(Math.max(0, 1 - b.nx * b.nx - b.nz * b.nz)), b.nz);
  const lean = Math.sin(b.x * 12.9 + b.z * 78.2) * 0.2;
  const q = new Quaternion().setFromUnitVectors(UP, normal).multiply(new Quaternion().setFromEuler(new Euler(lean, b.yaw, lean * 0.6, 'YXZ')));
  return out.compose(new Vector3(b.x, b.y, b.z).addScaledVector(normal, height * b.size * lift - 0.07), q, new Vector3(b.size, b.size, b.size));
}

/** 이 크기의 바위를 그리는 거리(m): 화면에서 네댓 화소보다 작아지면 끈다. */
export const rockReach = (size: number): number => 60 + size * 130;

/** 앞만 볼 때 남기는 것: 등 뒤로 BACK(m)까지, 옆으로는 화면보다 넓은 부채꼴(가까이는 SIDE m 더). */
const BACK = 30;
const SIDE = 40;
const FAN = 1.7;
/** 이만큼(코사인) 돌아보면 다시 고른다. */
const TURN = Math.cos((6 * Math.PI) / 180);

/**
 * 카메라가 4m 움직일 때마다 멀고 작은 바위를 끈다(그림자 패스는 본 카메라의 판정을 그대로 쓴다).
 * ahead면 등 뒤와 옆의 먼 것도 끈다 — 바위가 수천 개일 때 하나씩 화면 안인지 보는 셈(three의 perObjectFrustumCulled)을 대신한다.
 */
export class RockBatch extends BatchedMesh {
  private readonly spots: readonly Pick<Boulder, 'x' | 'z' | 'size'>[];
  private readonly ahead: boolean;
  private readonly last = new Vector3(Infinity, 0, 0);
  private readonly way = new Vector3();

  constructor(spots: readonly Pick<Boulder, 'x' | 'z' | 'size'>[], vertices: number, indices: number, material: Material, ahead = false) {
    super(spots.length, vertices, indices, material);
    this.spots = spots;
    this.ahead = ahead;
  }

  override onBeforeRender(renderer: WebGLRenderer, scene: Scene, camera: Camera, geometry: BufferGeometry, material: Material, group: Group): void {
    const e = camera.matrixWorld.elements;
    if ((camera as { isPerspectiveCamera?: boolean }).isPerspectiveCamera) {
      const [x, z] = [e[12]!, e[14]!];
      const l = Math.hypot(e[8]!, e[10]!) || 1;
      const [fx, fz] = [-e[8]! / l, -e[10]! / l];
      const turned = this.ahead && fx * this.way.x + fz * this.way.z < TURN;
      if (turned || (x - this.last.x) ** 2 + (z - this.last.z) ** 2 > 16) {
        this.last.set(x, 0, z);
        this.way.set(fx, 0, fz);
        this.spots.forEach((b, id) => {
          const [dx, dz] = [b.x - x, b.z - z];
          let show = dx * dx + dz * dz < rockReach(b.size) ** 2;
          if (show && this.ahead) {
            const along = dx * fx + dz * fz;
            show = along > -BACK && Math.abs(dx * fz - dz * fx) < SIDE + Math.max(0, along) * FAN;
          }
          this.setVisibleAt(id, show);
        });
      }
    }
    super.onBeforeRender(renderer, scene, camera, geometry, material, group);
  }
}
