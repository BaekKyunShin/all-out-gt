import { Color, Group, Matrix4, Vector3, type Texture } from 'three';
import { smoothstep } from '../../core/math';
import { stockPaint } from '../../data/stockPaints';
import type { Conditions } from '../../data/conditions';
import type { RaceView, RoomView } from '../../online/room/protocol';
import type { CarModel } from '../../render/car/buildCar';
import { headlampOf } from '../../render/car/headlamps';
import type { AiCarModel } from '../../render/car/modelCar';
import type { ProbeCar } from '../../render/env/reflectionProbe';
import { CarLamps } from '../../render/fx/carLamps';
import { UnderShade } from '../../render/fx/underShade';
import { calmLamps, paintGridBoxes } from '../../render/track/roadStage';
import { ROOM_MAX } from '../../online/room/protocol';
import { roomGrid, type GridSlot } from '../../sim/race/roomGrid';
import { createTrackQuery, type Track } from '../../sim/track/track';
import type { CarSpec } from '../../sim/vehicle/types';
import { stageCar } from '../menuStage';
import { Cut } from './cut';
import { Parking } from './parkMotion';
import { meltedAt, Rehearsal } from './roomDepart';
import type { PartyCar } from './roomShot';
import { approach, boxesOf, spotsOf, type Spot } from './roomSpots';

/** 장면에 세우는 차. 받은 모델은 다시 칠하고 서서히 지울 수 있다(직접 만든 차체는 못 한다). */
export type SceneCar = CarModel & Partial<Pick<AiCarModel, 'setPaint' | 'melt' | 'dots' | 'near' | 'setNear'>>;

export interface RoomCarsDeps {
  /** 차 한 대를 받아 바로 그릴 수 있게 해 준다(셰이더 · 텍스처까지). 못 받으면 거부해야 한다: 다른 차체로 대신하면 받은 줄 알고 다시 받지 않는다. */
  load(spec: CarSpec, paint: number | null): Promise<SceneCar>;
  /** 끝내 못 받은 차 대신 세울 차체. */
  spare(spec: CarSpec, paint: number | null): SceneCar;
}

/** 출발 자리가 있는 곳. */
export interface Place {
  readonly track: Track;
  readonly startS: number;
}

/** 내 차(Game이 그린다). 여기서는 자리와 빛만 정한다. */
export interface MyCar {
  readonly model: Pick<CarModel, 'root'>;
  readonly spec: CarSpec;
}

/** 전조등이 켜지고 꺼지는 시간(초). */
const LIGHT_UP = 0.35, LIGHT_DOWN = 0.25;
/** 다시 받기까지 기다리는 시간(초). 마지막 값을 되풀이한다. */
const RETRY = [2, 4, 8, 15] as const;
/** 이만큼 못 받으면 직접 만든 차체를 세운다. */
const SPARE_AFTER = 2;
/** 방에 들어설 때 어두운 채로 친구들의 차를 기다리는 시간(초). 넘으면 먼저 보여 주고, 늦은 차는 굴러 들어온다. */
const OPEN_WAIT = 1.2;
/** 두 대가 잇따라 들어올 때의 사이(초). */
const ENTER_GAP = 0.7;
/** 굴러오는 차는 자리까지 이만큼(m) 남으면 다 온 것으로 친다: 서기 1초 전. */
const ALMOST = 2.8;

/** 자리의 노면 틀. */
interface Base { x: number; z: number; fx: number; fz: number; hint: number }

class Stand {
  spot: Spot;
  readonly parking: Parking;
  readonly base: Base = { x: 0, z: 0, fx: 0, fz: 1, hint: -1 };
  model: SceneCar | undefined;
  /** 그 모델의 차 · 칠한 색 · 받은 모델인지(직접 만든 차체면 거짓). 차를 바꾸면 새 차를 받을 때까지 자리(spot)의 차와 다르다. */
  wears: CarSpec | undefined;
  paint: number | null = null;
  readonly tint = new Color();
  real = false;
  /** 장면에 있다. */
  shown = false;
  /** 아직 없어도 구도에 넣는다: 방에 들어설 때 이미 앉아 있던 사람. */
  expected = false;
  /** 전조등(0~1, 시간에 고르게). */
  light = 0;
  /** 떠나며 지우기 시작한 뒤로(초). */
  melting = 0;
  /** 지우는 모습을 미리 그려 둔 모델. */
  rehearsed: SceneCar | undefined;
  tries = 0;
  retryAt = 0;
  /** 마지막으로 다 들어오거나 바뀐 시각(clock). 이름표가 잠깐 나온다. */
  changedAt = -Infinity;

