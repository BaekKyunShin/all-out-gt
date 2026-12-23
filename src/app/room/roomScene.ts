import { Vector3, type Camera, type Texture } from 'three';
import type { Conditions } from '../../data/conditions';
import type { RaceView, RoomView } from '../../online/room/protocol';
import type { GridSlot } from '../../sim/race/roomGrid';
import type { CarTags, TagCar } from '../../ui/online/carTags';
import { stageFor, type MenuStage, type StageView } from '../menuStage';
import { RoomCars, type MyCar, type RoomCarsDeps } from './roomCars';
import { BOX_FRONT, BOX_WIDTH } from './roomSpots';
import type { Lobby } from './raceStart';
import { listEdge, rowsBehind } from './roomShot';

export interface RoomSceneDeps extends RoomCarsDeps {
  readonly stage: MenuStage;
  /** 내 차를 이 자리로 옮긴다(가장 어두운 순간에만 부른다). */
  readonly sit: (slot: GridSlot) => void;
  readonly tags: Pick<CarTags, 'setVisible' | 'update'>;
  /** 배경이 방의 트랙 · 시간대 · 날씨로 다 바뀌었나. 바뀔 때까지 대기실은 (잠깐) 어두운 채로 기다린다. */
  readonly ready?: () => boolean;
  /** 달릴 때의 반투명한 차도 다 그려 뒀나(RoomRivals.rehearsing). 떠날 때만 본다 — 대기실은 이것을 기다리지 않고 밝아진다. */
  readonly rehearsed?: () => boolean;
}

/** 방에 있는 동안 그 메뉴 화면의 배경: 출발 자리에 모두 함께(대기실 · 방의 레이스 설정) · 내 차만(차고) · null이면 지금 그대로(구도가 없는 화면). */
export function viewOf(screen: string): 'together' | 'alone' | null {
  if (screen === 'room' || screen === 'setup') return 'together';
  return stageFor(screen) ? 'alone' : null;
}

const corner = new Vector3();

/**
 * 친구 방의 메뉴 배경: 출발 자리의 차(RoomCars) · 카메라 구도(MenuStage) · 이름표를 한데 맞춘다. 방이 바뀌면 setRoom, 메뉴 화면이 바뀌면 show,
 * 메뉴 프레임마다 frame(내 차를 놓은 뒤, 구도를 풀기 전)과 label(카메라를 놓은 뒤). 장면을 shade만큼 어둡게 그린다.
 */
export class RoomScene {
  readonly cars: RoomCars;
  private readonly deps: RoomSceneDeps;
  private view: 'together' | 'alone' | null = null;
  private screen = '';
  private inRoom = false;
  /** 방의 장면을 치우러 어두워지는 중이다. 가장 어두운 순간에 lands의 구도가 된다(그사이 화면이 또 바뀌면 마지막 화면). */
  private closing = false;
  private lands: StageView = 'main';
  private left: (() => void) | undefined;
  /** 내 차의 자리를 방이 정한다: 대기실이 처음 어두워진 때부터 방을 치우거나 판이 시작될 때까지. */
  private seated = false;
  /** 판이 시작돼 장면을 놓았다: 다시 보일 때는 달리던 장면에서 곧바로 오는 길이다. */
  private away = false;
  /** 판으로 떠나는 중이다(depart): 장면은 아직 보이지만 메뉴의 것이 아니다. */
  private leaving = false;
  /** 내 차가 앉은 자리. held = 대기실이 아닌 화면(차고)이라, 사람이 드나들어 방의 자리가 바뀌어도 여기를 지킨다. */
  private seat: GridSlot | null = null;
  private held = false;
  /** 자리를 벗어났다(resit): 앉은 자리에 다시 앉힌다. */
  private up = false;
  /** 짧게 어두워지며 판으로 떠나는 중이다(leaveSoon): 달리러 나간 차를 뺀 구도로 바꾸지 않는다. */
  private parting = false;
  private party: RoomCars['party'] = [];
  private humans = 0;

  constructor(deps: RoomSceneDeps) {
    this.deps = deps;
    this.cars = new RoomCars(deps);
  }

  get shade(): number {
    return this.cars.shade;
  }

