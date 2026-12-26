import type { Scene, Vector3 } from 'three';
import type { Driver } from '../data/drivers';
import { buildCar, type CarModel } from '../render/car/buildCar';
import { selectNear, type LodPolicy } from '../render/car/carLod';
import { carTemplateNow, createAiCar, loadCarTemplate, type AiCarModel, type CarTemplate, type ModelFit } from '../render/car/modelCar';
import { modelFitFor } from '../render/car/carModels';
import { CarView, type Pose } from '../render/car/carView';
import type { AiDriver } from '../sim/ai/driver';
import { aiField } from '../sim/ai/field';
import type { RacingLine } from '../sim/ai/racingLine';
import { stepAi } from '../sim/ai/stepAi';
import { createContact } from '../sim/collision/collision';
import type { Track } from '../sim/track/track';
import type { CarSpec, DriverInput } from '../sim/vehicle/types';
import type { Vehicle } from '../sim/vehicle/vehicle';
import { LoadGate, ModelSwap, reusePlan } from './carSwap';
import type { RivalEntry, Team } from './lineup';

export interface Rival {
  id: string;
  spec: CarSpec;
  /** 이 차를 모는 가상 드라이버와 팀(순위표·결과표의 정체성). */
  driver: Driver;
  team: Team;
  vehicle: Vehicle;
  view: CarView;
  /** 이 차의 화면 모델 교체(직접 만든 차 → 실사) 요청. */
  swap: ModelSwap;
  /** 도색 = 팀 색(반사 프로브의 차 대역 색으로도 쓴다). */
  paint: number;
  /** 순위표·결과표의 팀 색 띠(CSS 색, 도색과 같은 색). */
  color: string;
  prev: Pose;
  ai: AiDriver;
  input: DriverInput;
}

/** AI 상대차들: 물리·운전자·화면 모델을 한데 묶어 관리한다. */
export class Rivals {
  readonly list: Rival[] = [];
  private readonly contact = createContact();
  private readonly scene: Scene;
  private track: Track;
  private line: RacingLine;
  private readonly lod: LodPolicy;
  private readonly warm?: (model: CarModel) => Promise<void>;
  private readonly dist: number[] = [];
  private readonly near: boolean[] = [];
  /** 차종 원본 받기 순서: 플레이어 차가 먼저 오도록 Game이 잠깐 막아 둘 수 있다. */
  readonly loads = new LoadGate();
  private inFlight = 0;

  /**
   * lod: 카메라 가까운 몇 대만 원본 텍스처 모델로 그리는 기준(나머지는 가벼운 버전).
   * warm: 실사 모델을 장면에 넣기 전에 그릴 준비를 시킨다(가까운 버전까지 셰이더를 미리 컴파일해, 끼우거나 가까워질 때 멈칫하지 않게).
   */
  constructor(scene: Scene, track: Track, line: RacingLine, lod: LodPolicy = { enter: 0, exit: 0, max: 0, margin: 0 }, warm?: (model: CarModel) => Promise<void>) {
    this.scene = scene;
    this.track = track;
    this.line = line;
    this.lod = lod;
    this.warm = warm;
  }

  /** 트랙을 바꾼다: 다음 spawn부터 새 트랙·레이싱 라인으로 세운다(받아 둔 차종 원본과 서 있는 차 모델은 그대로 다시 쓴다). */
  setTrack(track: Track, line: RacingLine): void {
    this.track = track;
    this.line = line;
  }

  /** 지금 서 있는 그리드(차종·드라이버·팀 색). */
  get lineup(): RivalEntry[] {
    return this.list.map((r) => ({ spec: r.spec, driver: r.driver, team: r.team, paint: r.paint, color: r.color }));
  }

  /** 받는 중인(문이 열리기를 기다리는 것 포함) 차종 원본 수: 원본 손질은 한 프레임이 길어 메뉴 성능 표본에서 뺀다. */
  get loadingTemplates(): number {
    return this.inFlight;
  }

  /** 직접 만든 차로 서서 실사 모델을 기다리는 차가 있다(못 받기로 정해진 차는 아니다). */
  get arriving(): boolean {
    return this.list.some((r) => r.swap.busy);
  }

