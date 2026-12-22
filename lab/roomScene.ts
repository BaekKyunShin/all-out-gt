import '../src/main';
import type { Object3D, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { openSide, type MenuStage } from '../src/app/menuStage';
import { RoomScene } from '../src/app/room/roomScene';
import { sceneCar } from '../src/app/room/sceneCar';
import { CARS } from '../src/data/cars';
import type { Conditions, TimeOfDay, Weather } from '../src/data/conditions';
import type { RoomView, SeatView } from '../src/online/room/protocol';
import { buildCar } from '../src/render/car/buildCar';
import type { CarView } from '../src/render/car/carView';
import type { GridSlot } from '../src/sim/race/roomGrid';
import type { Track } from '../src/sim/track/track';
import type { Vehicle } from '../src/sim/vehicle/vehicle';
import { SceneVeil } from '../src/ui/sceneVeil';
import { CarTags } from '../src/ui/online/carTags';
import { EVERYONE } from './roomRacers';

/**
 * 친구 방 대기실의 장면을 실제 게임 위에서 본다(/lab/roomScene.html — 개발 서버). 서버 없이 가짜 방을 넣고 바꿔 본다.
 *   people=1~8 · bots=0~7 · me=0~7(내 차례) · ready=110…(차례대로 준비, 방장은 늘 켜짐) · time=day|sunset|night · sky=clear|rain|fog|snow
 *   course=coast|city · ui=<lab/room.html의 상태>(확정 시안의 화면을 위에 겹친다) · bar=0(단추 숨김) · quality= · drs=0
 * 스크립트는 window.__room: set({...}) · ui(상태) · settled()(차가 모두 서고 움직임이 멎었나) · scene · game.
 */
interface GameLike {
  scene: Scene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  stage: MenuStage;
  track: Track;
  def: { startS: number };
  conditions: Conditions;
  vehicle: Vehicle;
  carView: CarView;
  mode: string;
  reveal?: unknown;
  stageRivals: boolean;
  stageRoom: ReturnType<typeof openSide>;
  probe: { ready: boolean; texture: never };
  pipeline: { render(dt: number): void; setFocus(start: number, range: number, strength: number): void };
  menuFrame(dt: number, draw?: boolean): void;
  savePrev(): void;
  startRace(...a: unknown[]): void;
  setTrack(id: string): void;
  setConditions(t: TimeOfDay, w: Weather): void;
  setMenuStage(screen: string): void;
  previewCar(id: string, paint?: number): void;
  precompile(root: Object3D): Promise<void>;
}
interface Setup {
  people: number;
  bots: number;
  me: number;
  ready: string;
  time: TimeOfDay;
  sky: Weather;
  course: string;
  screen: string;
  /** 나간 사람들의 차례(EVERYONE). */
  gone: number[];
  /** 자리마다 바꿔 끼울 차 id. */
  swap: Record<number, string>;
}

const params = new URLSearchParams(location.search);
const setup: Setup = {
  people: Number(params.get('people') ?? 3), bots: Number(params.get('bots') ?? 0), me: Number(params.get('me') ?? 0), ready: params.get('ready') ?? '11111111',
  time: (params.get('time') ?? 'sunset') as TimeOfDay, sky: (params.get('sky') ?? 'clear') as Weather, course: params.get('course') ?? 'coast', screen: 'room', gone: [], swap: {},
};

function roomOf(s: Setup): RoomView {
  const seats = EVERYONE.slice(0, s.people).flatMap((r, i): SeatView[] => {
    if (s.gone.includes(i)) return [];
    const carId = s.swap[i] ?? r.carId;
    return [{ id: i + 1, nick: r.nick, slot: i, carId, paint: r.paint ?? null, carClass: CARS.find((c) => c.id === carId)!.carClass, wins: 0, ready: s.ready[i] === '1' && i > 0, away: null, pct: null, lost: false, build: 'lab' }];
  });
  return {
    code: '482913', hostId: seats[0]!.id, phase: 'lobby', raceNo: 0, config: { trackId: s.course, laps: 2, timeOfDay: s.time, weather: s.sky, classes: null },
    seats, grid: seats.map((x) => x.id), ai: Array.from({ length: s.bots }, (_, i) => i), race: null, results: null,
  };
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function start(): Promise<void> {
  const of = window as unknown as { __apexGame?: GameLike; __room?: unknown };
  while (!of.__apexGame || of.__apexGame.mode !== 'menu' || of.__apexGame.reveal) await wait(100);
  const g = of.__apexGame, canvas = g.renderer.domElement;
  document.querySelector<HTMLElement>('#ui-root')!.style.display = 'none';
  const veil = new SceneVeil(canvas), tags = new CarTags(document.querySelector('#app')!);
  const sit = (slot: GridSlot): void => {
    g.vehicle.placeAt(g.track, slot.s, slot.lateral);
    g.savePrev();
    const i = Math.round(slot.s / g.track.spacing) % g.track.count;
    g.stageRoom = openSide(slot.lateral, g.track.wallLeft[i]!, g.track.wallRight[i]!);
    g.stage.setRoom(g.stageRoom);
    g.carView.update(g.vehicle, { x: g.vehicle.x, y: g.vehicle.y, z: g.vehicle.z, yaw: g.vehicle.yaw }, 1);
  };
  const scene = new RoomScene({ stage: g.stage, sit, tags, load: sceneCar(g.renderer, (root) => g.precompile(root)), spare: (spec, paint) => buildCar(spec, paint ?? undefined) });
  g.scene.add(scene.cars.root);
  const spec = (): (typeof CARS)[number] => CARS.find((c) => c.id === (setup.swap[setup.me] ?? EVERYONE[setup.me]!.carId))!;
  const mine = () => ({ model: g.carView.model, spec: spec() });

  const frame = g.menuFrame.bind(g), render = g.pipeline.render.bind(g.pipeline);
  g.menuFrame = (dt, draw) => {
    g.stageRivals = false;
    scene.frame(dt, mine());
    frame(dt, draw);
  };
  g.pipeline.render = (dt) => {
    g.stageRivals = false;
    const f = g.stage.focus();
    g.pipeline.setFocus(f.start, f.range, f.strength);
    g.carView.model.setLights({ headlights: scene.cars.myLight, brake: 0, reverse: 0, drl: scene.cars.myLight });
    scene.setEnvironment(g.probe.ready ? g.probe.texture : null, g.scene.environmentIntensity);
    scene.label(g.camera, innerWidth, innerHeight, mine());
    veil.set(scene.shade);
    render(dt);
  };
  // 차를 바꾸거나 그리드를 새로 고치면 게임이 내 차를 혼자 하는 그리드에 다시 세운다
  const race = g.startRace.bind(g);
  g.startRace = (...a) => {
    race(...a);
    scene.resit();
  };
  let applied = '';
  const set = (more: Partial<Setup> = {}): void => {
    Object.assign(setup, more);
    const look = `${setup.course}|${setup.time}|${setup.sky}`;
    if (look !== applied) {
      if (applied.split('|')[0] !== setup.course) g.setTrack(setup.course);
      applied = look;
      g.setConditions(setup.time, setup.sky);
      scene.apply(g.conditions);
      scene.cars.setPlace({ track: g.track, startS: g.def.startS });
    }
    g.previewCar(spec().id, EVERYONE[setup.me]!.paint);
    scene.setRoom(roomOf(setup), setup.me + 1);
    scene.show(setup.screen);
  };
  const settled = (): boolean => scene.shade === 0 && !scene.cars.busy && !g.stage.moving && scene.cars.cars.every((c) => c.spot.mine || c.shown);
  of.__room = { set, settled, scene, game: g, setup, ui: overlay };
  set();
  if (params.has('ui')) overlay(params.get('ui')!);
  if (params.get('bar') !== '0') bar(set);
}

/** 확정 시안의 화면(목록 · 채팅 · 단추)을 배경판 없이 위에 겹친다. 빈 글이면 걷는다. */
function overlay(state: string): void {
  document.querySelector('iframe')?.remove();
  if (!state) return;
  const el = document.createElement('iframe');
  el.src = `/lab/room.html?state=${state}`;
  el.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;background:none';
  el.onload = () => {
    const css = el.contentDocument!.createElement('style');
    css.textContent = 'html,body,#app{background:none!important}#lab-plate,.rm-tags{display:none!important}';
    el.contentDocument!.head.append(css);
  };
  document.body.append(el);
}

function bar(set: (more: Partial<Setup>) => void): void {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:12px;bottom:12px;display:flex;gap:6px;flex-wrap:wrap;max-width:420px;z-index:9';
  const add = (label: string, run: () => void): void => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = run;
    el.append(b);
  };
  const clamp = (v: number, max: number, min = 0): number => Math.min(max, Math.max(min, v));
  add('사람 +', () => set({ people: clamp(setup.people + 1, 8), gone: [] }));
  add('사람 −', () => set({ people: clamp(setup.people - 1, 8, 1) }));
  add('방장 나감', () => set({ gone: [...setup.gone, setup.gone.length], me: Math.max(setup.me, setup.gone.length + 1) }));
  add('AI +', () => set({ bots: clamp(setup.bots + 1, 8 - setup.people) }));
  add('AI −', () => set({ bots: clamp(setup.bots - 1, 7) }));
  add('둘째 준비', () => set({ ready: setup.ready[1] === '1' ? '10000000' : '11111111' }));
  add('둘째 차 바꾸기', () => set({ swap: { ...setup.swap, 1: CARS[Math.floor(Math.random() * CARS.length)]!.id } }));
  add('차고', () => set({ screen: setup.screen === 'room' ? 'garage' : 'room' }));
  add('시간대', () => set({ time: ({ day: 'sunset', sunset: 'night', night: 'day' } as const)[setup.time] }));
  add('날씨', () => set({ sky: ({ clear: 'rain', rain: 'fog', fog: 'snow', snow: 'clear' } as const)[setup.sky] }));
  document.body.append(el);
}

void start();
