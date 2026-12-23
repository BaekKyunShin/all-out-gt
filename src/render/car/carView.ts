import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Vehicle } from '../../sim/vehicle/vehicle';
import type { CarModel } from './buildCar';

export type { CarModel };

export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

const up = new Vector3();
const fwd = new Vector3();
const left = new Vector3();
const basis = new Matrix4();
const q = new Quaternion();
const spin = [0, 0, 0, 0];
const steer = [0, 0, 0, 0];
const drop = [0, 0, 0, 0];
const rate = [0, 0, 0, 0];

/** 시뮬레이션 상태를 모델 변환으로 옮긴다(이전·현재 스텝 사이 보간). */
export class CarView {
  /** 직접 만든 차로 시작해 실사 모델이 오면 바뀐다. */
  model: CarModel;
  /** 0~1: 헤드라이트(밤·악천후). */
  headlights = 0;
  /** 0~1: 주간등. 늘 켜져 있고, 친구 방의 대기실에서만 끈다(아직 준비하지 않은 차). */
  drl = 1;

  constructor(model: CarModel) {
    this.model = model;
  }

  update(v: Vehicle, prev: Pose, alpha: number): void {
    const root = this.model.root;
    const x = prev.x + (v.x - prev.x) * alpha;
    const y = prev.y + (v.y - prev.y) * alpha;
    const z = prev.z + (v.z - prev.z) * alpha;
    let dyaw = v.yaw - prev.yaw;
    if (dyaw > Math.PI) dyaw -= Math.PI * 2;
    if (dyaw < -Math.PI) dyaw += Math.PI * 2;
    const yaw = prev.yaw + dyaw * alpha;
    root.position.set(x, y, z);

    // 노면 법선에 맞춰 기울이고, 그 위에서 yaw 방향을 본다.
    const g = v.q;
    up.set(g.nx, g.ny, g.nz).normalize();
    fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    left.crossVectors(up, fwd).normalize();
    basis.makeBasis(left, up, fwd);
    q.setFromRotationMatrix(basis);
    root.quaternion.slerp(q, v.airborne ? 0.05 : 1);

    this.model.body.rotation.set(-v.bodyPitch, 0, v.bodyRoll, 'YXZ');
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i]!;
      spin[i] = w.spin;
      steer[i] = w.steer;
      drop[i] = Math.max(-0.06, Math.min(0.06, -w.compression * 0.5));
      rate[i] = w.spinRate;
    }
    this.model.updateWheels(spin, steer, drop, rate);
    this.model.setLights({
      headlights: this.headlights,
      brake: v.brake > 0.05 ? 1 : 0,
      reverse: v.gearbox.gear === -1 ? 1 : 0,
      drl: this.drl,
    });
  }
}
