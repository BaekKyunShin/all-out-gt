import {
  BufferGeometry,
  CanvasTexture,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Material,
  type MeshStandardMaterial,
  type Texture,
} from 'three';
import type { CarSpec } from '../../sim/vehicle/types';
import { bodySampler, buildBodyGeometry, wheelPlacements, type WheelPlacement } from './bodyGeometry';
import { createBodyMaterial, type BodyLights } from './bodyMaterial';
import type { BodySpec } from './bodySpec';
import { CONTACT_SHADE, SHADE_MARGIN, contactShade } from './contactShade';
import { buildBodyParts } from './parts';
import { createPartsMaterial } from './partsMaterial';
import { bodySpecFor } from './specs';
import { buildWheel, spokeBlur } from './wheel';

/** 차 모델. +Z 전방, +X 왼쪽, 원점은 무게중심 아래 바닥. */
export interface CarModel {
  root: Group;
  /** 서스펜션 위 차체(피치·롤 적용). */
  body: Group;
  spec: BodySpec;
  wheels: readonly WheelPlacement[];
  /** 배기구 끝(모델 좌표). */
  exhausts: readonly Vector3[];
  /**
   * FL, FR, RL, RR 순서: 회전각(rad, 전진 +), 조향각(rad, 왼쪽 +), 상하 오프셋(m).
   * spinRate(rad/s)를 주면 빠르게 도는 스포크를 흐린 원판으로 바꿔 깜빡임(역회전 착시)을 없앤다. 실사 모델은 무시한다.
   */
  updateWheels(spin: readonly number[], steer: readonly number[], drop: readonly number[], spinRate?: readonly number[]): void;
  setLights(l: BodyLights): void;
  /**
   * 반사맵을 정한다: map이 있으면(실시간 반사 프로브) 모든 재질에 그것을, null이면 장면 기본 반사맵을 쓴다.
   * intensity는 장면 반사 세기(scene.environmentIntensity)를 그대로 받는다.
   */
  setEnvironment(map: Texture | null, intensity: number): void;
  dispose(): void;
}

/** 재질 목록에 반사맵을 준다(바뀔 때만 손대 셰이더 교체가 반복되지 않게). */
export function applyEnvironment(materials: Iterable<Material>, map: Texture | null, intensity: number): void {
  for (const m of materials) {
    const s = m as MeshStandardMaterial;
    if (!s.isMeshStandardMaterial) continue;
    if (s.envMap !== map) s.envMap = map;
    // envMap이 없으면 three가 장면 세기를 쓰므로 그대로 둔다.
    if (map) s.envMapIntensity = intensity;
  }
}

let shadowTexture: CanvasTexture | undefined;

/** 차 밑 접지 그림자(모양은 contactShade.ts). */
export function contactShadowTexture(): CanvasTexture | undefined {
  if (typeof document === 'undefined') return undefined;
  if (shadowTexture) return shadowTexture;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(c.width, c.height);
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const a = contactShade(((x + 0.5) / c.width - 0.5) * 2, ((y + 0.5) / c.height - 0.5) * 2);
      const i = (y * c.width + x) * 4;
      img.data[i] = 0;
      img.data[i + 1] = 0;
      img.data[i + 2] = 0;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  shadowTexture = new CanvasTexture(c);
  return shadowTexture;
}

const m4 = new Matrix4();
const qSteer = new Quaternion();
const qSpin = new Quaternion();
const qFlip = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
const AX = new Vector3(1, 0, 0);
const AY = new Vector3(0, 1, 0);
const one = new Vector3(1, 1, 1);
const pos = new Vector3();
const q = new Quaternion();