  constructor(spot: Spot) {
    this.spot = spot;
    this.parking = new Parking(spot.spec.dims);
    this.light = spot.lit ? 1 : 0;
  }

  /** 자리에 있거나 거의 다 왔다. */
  get arrived(): boolean {
    return this.parking.back <= ALMOST;
  }

  get wants(): boolean {
    return !this.spot.mine && !(this.real && this.wears === this.spot.spec);
  }
}

const partyCar = ({ spec, ahead, slot, human }: Spot): PartyCar => ({ ...stageCar(spec), ahead, left: slot.lateral, ai: !human });

const up = new Vector3(), fwd = new Vector3(), side = new Vector3(), basis = new Matrix4(), query = createTrackQuery();
const spin = [0, 0, 0, 0], steer = [0, 0, 0, 0], drop = [0, 0, 0, 0], rate = [0, 0, 0, 0];

/**
 * 대기실의 출발 자리에 선 친구들과 AI의 차(불투명 — 달릴 때의 반투명한 차는 roomRivals.ts). 방에 있는 동안 하나를 두고, 방이 바뀔 때마다 setRoom,
 * 대기실이 보이면 open, 매 프레임 update. 새로 온 차는 뒤에서 굴러와 서고, 서 있던 차가 옮겨 앉거나 나가면 장면을 잠깐 어둡게 한 사이에 바꾼다(shade).
 */
export class RoomCars {
  readonly root = new Group();
  private readonly deps: RoomCarsDeps;
  private readonly lamps = new CarLamps(ROOM_MAX);
  private readonly under = new UnderShade(ROOM_MAX);
  private readonly rehearsal = new Rehearsal();
  private readonly cut = new Cut();
  private readonly stands = new Map<string, Stand>();
  /** 자리 차례(사람, AI). */
  private order: Stand[] = [];
  private place: Place | undefined;
  private room: RoomView | null = null;
  private me = 0;
  private opened = false;
  /** 노면의 출발 칸이 방의 자리에 있다: 대기실을 처음 연 때부터 방을 나갈 때까지(차고 · 레이스에서도). */
  private marked = false;
  private loading = false;
  /** 판으로 떠나는 중이다(depart). 간 만큼 불빛과 밑그늘이 옅어진다. */
  private leaving = false;
  /** 달릴 차가 단단하다(부딪히는 방): 지우지 않고 그 자리에서 바꾼다. */
  private solid = false;
  private gone = 0;
  private still = false;
  private clock = 0;
  private enteredAt = -Infinity;
  private cast: readonly PartyCar[] = [];
  private envMap: Texture | null = null;
  private envLevel = 1;

  constructor(deps: RoomCarsDeps) {
    this.deps = deps;
    this.root.name = 'room-cars';
    this.root.visible = false;
    this.lamps.root.name = this.under.root.name = this.rehearsal.root.name = 'lamps';
    this.root.add(this.under.root, this.lamps.root, this.rehearsal.root);
  }

  /** 장면을 가리는 정도(0 = 그대로 · 1 = 다 어두움). */
  get shade(): number {
    return this.cut.level;
  }

  /** 구도에 담을 차들(자리 차례). 바뀔 때만 새 배열이다. */
  get party(): readonly PartyCar[] {
    return this.cast;
  }

  /** 내 차에서 본 다른 모두의 자리(ahead · left). */
  get around(): PartyCar[] {
    const me = this.mine?.spot;
    return me ? this.order.flatMap(({ spot }) => (spot.mine ? [] : { ...partyCar(spot), ahead: spot.ahead - me.ahead, left: spot.slot.lateral - me.slot.lateral })) : [];
  }

  /** 내 차가 설 자리. 바뀌면 그 프레임에 내 차를 옮긴다(가장 어두운 순간에만 바뀐다). */
  get seat(): GridSlot | null {
    return this.mine?.spot.slot ?? null;
  }

  /** 내 차의 전조등(0~1). */
  get myLight(): number {
    return this.mine ? smoothstep(0, 1, this.mine.light) : 0;
  }

  /** 자리에 있는 차들(이름표 · 반사 프로브가 읽는다). 내 차는 model이 없다. */
  get cars(): readonly Readonly<Pick<Stand, 'spot' | 'model' | 'wears' | 'shown' | 'arrived' | 'changedAt'>>[] {
    return this.order;
  }