  /** 방에 있다(어느 화면이든). */
  get joined(): boolean {
    return this.inRoom;
  }

  /** 내 차의 전조등(0~1): 대기실이 보이는 동안은 준비했는지를 말한다. 다른 화면이면 null(시간대를 따른다). */
  get myLight(): number | null {
    return this.cars.root.visible ? this.cars.myLight : null;
  }

  /** 방의 장면을 보이거나 치우는 중이다. */
  get active(): boolean {
    return !this.leaving && (this.view !== null || this.closing);
  }

  /** 방이 바뀌었다. null = 방을 나갔다(left = 장면을 다 치운 가장 어두운 순간에 할 일: 혼자 하는 그리드로 되돌리기). */
  setRoom(room: RoomView | null, me: number, left?: () => void): void {
    this.inRoom = room !== null;
    if (!room) this.away = this.parting = false; // 판 도중에 빠졌으면 다음 방은 메뉴에서 들어간다
    this.humans = room?.seats.length ?? this.humans;
    if (room) {
      this.left = undefined;
      this.cars.setRoom(room, me);
    } else if (this.active) this.left = left ?? (() => undefined);
    else {
      this.cars.setRoom(null, me);
      this.seated = false;
      left?.();
    }
  }

  /**
   * 메뉴 화면이 바뀌었다. 방의 장면이 맡았으면 true — 아니면 부른 쪽이 하던 대로 구도를 바꾼다.
   * covered = 장면이 지금 다 가려져 있다(첫 화면을 열기 전): 서서히 어두워지지 않고 처음부터 어둡게 시작한다.
   */
  show(screen: string, covered = false): boolean {
    this.screen = screen;
    if (!this.inRoom && !this.active) return false;
    const { stage } = this.deps, was = this.view, to = stageFor(screen);
    if (this.inRoom && viewOf(screen) === 'together') {
      this.view = 'together';
      if (was === 'together') return true;
      this.cars.open(() => {
        this.seated = true;
        this.held = false;
        stage.setScreen('room', true);
      }, this.deps.ready, this.away || covered);
      this.away = false;
      return true;
    }
    if (!to) return true;
    this.view = this.inRoom ? 'alone' : null;
    this.lands = to;
    if (this.inRoom && was === 'alone' && !this.closing) stage.setScreen(to);
    else if (was !== this.view) this.clear();
    return true;
  }

  /** 어두워진 사이에 친구들의 차를 치운다. 방을 나갔으면 방의 자리도. */
  private clear(): void {
    this.closing = true;
    this.cars.close(() => {
      this.closing = false;
      this.held = this.inRoom;
      // 그사이 다시 들어갔으면 새 방을 지우지 않는다
      if (!this.inRoom) {
        this.cars.setRoom(null, 0);
        this.seat = null;
        this.seated = false;
        this.left?.();
      }
      this.deps.stage.setScreen(this.lands, true);
    });
  }

  /** 트랙이 바뀌었다: 옛 트랙의 자리를 잊는다. */
  setPlace(place: Parameters<RoomCars['setPlace']>[0]): void {
    this.seat = null;
    this.cars.setPlace(place);
  }

  apply(conditions: Conditions): void {
    this.cars.apply(conditions);
  }

  setEnvironment(map: Texture | null, level: number): void {
    this.cars.setEnvironment(map, level);
  }

  /** 메뉴 프레임: 내 차를 놓은 뒤, 구도를 풀기 전에. */
  frame(dt: number, mine: MyCar): void {
    this.cars.update(dt, mine);
    if (!this.seated || this.parting) return;
    const { party } = this.cars, was = this.seat, seat = (this.held && was) || this.cars.seat;
    const moved = seat !== null && (this.up || seat.s !== was?.s || seat.lateral !== was.lateral);
    if (moved) {
      this.up = false;
      this.deps.sit((this.seat = seat));
    }
    if (!seat || (!moved && party === this.party)) return;
    this.party = party;
    const { ahead } = this.cars.cars.find((c) => c.spot.mine)!.spot;
    this.deps.stage.setParty(party, { ahead, left: seat.lateral }, moved || this.shade === 1);
  }

