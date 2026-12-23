import type { Scene, Vector3, WebGLRenderer } from 'three';
import { friendPaint } from '../src/app/room/friendPaint';
import { lookOf } from '../src/app/room/roomRivals';
import { CARS } from '../src/data/cars';
import type { Conditions } from '../src/data/conditions';
import { createGhostPose, type GhostPose } from '../src/sim/race/ghostPlayback';
import { CAR_MODEL_FITS } from '../src/render/car/carModels';
import { GhostCar } from '../src/render/car/ghostCar';
import { createAiCar, loadCarTemplate, type AiCarModel } from '../src/render/car/modelCar';

/** 무엇을 몇 대 보이나: 반투명한 차 · AI 차(가벼운 버전 — 지금 레이스 모드의 상대). */
export interface FleetShow {
  kind: 'ghost' | 'ai';
  count: number;
}

export interface FleetSample extends FleetShow {
  /** 프레임 하나의 일(ms, 중앙값): JS + GPU가 다 그릴 때까지. */
  serialMs: number;
  /** 그중 JS(그리기 명령을 내는 데 쓴 시간). */
  jsMs: number;
  calls: number;
  programs: number;
}

/** 자리(x 옆, z 앞): 달리는 무리 · 출발 자리(네 대씩 두 줄). 카메라는 'chase' 시점. */
const LAYOUTS: Record<string, readonly (readonly [number, number])[]> = {
  pack: [[-1.4, 7], [2.6, 12], [-2.2, 18], [0.6, 25], [3, 32], [-3, 38], [0, 46]],
  grid: [[-1.85, 2], [4.55, 2], [-5.05, 2], [1.35, 10], [-1.85, 10], [4.55, 10], [-5.05, 10]],
};

const median = (v: number[]): number => v.sort((a, b) => a - b)[v.length >> 1] ?? 0;

/** 친구 방 실험: 서로 다른 차 여러 대를 한꺼번에 세우고 프레임 비용을 견준다. */
export class GhostFleet {
  show: FleetShow = { kind: 'ghost', count: 0 };
  layout = 'pack';
  private readonly ghosts: GhostCar[] = [];
  private readonly ais: AiCarModel[] = [];
  private readonly poses: GhostPose[] = [];

  async load(scene: Scene, count: number): Promise<void> {
    await Promise.all(
      Array.from({ length: count }, async (_, i) => {
        const car = CARS[i % CARS.length]!;
        // 친구 차의 모습 그대로 잰다(고르지 않은 색).
        const ghost = new GhostCar(scene, { look: lookOf(friendPaint({ carId: car.id, paint: null })) });
        this.ghosts[i] = ghost;
        this.poses[i] = Object.assign(createGhostPose(), { speed: 40 });
        await ghost.show(car, false);
        const fit = CAR_MODEL_FITS[car.id];
        if (!fit) return;
        const ai = createAiCar(await loadCarTemplate(car, fit), car, 0x2366c4);
        ai.setNear(false);
        ai.root.visible = false;
        scene.add(ai.root);
        this.ais[i] = ai;
      }),
    );
  }

  apply(c: Conditions): void {
    for (const g of this.ghosts) g.apply(c);
    for (const a of this.ais) a.setLights({ headlights: c.headlights ? 1 : 0, brake: 0, reverse: 0, drl: 1 });
  }

  update(camera: Vector3, dt: number): void {
    const slots = LAYOUTS[this.layout]!;
    this.ghosts.forEach((g, i) => {
      const pose = this.poses[i]!;
      [pose.x, pose.z] = slots[i % slots.length]!;
      g.update(pose, camera, dt, this.show.kind === 'ghost' && i < this.show.count ? 1 : 0);
    });
    this.ais.forEach((a, i) => {
      const [x, z] = slots[i % slots.length]!;
      a.root.position.set(x, 0, z);
      a.root.visible = this.show.kind === 'ai' && i < this.show.count;
    });
  }

  /**
   * 번갈아 보이며 잰다: 프레임마다 1픽셀을 읽어 GPU를 기다린다(맥에서는 GPU 타이머를 쓸 수 없다). 바꾼 뒤 처음 몇 프레임은 버린다.
   * frame은 한 프레임을 그린다(물리·카메라 없이).
   */
  async measure(renderer: WebGLRenderer, frame: () => void, shows: readonly FleetShow[], rounds = 12, frames = 24): Promise<FleetSample[]> {
    const gl = renderer.getContext();
    const px = new Uint8Array(4);
    const all = shows.map(() => ({ total: [] as number[], js: [] as number[], calls: 0 }));
    for (let r = 0; r < rounds; r++) {
      for (let k = 0; k < shows.length; k++) {
        // 순서 때문에 한쪽만 유리하지 않게 판마다 시작을 옮긴다.
        const j = (k + r) % shows.length;
        this.show = shows[j]!;
        for (let f = 0; f < frames; f++) {
          const t0 = performance.now();
          frame();
          const t1 = performance.now();
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          const t2 = performance.now();
          if (f < 6) continue;
          all[j]!.total.push(t2 - t0);
          all[j]!.js.push(t1 - t0);
        }
        renderer.info.autoReset = false;
        renderer.info.reset();
        frame();
        all[j]!.calls = renderer.info.render.calls;
        renderer.info.autoReset = true;
        await new Promise((res) => setTimeout(res, 0));
      }
    }
    return shows.map((s, j) => ({ ...s, serialMs: median(all[j]!.total), jsMs: median(all[j]!.js), calls: all[j]!.calls, programs: renderer.info.programs?.length ?? 0 }));
  }
}
