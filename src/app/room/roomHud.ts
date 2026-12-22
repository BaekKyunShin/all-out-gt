import { Vector3, type Object3D, type PerspectiveCamera } from 'three';
import type { RoomClient } from '../../online/room/client';
import type { CarSpec } from '../../sim/vehicle/types';
import { tagRise } from '../../ui/hud/tagLayout';
import type { RoomHudState, RoomRacer, ScreenBox } from '../../ui/hud/types';
import { friendPaint } from './friendPaint';
import type { RoomRival } from './roomRivals';
import type { RoomSession } from './roomSession';

/** 이번 프레임에 그린 장면. 같은 객체를 고쳐 써도 된다. */
export interface RoomScene {
  /** 친구 차(RoomRivals.cars). */
  cars: readonly RoomRival[];
  camera: PerspectiveCamera;
  /** HUD의 크기(px). */
  view: { w: number; h: number };
  /** 내 차 모델의 뿌리와 방향 · 크기. */
  me: { root: Object3D; yaw: number; dims: Pick<CarSpec['dims'], 'length' | 'width' | 'height'> };
  /** 내 차가 화면에 보이나(후드 시점이면 아니다). */
  shown: boolean;
}

/** 방 판과 장면을 주행 화면(Hud.update의 room)의 값으로 옮긴다. 판마다 하나를 만들고 매 프레임 값만 고친다(새로 만드는 것이 없다). */
export class RoomHud {
  readonly state: RoomHudState;
  private readonly session: RoomSession;
  private readonly client: Pick<RoomClient, 'state'>;
  private readonly racers: readonly RoomRacer[];
  private readonly box: ScreenBox = { l: 0, r: 0, t: 0, b: 0 };
  private readonly p = new Vector3();
  private readonly look = new Vector3();

  constructor(session: RoomSession, client: Pick<RoomClient, 'state'>) {
    this.session = session;
    this.client = client;
    this.racers = session.runners.map((r): RoomRacer => ({
      id: r.id, name: r.nick, color: friendPaint(r).mark, rank: 0, gapMs: undefined, state: undefined,
      x: 0, z: 0, yaw: 0, tagX: 0, tagY: 0, distance: Infinity, forward: 0,
    }));
    this.state = { racers: this.racers, me: session.me, order: session.order.order, car: undefined, grid: true, offline: false };
  }

  /** 판(RoomSession.update)과 친구 차(RoomRivals.update)를 놓고 카메라까지 정한 뒤에 부른다. */
  update({ cars, camera, view, me, shown }: RoomScene): RoomHudState {
    const { state, racers, look, p, session: { runners, order, race, status } } = this;
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i]!, { ms, gone } = runners[i]!;
      r.rank = order.rankOf(i);
      r.gapMs = order.apartMs(i);
      r.state = ms !== null ? 'done' : gone;
    }
    const mine = racers[state.me]!, { x, z } = me.root.position;
    mine.x = x;
    mine.z = z;
    mine.yaw = me.yaw;
    camera.getWorldDirection(look);
    for (const { runner, pose, spec, body, fade, distance } of cars) {
      const r = racers[runner]!, up = spec.dims.height + tagRise(distance);
      r.x = pose.x;
      r.z = pose.z;
      r.yaw = pose.yaw;
      r.forward = (pose.x - x) * look.x + (pose.z - z) * look.z;
      p.set(pose.x + pose.nx * up, pose.y + pose.ny * up, pose.z + pose.nz * up).project(camera);
      r.tagX = ((p.x + 1) / 2) * view.w;
      r.tagY = ((1 - p.y) / 2) * view.h;
      const seen = body.root?.visible === true && fade > 0 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1;
      r.distance = seen ? distance : Infinity;
    }
    state.order = order.order;
    state.car = shown ? this.boxOf(me, camera, view) : undefined;
    state.grid = race.phase === 'countdown' && status === 'driving';
    state.offline = this.client.state().link.at !== 'on';
    return state;
  }

  /** 차를 담은 상자의 여덟 꼭짓점이 화면에서 차지하는 네모. */
  private boxOf({ root, dims }: RoomScene['me'], camera: PerspectiveCamera, view: RoomScene['view']): ScreenBox {
    const { box, p } = this;
    root.updateWorldMatrix(false, false);
    box.l = box.t = Infinity;
    box.r = box.b = -Infinity;
    for (let k = 0; k < 8; k++) {
      p.set((k & 1 ? 0.5 : -0.5) * dims.width, k & 2 ? dims.height : 0, (k & 4 ? 0.5 : -0.5) * dims.length);
      p.applyMatrix4(root.matrixWorld).project(camera);
      const x = ((p.x + 1) / 2) * view.w, y = ((1 - p.y) / 2) * view.h;
      box.l = Math.min(box.l, x);
      box.r = Math.max(box.r, x);
      box.t = Math.min(box.t, y);
      box.b = Math.max(box.b, y);
    }
    return box;
  }
}