  /** 이름표: 카메라를 놓은 뒤에. width · height = 창(CSS px). veil = 다른 가림막이 장면을 가린 정도(첫 화면 열기). */
  label(camera: Camera, width: number, height: number, mine?: MyCar, veil = 0): void {
    const { tags } = this.deps, on = this.view === 'together' && this.screen !== 'setup' && this.cars.root.visible;
    tags.setVisible(on);
    if (!on) return;
    const cars: TagCar[] = [];
    for (const { spot, model, wears, shown, arrived, changedAt } of this.cars.cars) {
      const root = (spot.mine ? mine?.model : model)?.root;
      if (!root || spot.away) continue;
      const { dims, weightFront } = (spot.mine ? mine?.spec : wears) ?? spot.spec;
      const { length, width: w, height: h, wheelbase } = dims, mid = (0.5 - weightFront) * wheelbase;
      const see = (x: number, y: number, z: number): Vector3 => corner.set(x, y, z).applyMatrix4(root.matrixWorld).project(camera);
      let x0 = Infinity, x1 = -Infinity, roof = Infinity, floor = -Infinity;
      for (let k = 0; k < 8; k++) {
        see(k & 1 ? w / 2 : -w / 2, k & 2 ? h : 0, mid + (k & 4 ? length / 2 : -length / 2));
        x0 = Math.min(x0, corner.x);
        x1 = Math.max(x1, corner.x);
        roof = Math.min(roof, -corner.y);
      }
      // 앞 범퍼 아래의 이름은 노면에 그려진 칸의 앞 선보다 더 아래에 선다
      for (const side of [-1, 1]) floor = Math.max(floor, -see((side * BOX_WIDTH) / 2, 0, BOX_FRONT).y);
      const depth = -corner.set(0, 0, 0).applyMatrix4(root.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z;
      const { key, human, name, host, ready, ahead } = spot;
      cars.push({ key, human, name, mine: spot.mine, host, ready, ahead, shown, arrived, changedAt, x: (x0 + x1 + 2) / 4, half: (x1 - x0) / 4, roof: (roof + 1) / 2, floor: (floor + 1) / 2, depth });
    }
    tags.update({ cars, humans: this.humans, rows: rowsBehind(this.cars.party), now: this.cars.now, width, height, left: listEdge(width, height) * width, shade: Math.max(this.shade, veil) });
  }

  /** 내 차가 자리를 벗어났다(차를 바꾸면 Game이 혼자 하는 그리드에 다시 세운다): 다음 프레임에 다시 앉힌다. */
  resit(): void {
    this.up = true;
  }

  /** 이 판이 시작된 순간의 대기실: 카메라가 돌며 떠날 수 있는지 가린다(raceStart.ts turnsIn). */
  departure(race: RaceView): Pick<Lobby, 'shown' | 'settled' | 'seated'> {
    return {
      shown: this.view === 'together' && this.seated && this.cars.root.visible,
      settled: this.cars.settled && (this.deps.ready?.() ?? true) && (this.deps.rehearsed?.() ?? true),
      seated: this.cars.seatedFor(race),
    };
  }

  /** 카메라가 도는 동안 서 있던 차를 한꺼번에 달릴 차에 넘기며 떠난다(RoomCars.depart). 다 돌면 leaveNow. */
  depart(): Set<number> {
    this.leaving = true;
    return this.cars.depart();
  }

  departFrame(dt: number, mine: MyCar, gone: number, covered: (id: number) => boolean): void {
    this.cars.departFrame(dt, mine, gone, covered);
  }

  /** 카메라를 돌리지 않고 짧게 어두워진 사이에 떠난다: 그때(leaveNow)까지 지금 구도로 둔다. */
  leaveSoon(): void {
    this.parting = true;
  }

  /** 판이 시작됐다: 기다리지 않고 바로 치운다. */
  leaveNow(): void {
    this.away = this.inRoom;
    this.leaving = false;
    this.view = null;
    this.seat = null;
    this.held = this.up = this.parting = false;
    this.party = [];
    this.cars.closeNow();
    this.seated = false;
    this.deps.tags.setVisible(false);
  }

  dispose(): void {
    this.leaveNow();
    this.cars.dispose();
  }
}