  /** 이 그리드를 바로 실사 모델로 세울 수 있다: 차종 원본이 모두 와 있고(모델이 없는 차종은 세지 않는다), 다시 쓸 차 가운데 바뀌는 중인 것이 없다. */
  has(entries: readonly RivalEntry[], devModel = false): boolean {
    return entries.every(({ spec }) => {
      const fit = modelFitFor(spec, devModel);
      return !fit || (carTemplateNow(spec, fit) !== undefined && !this.standing([spec]).some((r) => r.swap.busy));
    });
  }

  /** 이 그리드의 차들을 실사 모델로 세울 준비를 마친다(못 받은 차종은 직접 만든 차로 정해진다). 서지 않을 차는 기다리지 않는다. */
  async gather(entries: readonly RivalEntry[], devModel = false): Promise<void> {
    await this.prepare(entries, devModel);
    await Promise.all(this.standing(entries.map((e) => e.spec)).map((r) => r.swap.done));
  }

  private standing(specs: readonly CarSpec[]): Rival[] {
    return this.list.filter((r) => specs.includes(r.spec));
  }

  /**
   * 차종 원본을 받아 둔다(같은 차종은 한 번만). 다 받으면 그 뒤로는 바로 세울 수 있다(carTemplateNow).
   * wanted = 차례가 왔을 때 아직 쓸 것인가. 아니면 받지 않고 거부한다.
   */
  private template(spec: CarSpec, fit: ModelFit, wanted: () => boolean = () => true): Promise<CarTemplate> {
    this.inFlight++;
    return this.loads
      .run(async () => {
        if (!wanted()) throw new Error('기다리는 동안 치운 차라 받지 않았다');
        return loadCarTemplate(spec, fit);
      })
      .finally(() => this.inFlight--);
  }

  /**
   * 그리드에 설 차종의 원본을 미리 받아 둔다(한 번에 한 차종씩). 다 받았으면 true — 그 뒤 spawn하면 직접 만든 차를 거치지 않는다.
   * 원본 하나를 손보는 데 한 프레임이 길게(0.1~0.2초) 걸리므로, 받을 때마다 between()으로 쉬고
   * between()이 false를 주면(그 그리드가 더 필요 없어졌으면) 그만둔다. 못 받은 차종은 건너뛴다(spawn이 직접 만든 차로 세운다).
   */
  async prepare(entries: readonly RivalEntry[], devModel = false, between: () => Promise<boolean> = () => Promise.resolve(true)): Promise<boolean> {
    for (const spec of new Set(entries.map((e) => e.spec))) {
      const fit = modelFitFor(spec, devModel);
      if (!fit || carTemplateNow(spec, fit)) continue;
      try {
        await this.template(spec, fit);
      } catch {
        // 못 받으면 직접 만든 차로 달린다.
      }
      if (!(await between())) return false;
    }
    return true;
  }

  /** 차 한 대의 화면 모델: 차종 원본이 와 있으면 바로 실사, 아니면 직접 만든 차로 세우고 원본이 오면 바꿔 끼운다. */
  private makeView(entry: RivalEntry, devModel: boolean): { view: CarView; swap: ModelSwap } {
    const { spec, paint } = entry;
    const swap = new ModelSwap();
    const fit = modelFitFor(spec, devModel);
    const template = fit && carTemplateNow(spec, fit);
    // AI 차는 차종별 원본을 같이 쓰고, 멀면 가벼운 버전(재질을 정점에 구워 합침)·가까우면 원본 텍스처로 그린다.
    if (template) {
      const model = createAiCar(template, spec, paint);
      this.scene.add(model.root);
      // 가벼운 버전은 바로 보이고, 가려 둔 가까운 버전의 셰이더는 뒤에서 컴파일해 둔다.
      void this.warm?.(model);
      return { view: new CarView(model), swap };
    }
    const model = buildCar(spec, paint);
    this.scene.add(model.root);
    const view = new CarView(model);
    if (fit) {
      void swap.request(view, this.scene, {
        load: () =>
          this.template(spec, fit, () => swap.busy).then(
            (t) => createAiCar(t, spec, paint),
            (e: unknown) => {
              if (swap.busy) console.warn(`실사 모델을 못 불러와 기본 차로 달립니다: ${spec.id}`, e);
              throw e;
            },
          ),
        warm: this.warm,
      });
    }
    return { view, swap };
  }

