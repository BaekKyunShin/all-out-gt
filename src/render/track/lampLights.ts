import { Color, PointLight, type Scene } from 'three';

/** 점광원을 옮겨 켤 등 머리. cd = 세기(없으면 가로등). */
export interface LampHead {
  headX: number;
  headY: number;
  headZ: number;
  cd?: number;
}

/** 가로등 세기(cd). */
const LAMP_CD = 650;

/**
 * 밤에 차 주변 가로등(알프스는 투광등) 몇 개만 진짜 점광원으로 켠다(차체·젖은 노면에 하이라이트가 지나가게).
 * 광원 수는 고정이고(셰이더 재컴파일 방지) 낮에는 세기 0.
 */
export class LampLights {
  private readonly lights: PointLight[] = [];
  private readonly lamps: readonly LampHead[];
  private readonly order: number[];
  private readonly dist: Float64Array;

  constructor(scene: Scene, lamps: readonly LampHead[], count: number) {
    this.lamps = lamps;
    this.order = lamps.map((_, i) => i);
    this.dist = new Float64Array(lamps.length);
    for (let i = 0; i < count; i++) {
      const l = new PointLight(new Color(1, 0.82, 0.6), 0, 46, 2);
      l.castShadow = false;
      scene.add(l);
      this.lights.push(l);
    }
  }

  update(x: number, z: number, streetLights: number): void {
    const n = this.lamps.length;
    if (n === 0) return;
    for (let i = 0; i < n; i++) {
      const l = this.lamps[i]!;
      this.dist[i] = (l.headX - x) ** 2 + (l.headZ - z) ** 2;
    }
    this.order.sort((a, b) => this.dist[a]! - this.dist[b]!);
    this.lights.forEach((light, k) => {
      const l = this.lamps[this.order[k] ?? 0]!;
      light.position.set(l.headX, l.headY - 0.3, l.headZ);
      light.intensity = streetLights * (l.cd ?? LAMP_CD);
    });
  }

  dispose(): void {
    for (const l of this.lights) l.removeFromParent();
  }
}