  /** 내 차에 비칠 차들(반사 프로브의 대역 상자). */
  get reflected(): ProbeCar[] {
    if (!this.opened) return [];
    return this.order.flatMap(({ shown, model, wears, paint, tint }) => {
      if (!shown || !model?.root.parent || !wears) return [];
      const { length, width } = wears.dims;
      return { matrixWorld: model.root.matrixWorld, length, width, color: tint.setHex(paint ?? stockPaint(wears.id)) };
    });
  }

  /** 처음부터 흐른 시간(초). changedAt과 견준다. */
  get now(): number {
    return this.clock;
  }

  /** 아직 받는 차가 있거나 움직이는 차가 있다(성능 표본에서 뺀다). */
  get busy(): boolean {
    return this.loading || this.cut.busy || this.order.some((s) => s.parking.moving);
  }

  setPlace(place: Place): void {
    this.place = place;
    this.commit();
  }

  /** 움직임 줄이기: 굴러오지 않고 어두운 사이에 서 있다. */
  setReducedMotion(on: boolean): void {
    this.still = on;
    if (on) this.park();
  }

  /** 방이 바뀌었다(null = 방을 나갔다). me = 내 선수 번호. */
  setRoom(room: RoomView | null, me: number): void {
    this.room = room;
    this.me = me;
    if (this.leaving) return; // 떠나고 나서 맞춘다: 카메라가 도는 동안 차가 옮겨 앉거나 사라지지 않게
    if (!this.opened) return this.commit();
    const next = new Map(this.spots().map((s) => [s.key, s]));
    const jumps = this.order.some((s) => {
      if (!s.shown && !s.spot.mine) return false;
      const to = next.get(s.spot.key);
      return !to || to.away || to.ahead !== s.spot.ahead || to.slot.lateral !== s.spot.slot.lateral;
    });
    // 어두워지는 사이에 방이 또 바뀔 수 있다: 그때의 방으로 맞춘다
    if (jumps) this.cut.run(() => this.commit());
    else this.commit();
  }

  /**
   * 대기실이 보인다: 어두워진 사이에 장면을 바꾼다(then = 구도도 그때). 배경이 방의 것이 되고(ready) 친구들의 차가 오기를 조금 기다렸다 밝아진다.
   * sudden = 이미 다른 장면으로 끊겼다(판에서 돌아온 길): 처음부터 어둡게.
   */
  open(then?: () => void, ready: () => boolean = () => true, sudden = false): void {
    this.cut.run(() => {
      this.reveal(true);
      this.commit();
      for (const s of this.order) s.expected = true;
      this.recast();
      then?.();
    }, { until: () => ready() && this.order.every((s) => s.spot.mine || s.spot.away || s.shown || s.tries > 0), atMost: OPEN_WAIT }, sudden);
  }

  /** 다른 화면으로 간다(차고 · 메인). 어두워진 사이에 친구들의 차를 치우고 바로 밝아진다(여는 중이었으면 그 기다림도 그친다). 받는 일은 이어 간다. */
  close(then?: () => void): void {
    this.cut.run(() => {
      this.reveal(false);
      then?.();
    }, { until: () => true, atMost: 0 });
  }

  /** 레이스가 시작됐다: 기다리지 않고 바로 치운다. */
  closeNow(): void {
    this.cut.now(() => this.reveal(false));
    if (this.leaving) {
      this.leaving = false;
      this.gone = 0;
      for (const s of this.order) {
        s.melting = 0;
        s.model?.melt?.(0);
        if (s.shown && s.model) this.root.add(s.model.root); // 넘기느라 뺀 차를 제자리에
      }
      this.commit();
    }
    this.mark();
  }

  /** 모두 이번 판의 출발 자리에 서 있나. 아직 받지 못한 차나 옮길 차가 있으면 아니다. */
  seatedFor({ runners, ai }: Pick<RaceView, 'runners' | 'ai'>): boolean {
    const { place, order } = this;
    if (!place || order.length !== runners.length + ai.length) return false;
    const grid = roomGrid(runners.length, ai.length, place.startS, place.track.length), slots = [...grid.humans, ...grid.ai];
    return order.every(({ spot, shown }, i) => (spot.mine || shown) && (!spot.human || spot.id === runners[i]!.id) && spot.slot.s === slots[i]!.s && spot.slot.lateral === slots[i]!.lateral);
  }

