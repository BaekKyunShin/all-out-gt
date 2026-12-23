import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, type Scene } from 'three';
import { patchMaterial } from '../core/materialPatch';
import { SkidTrails } from './fxCore';

/**
 * 스키드 마크: 바퀴마다 이어지는 띠를 링 버퍼(고정 크기)에 쓰고, 오래되면 서서히 사라진다.
 * 새로 쓴 칸만 GPU로 올린다.
 */
export class SkidMarks {
  private readonly trails: SkidTrails;
  private readonly geo = new BufferGeometry();
  private readonly pos: Float32Array;
  private readonly fade: Float32Array;
  private readonly mesh: Mesh;
  private readonly material: MeshBasicMaterial;
  private readonly last: Float32Array;
  private readonly uniforms = { uNow: { value: 0 }, uLife: { value: 45 } };
  private dirtyFrom = -1;
  private dirtyTo = -1;
  private wrapped = false;

  constructor(scene: Scene, wheels: number, capacity: number) {
    this.trails = new SkidTrails(wheels, capacity);
    this.pos = new Float32Array(capacity * 4 * 3);
    this.fade = new Float32Array(capacity * 4 * 2);
    this.last = new Float32Array(wheels * 6);
    const idx = new Uint32Array(capacity * 6);
    for (let k = 0; k < capacity; k++) {
      const a = k * 4;
      idx.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], k * 6);
    }
    this.geo.setIndex(new BufferAttribute(idx, 1));
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3));
    this.geo.setAttribute('aFade', new BufferAttribute(this.fade, 2));
    this.geo.boundingSphere = null;
    this.material = new MeshBasicMaterial({ color: 0x060606, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    patchMaterial(this.material, {
      key: 'apex-skid',
      uniforms: this.uniforms,
      vertexHeader: 'attribute vec2 aFade;\nvarying vec2 vFade;',
      vertexAfter: [['#include <begin_vertex>', 'vFade = aFade;']],
      fragmentHeader: 'uniform float uNow;\nuniform float uLife;\nvarying vec2 vFade;',
      fragmentAfter: [['#include <color_fragment>', 'diffuseColor.a *= vFade.x * (1.0 - smoothstep(uLife * 0.5, uLife, uNow - vFade.y)) * (1.0 - uWetness * 0.6) * 0.78;']],
    });
    this.mesh = new Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
  }

  /**
   * 바퀴 접지점 한 개 추가. 미끄러지는 중이면 이전 점과 띠로 잇는다.
   * (x, y, z) 접지점, (dx, dz) 바퀴 진행 방향(단위), w 반폭.
   */
  add(wheel: number, sliding: boolean, x: number, y: number, z: number, dx: number, dz: number, w: number, strength: number, now: number): void {
    this.uniforms.uNow.value = now;
    const px = dz * w;
    const pz = -dx * w;
    const lx = x + px;
    const lz = z + pz;
    const rx = x - px;
    const rz = z - pz;
    const slot = this.trails.push(wheel, sliding);
    const l = this.last;
    const o = wheel * 6;
    if (slot >= 0) {
      const b = slot * 12;
      this.pos.set([l[o]!, l[o + 1]!, l[o + 2]!, l[o + 3]!, l[o + 4]!, l[o + 5]!, lx, y, lz, rx, y, rz], b);
      const s = Math.max(0, Math.min(1, strength));
      this.fade.set([s, now, s, now, s, now, s, now], slot * 8);
      if (this.dirtyFrom < 0) this.dirtyFrom = slot;
      if (slot < this.dirtyTo) this.wrapped = true;
      this.dirtyTo = slot + 1;
    }
    l.set([lx, y, lz, rx, y, rz], o);
  }

  /** 띠를 끊는다: 차가 건너뛴 두 자리를 한 줄로 잇지 않게. */
  cut(): void {
    for (let wheel = 0; wheel < this.last.length / 6; wheel++) this.trails.push(wheel, false);
  }

  /** 프레임마다 한 번: 새로 쓴 칸만 GPU로. */
  flush(now: number): void {
    this.uniforms.uNow.value = now;
    if (this.dirtyFrom < 0) return;
    const pa = this.geo.getAttribute('position') as BufferAttribute;
    const fa = this.geo.getAttribute('aFade') as BufferAttribute;
    pa.clearUpdateRanges();
    fa.clearUpdateRanges();
    if (this.wrapped) {
      pa.addUpdateRange(this.dirtyFrom * 12, this.pos.length - this.dirtyFrom * 12);
      pa.addUpdateRange(0, this.dirtyTo * 12);
      fa.addUpdateRange(this.dirtyFrom * 8, this.fade.length - this.dirtyFrom * 8);
      fa.addUpdateRange(0, this.dirtyTo * 8);
    } else {
      pa.addUpdateRange(this.dirtyFrom * 12, (this.dirtyTo - this.dirtyFrom) * 12);
      fa.addUpdateRange(this.dirtyFrom * 8, (this.dirtyTo - this.dirtyFrom) * 8);
    }
    pa.needsUpdate = true;
    fa.needsUpdate = true;
    this.dirtyFrom = -1;
    this.dirtyTo = -1;
    this.wrapped = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.material.dispose();
  }
}