  /**
   * entries = 상대 그리드(차종·드라이버·팀 색, lineup.ts rivalLineup). 그리드 칸 순서대로 세운다.
   * 물리·운전자는 늘 새로 만들고(결정론), 화면 모델은 같은 차종·같은 색으로 서 있던 차의 것을 다시 쓴다
   * — 다시 시작·메뉴 복귀처럼 그리드가 그대로면 차를 한 대도 새로 만들지 않는다.
   */
  spawn(entries: readonly RivalEntry[], slots: readonly { s: number; lateral: number }[], seed: number, gripScale: number, devModel = false): void {
    const old = this.list.splice(0);
    const looks = (r: { spec: CarSpec; paint: number }): { id: string; paint: number } => ({ id: r.spec.id, paint: r.paint });
    const plan = reusePlan(old.map(looks), entries.map(looks));
    const field = aiField(entries.map((e) => e.spec), slots, seed, gripScale, this.track, this.line);
    entries.forEach((entry, i) => {
      const { spec, paint } = entry, { vehicle, ai, input } = field[i]!;
      const prev = { x: vehicle.x, y: vehicle.y, z: vehicle.z, yaw: vehicle.yaw };
      const kept = plan[i]! >= 0 ? old[plan[i]!] : undefined;
      // 다시 쓰는 차는 메뉴 배경에서 숨겨 두었을 수 있다.
      if (kept) kept.view.model.root.visible = true;
      const { view, swap } = kept ?? this.makeView(entry, devModel);
      this.list.push({ id: `ai${i}`, spec, driver: entry.driver, team: entry.team, vehicle, view, swap, paint, color: entry.color, prev, ai, input });
    });
    const reused = new Set(plan);
    old.forEach((r, k) => {
      if (!reused.has(k)) this.retire(r);
    });
  }

  private retire(r: Rival): void {
    r.swap.cancel();
    this.scene.remove(r.view.model.root);
    r.view.model.dispose();
  }

  savePrev(): void {
    for (const r of this.list) {
      r.prev.x = r.vehicle.x;
      r.prev.y = r.vehicle.y;
      r.prev.z = r.vehicle.z;
      r.prev.yaw = r.vehicle.yaw;
    }
  }

  /** 물리 한 틱(CarPack이 부른다). */
  step(all: readonly Vehicle[], gripScale: number): void {
    stepAi(this.list, all, this.track, gripScale, this.contact);
  }

  /** camera를 주면 거리 단계(가까운 몇 대만 원본 텍스처)도 고른다. others = 같이 고를 다른 차들(친구 방의 단단한 친구 차): 따로 고르면 가까운 버전이 두 배가 된다. 그 방에서 숨은 차(반투명해졌다)는 고르지 않는다. */
  updateViews(alpha: number, headlights: number, camera?: Vector3, others?: readonly { readonly view: CarView }[]): void {
    for (const r of this.list) {
      r.view.headlights = headlights;
      r.view.update(r.vehicle, r.prev, alpha);
    }
    if (camera) this.updateLod(camera, others?.length ? [...this.list, ...others] : this.list, others === undefined);
  }

  private updateLod(camera: Vector3, cars: readonly { readonly view: CarView }[], hidden: boolean): void {
    const n = cars.length;
    this.dist.length = n;
    for (let i = 0; i < n; i++) {
      const { model } = cars[i]!.view, m = model as Partial<AiCarModel>;
      // 아직 실사 모델이 안 온 차(직접 만든 차)는 후보에서 뺀다.
      this.dist[i] = m.setNear && (hidden || model.root.visible) ? model.root.position.distanceTo(camera) : Infinity;
      this.near[i] = m.near === true;
    }
    selectNear(this.dist, this.near, this.lod, this.near);
    for (let i = 0; i < n; i++) (cars[i]!.view.model as Partial<AiCarModel>).setNear?.(this.near[i]!);
  }

  dispose(): void {
    for (const r of this.list) this.retire(r);
    this.list.length = 0;
  }
}