  /** 어두워지거나 움직이는 차가 없고, 떠나며 처음 그릴 것도 다 그려 뒀다. */
  get settled(): boolean {
    return this.quiet && !this.rehearsal.busy;
  }

  private get quiet(): boolean {
    return !this.cut.busy && !this.order.some((s) => s.parking.moving);
  }

  /**
   * 판으로 떠나기 시작한다: 서 있는 차는 그대로 두고 그사이의 방 소식은 미룬다. AI의 차는 달릴 차가 그 자리에서 바로 이어받는다.
   * 친구의 차는 달릴 차가 준비된 때에(departFrame의 covered) 부딪히는 방이면 바로 바꾸고, 통과하는 방이면 반투명한 차가 떠오르는 동안 지운다.
   * 돌려주는 것 = 불투명한 차가 서 있는 친구들(선수 번호). 매 프레임 departFrame, 다 떠나면 closeNow.
   */
  depart(): Set<number> {
    this.leaving = true;
    this.solid = this.room?.config.bump === true;
    for (const { spot, model } of this.order) if (!spot.human && model) this.root.remove(model.root);
    return new Set(this.order.flatMap(({ spot, shown, model }) => (spot.human && !spot.mine && shown && model ? spot.id : [])));
  }

  /** 떠나는 프레임. gone = 떠난 만큼(0~1), covered = 그 친구의 달릴 차가 섰거나 떠오르기 시작했나. */
  departFrame(dt: number, mine: MyCar, gone: number, covered: (id: number) => boolean): void {
    this.gone = gone;
    calmLamps(true, 1 - gone);
    this.order.forEach((s, i) => {
      if (s.spot.human && !s.spot.mine && s.model && covered(s.spot.id)) {
        if (!this.solid) s.model.melt?.(meltedAt((s.melting += dt)));
        if (this.solid || meltedAt(s.melting) === 1) this.root.remove(s.model.root);
      }
      this.draw(s, i, dt, mine);
    });
    this.lamps.update();
    this.under.update();
  }

  apply(conditions: Conditions): void {
    this.lamps.apply(conditions);
  }

  setEnvironment(map: Texture | null, level: number): void {
    this.envMap = map;
    this.envLevel = level;
    for (const s of this.order) if (s.shown) s.model?.setEnvironment(map, level);
  }

  update(dt: number, mine?: MyCar): void {
    this.clock += dt;
    this.cut.update(dt);
    this.pump();
    if (this.opened) this.letIn();
    this.order.forEach((s, i) => {
      s.light = Math.min(1, Math.max(0, s.light + (s.spot.lit ? dt / LIGHT_UP : -dt / LIGHT_DOWN)));
      if (this.opened) this.draw(s, i, dt, mine);
    });
    if (!this.opened) return;
    this.lamps.update();
    this.under.update();
    if (this.quiet || this.shade === 1) this.rehearse();
  }

  dispose(): void {
    this.setRoom(null, 0);
    this.cut.now(() => {
      this.reveal(false);
      this.commit();
    });
    this.lamps.dispose();
    this.under.dispose();
    this.root.removeFromParent();
  }

  private get mine(): Stand | undefined {
    return this.order.find((s) => s.spot.mine);
  }

  private spots(): Spot[] {
    const { room, place } = this;
    return room && place ? spotsOf(room, this.me, place.startS, place.track.length) : [];
  }

  private reveal(on: boolean): void {
    this.opened = this.root.visible = on;
    calmLamps(on);
    if (on) this.marked = true;
    else for (const s of this.order) this.settle(s);
  }

  /** 노면의 출발 칸을 방의 사람 수에 맞춘다. 방이 없으면 혼자 하는 레이스의 칸으로. */
  private mark(): void {
    const { room } = this;
    this.marked = room !== null;
    paintGridBoxes(room && boxesOf(room.seats.length));
  }

  /** 지금의 방대로 자리를 맞춘다. 옮겨 앉는 차가 있으면 어두운 때에만 부른다. */
  private commit(): void {
    const spots = this.spots(), keep = new Set(spots.map((s) => s.key));
    for (const [key, s] of this.stands)
      if (!keep.has(key)) {
        this.stands.delete(key);
        this.hide(s);
        s.model?.dispose();
      }
    this.order = spots.map((spot) => {
      let s = this.stands.get(spot.key);
      if (!s) this.stands.set(spot.key, (s = new Stand(spot)));
      this.reseat(s, spot);
      return s;
    });
    for (let i = this.order.length; i < ROOM_MAX; i++) this.empty(i);
    if (this.marked) this.mark();
    this.recast();
  }