export function buildCar(car: CarSpec, paintOverride?: number): CarModel {
  const base = bodySpecFor(car);
  const spec: BodySpec = paintOverride === undefined ? base : { ...base, livery: { ...base.livery, paint: paintOverride } };
  const sampler = bodySampler(car, spec);
  const wheels = wheelPlacements(car, spec);
  const root = new Group();
  root.name = `car:${car.id}`;
  const body = new Group();
  root.add(body);

  const bodyMat = createBodyMaterial(spec, sampler);
  const partsMat = createPartsMaterial();
  const geos: BufferGeometry[] = [];
  const mats: Material[] = [bodyMat, partsMat];

  const shell = new Mesh(buildBodyGeometry(car, spec), bodyMat);
  shell.castShadow = true;
  shell.receiveShadow = true;
  const parts = new Mesh(buildBodyParts(spec, sampler, wheels), partsMat);
  parts.castShadow = true;
  parts.receiveShadow = true;
  body.add(shell, parts);
  geos.push(shell.geometry, parts.geometry);

  // 바퀴: 앞·뒤 지오메트리를 각각 인스턴스 2개로(오른쪽은 Y축 180° 돌려 바깥 면이 −x를 향하게).
  // 축마다 재질을 따로 둬 흐림 세기를 따로 준다(셰이더 프로그램은 공유, 그리기 횟수 그대로).
  const front = buildWheel(spec.wheel, car.dims.wheelRadius, spec.wheel.tireFront);
  const rear = buildWheel(spec.wheel, car.dims.wheelRadius, spec.wheel.tireRear);
  const blurFront = { value: 0 };
  const blurRear = { value: 0 };
  const wheelMatF = createPartsMaterial(blurFront);
  const wheelMatR = createPartsMaterial(blurRear);
  mats.push(wheelMatF, wheelMatR);
  const wheelF = new InstancedMesh(front.wheel, wheelMatF, 2);
  const wheelR = new InstancedMesh(rear.wheel, wheelMatR, 2);
  const calipers = new InstancedMesh(front.caliper, partsMat, 4);
  for (const m of [wheelF, wheelR, calipers]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    root.add(m);
  }
  geos.push(front.wheel, rear.wheel, front.caliper, rear.caliper);

  const shadowTex = contactShadowTexture();
  if (shadowTex) {
    const shadowMat = new MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: CONTACT_SHADE, color: 0x000000 });
    const plane = new PlaneGeometry(car.dims.width + SHADE_MARGIN.width, car.dims.length + SHADE_MARGIN.length);
    plane.rotateX(-Math.PI / 2);
    const shadow = new Mesh(plane, shadowMat);
    shadow.position.set(0, 0.025, (sampler.frame.zFront + sampler.frame.zRear) / 2);
    shadow.renderOrder = 1;
    root.add(shadow);
    geos.push(plane);
    mats.push(shadowMat);
  }

  const exhausts: Vector3[] = [];
  for (const e of spec.parts.exhausts) {
    for (const side of e.x === 0 ? [0] : [1, -1]) exhausts.push(new Vector3(side * e.x, e.y, sampler.frame.zRear - 0.04));
  }

  const model: CarModel = {
    root,
    body,
    spec,
    wheels,
    exhausts,
    updateWheels(spin, steer, drop, spinRate) {
      for (let i = 0; i < 4; i++) {
        const w = wheels[i]!;
        const right = w.x < 0;
        qSteer.setFromAxisAngle(AY, steer[i] ?? 0);
        qSpin.setFromAxisAngle(AX, right ? -(spin[i] ?? 0) : (spin[i] ?? 0));
        q.copy(qSteer);
        if (right) q.multiply(qFlip);
        pos.set(w.x, w.y + (drop[i] ?? 0), w.z);
        m4.compose(pos, q, one);
        calipers.setMatrixAt(i, m4);
        q.multiply(qSpin);
        m4.compose(pos, q, one);
        (w.front ? wheelF : wheelR).setMatrixAt(right ? 1 : 0, m4);
      }
      wheelF.instanceMatrix.needsUpdate = true;
      wheelR.instanceMatrix.needsUpdate = true;
      calipers.instanceMatrix.needsUpdate = true;
      if (spinRate) {
        const n = spec.wheel.spokes;
        blurFront.value = spokeBlur(Math.max(Math.abs(spinRate[0] ?? 0), Math.abs(spinRate[1] ?? 0)), n);
        blurRear.value = spokeBlur(Math.max(Math.abs(spinRate[2] ?? 0), Math.abs(spinRate[3] ?? 0)), n);
      }
    },
    setLights(l) {
      bodyMat.setLights(l);
    },
    setEnvironment(map, intensity) {
      applyEnvironment(mats, map, intensity);
    },
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      wheelF.dispose();
      wheelR.dispose();
      calipers.dispose();
    },
  };
  model.updateWheels([0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]);
  model.setLights({ headlights: 0, brake: 0, reverse: 0, drl: 1 });
  return model;
}