  private reseat(s: Stand, spot: Spot): void {
    const was = s.spot;
    s.spot = spot;
    if (was.ahead !== spot.ahead || was.slot.lateral !== spot.slot.lateral) s.parking.place();
    if (was.ready !== spot.ready) s.changedAt = this.clock;
    if (was.spec !== spot.spec) s.tries = s.retryAt = 0;
    // 바꾼 차를 받는 동안 서 있는 옛 차에는 새 차의 색을 칠하지 않는다
    if (s.model && s.wears === spot.spec && s.paint !== spot.paint) {
      if (s.model.setPaint) {
        s.model.setPaint(spot.paint);
        s.paint = spot.paint;
      } else this.fit(s, this.deps.spare(spot.spec, spot.paint), false);
    }
    if (spot.away) this.hide(s);
    const { track } = this.place!, { base } = s, i = Math.round(spot.slot.s / track.spacing) % track.count;
    const tx = track.tx[i]!, tz = track.tz[i]!, h = Math.hypot(tx, tz) || 1;
    base.fx = tx / h;
    base.fz = tz / h;
    base.x = track.px[i]! + base.fz * spot.slot.lateral;
    base.z = track.pz[i]! - base.fx * spot.slot.lateral;
    base.hint = i;
  }

  private recast(): void {
    const cast = this.order.filter((s) => !s.spot.away && (s.spot.mine || s.shown || s.expected));
    const next = cast.map(({ spot }) => partyCar(spot));
    const same = next.length === this.cast.length && next.every((c, i) => Object.entries(c).every(([k, v]) => this.cast[i]![k as keyof PartyCar] === v));
    if (!same) this.cast = next;
  }

  // ── 받기 ──

  /** 필요한 차를 차례대로 하나씩 받는다(사람, AI). 못 받은 차는 사이를 두고 다시 받고, 그동안 다음 차를 받는다. */
  private pump(): void {
    if (this.loading) return;
    const next = this.order.find((s) => s.wants && this.clock >= s.retryAt);
    if (!next) return;
    this.loading = true;
    const { spec, paint } = next.spot;
    const current = (): boolean => this.stands.get(next.spot.key) === next && next.spot.spec === spec;
    void this.deps
      .load(spec, paint)
      .then(
        (model) => {
          if (!current()) return model.dispose();
          if (next.spot.paint !== paint) model.setPaint?.(next.spot.paint);
          next.tries = 0;
          this.fit(next, model, true);
        },
        (e: unknown) => {
          if (!current()) return;
          if (next.tries === 0) console.warn(`친구 방의 차를 받지 못해 다시 받습니다: ${spec.id}`, e);
          next.retryAt = this.clock + RETRY[Math.min(next.tries, RETRY.length - 1)]!;
          if (++next.tries === SPARE_AFTER) this.fit(next, this.deps.spare(spec, next.spot.paint), false);
        },
      )
      .finally(() => (this.loading = false));
  }

  /** 지금 자리의 차와 색으로 만든 새 모델을 끼운다(real = 받은 모델). 서 있으면(굴러오는 중이어도) 그 자리에서 바뀐다. */
  private fit(s: Stand, model: SceneCar, real: boolean): void {
    const old = s.model;
    s.model = model;
    s.wears = s.spot.spec;
    s.paint = s.spot.paint;
    s.real = real;
    if (!s.shown) return old?.dispose();
    this.root.add(model.root);
    model.setEnvironment(this.envMap, this.envLevel);
    if (!old) return;
    this.root.remove(old.root);
    old.dispose();
    s.changedAt = this.clock;
  }

  // ── 들이고 치우기 ──

  /** 준비된 차를 들인다: 어두우면 바로 세우고, 밝으면 뒤에서 굴러온다. 길이 막혔으면 잠깐 어둡게 한다. */
  private letIn(): void {
    const dark = this.cut.level === 1;
    if (this.cut.pending && !dark) return;
    if (dark) this.park();
    for (const s of this.order) {
      if (s.shown || s.spot.mine || s.spot.away || !s.model) continue;
      if (dark) {
        this.show(s);
        continue;
      }
      if (this.clock - this.enteredAt < ENTER_GAP) return;
      // 더 뒤에 설 차가 굴러오는 중이면 먼저 서게 둔다: 같은 길 위에 나타나 뚫고 앞지른다
      if (this.order.some((o) => o.parking.speed > 0 && o.spot.ahead < s.spot.ahead - 1)) return;
      const others = this.order.filter((o) => o !== s && (o.shown || o.spot.mine) && !o.spot.away);
      const via = this.still ? null : approach({ ahead: s.spot.ahead, lateral: s.spot.slot.lateral }, others.map((o) => ({ ahead: o.spot.ahead, lateral: o.spot.slot.lateral })));
      if (via === null) return this.cut.run(() => undefined);
      this.show(s);
      s.parking.rollIn(via);
      s.light = 0; // 멀리서 나타나는 순간이 튀지 않게 불빛부터 떠오른다
      this.enteredAt = this.clock;
    }
  }

  /**
   * 떠난 뒤 처음 그릴 모습을 미리 그려 둔다: 통과하는 방의 친구 차는 지우는 모습, AI의 차는 달리며 그릴 것 모두(부딪히는 방의 친구 차는 roomRivals가 한다).
   * 그리는 프레임이 멈칫할 수 있어 아무것도 움직이지 않거나 다 어두울 때만.
   */
  private rehearse(): void {
    for (const s of this.order) {
      const { model, spot } = s;
      if (!s.shown || !model || s.rehearsed === model || (spot.human && this.room?.config.bump)) continue;
      s.rehearsed = model;
      if (spot.human) this.rehearsal.add(model.dots?.() ?? [], true);
      else this.rehearsal.addRacer(model);
    }
  }

  private show(s: Stand): void {
    s.shown = true;
    s.light = s.spot.lit ? 1 : 0;
    s.changedAt = this.clock;
    this.root.add(s.model!.root);
    s.model!.setEnvironment(this.envMap, this.envLevel);
    this.recast();
  }

  private hide(s: Stand): void {
    s.shown = s.expected = false;
    s.parking.place();
    if (s.model) this.root.remove(s.model.root);
  }

  /** 굴러오던 차를 모두 자리에 세운다: 어두운 사이에 다른 차가 그 길 위에 설 수 있다. */
  private park(): void {
    for (const s of this.order) s.parking.place();
  }

  /** 보이지 않는 동안에는 받은 차가 모두 이미 서 있는 것으로 친다. */
  private settle(s: Stand): void {
    s.parking.place();
    s.light = s.spot.lit ? 1 : 0;
  }

  // ── 그리기 ──

  private draw(s: Stand, i: number, dt: number, mine: MyCar | undefined): void {
    // 지우는 친구의 차는 불빛과 그늘도 함께 꺼진다
    const left = (1 - this.gone) * (1 - meltedAt(s.melting)), power = smoothstep(0, 1, s.light) * left, { model, wears, parking, base } = s;
    if (s.spot.mine) {
      if (!mine) return this.empty(i);
      mine.model.root.updateWorldMatrix(true, false);
      this.under.set(i, mine.model.root, mine.spec, left);
      return this.lamps.set(i, mine.model.root, headlampOf(mine.spec), power);
    }
    if (!s.shown || !model || !wears) return this.empty(i);
    parking.update(dt);
    if (!s.arrived) s.changedAt = this.clock;
    const x = base.x - base.fx * parking.back + base.fz * parking.aside, z = base.z - base.fz * parking.back - base.fx * parking.aside;
    const { track } = this.place!, ground = track.query(x, track.py[base.hint]!, z, query, base.hint);
    const { root } = model, cos = Math.cos(parking.yaw), sin = Math.sin(parking.yaw);
    root.position.set(x, ground.height, z);
    up.set(ground.nx, ground.ny, ground.nz).normalize();
    fwd.set(base.fx * cos + base.fz * sin, 0, base.fz * cos - base.fx * sin);
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    root.quaternion.setFromRotationMatrix(basis.makeBasis(side.crossVectors(up, fwd), up, fwd));
    root.updateWorldMatrix(true, false);
    model.body.rotation.set(parking.dive, 0, 0);
    spin.fill(parking.spin);
    steer[0] = steer[1] = parking.steer;
    rate.fill(parking.speed / wears.dims.wheelRadius);
    model.updateWheels(spin, steer, drop, rate);
    model.setLights({ headlights: power, brake: parking.brake, reverse: 0, drl: power });
    this.under.set(i, root, wears, left);
    this.lamps.set(i, root, headlampOf(wears), power);
  }

  private empty(i: number): void {
    this.lamps.clear(i);
    this.under.clear(i);
  }
}
