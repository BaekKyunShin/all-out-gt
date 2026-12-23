import { CircleGeometry, Mesh, MeshPhysicalMaterial, PerspectiveCamera, Scene, Timer, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import '../src/ui/styles/fonts';
import { CARS } from '../src/data/cars';
import { resolveConditions, type TimeOfDay, type Weather } from '../src/data/conditions';
import { createGhostPose } from '../src/sim/race/ghostPlayback';
import { RenderPipeline } from '../src/render/core/pipeline';
import { qualitySettings } from '../src/render/core/quality';
import type { CarModel } from '../src/render/car/buildCar';
import { CAR_MODEL_FITS } from '../src/render/car/carModels';
import { GhostCar } from '../src/render/car/ghostCar';
import { loadModelCar } from '../src/render/car/modelCar';
import { Environment } from '../src/render/env/environment';
import { GhostFleet, type FleetSample, type FleetShow } from './ghostFleet';

/**
 * 반투명한 차(기록 도전) 실험실: 보통 차(왼쪽)와 반투명한 차(오른쪽)를 나란히 놓고 본다(실제 렌더 파이프라인).
 * URL: ?car=<id>&tod=day|sunset|night&weather=clear|rain|fog|snow&view=3q|front|side|rear|chase|far|behind|near&brake&lights
 *      &paint=ffffff(보통 차 색, 기본 2366c4 파랑) &quality=low
 *      &n=7(친구 방 실험: 서로 다른 차 n대를 더 세운다, &layout=pack|grid) — 비용은 __ghost.measure([{ kind: 'ghost', count: 7 }, …])
 * 키: [ ] 차 변경, 1 낮 2 노을 3 밤, B 브레이크, L 전조등.
 * 스크린샷 스크립트는 window.__ghost로 조작한다(set({ view, tod, weather, brake, lights }), 자유 시점 look({ cam, target, ghostZ }),
 * 유니폼 시안은 __ghost.ghost) — 모델이 다 오면 documentElement.dataset.ready = '1'.
 */
const params = new URLSearchParams(location.search);
const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const info = document.querySelector<HTMLDivElement>('#info')!;
const scene = new Scene();
const camera = new PerspectiveCamera(32, 1, 0.1, 9000);
const quality = qualitySettings((params.get('quality') as 'low' | 'medium' | 'high') ?? 'high');
const pipeline = new RenderPipeline(canvas, scene, camera, quality, { preserveDrawingBuffer: true });
const renderer = pipeline.renderer;
const env = new Environment(scene, renderer, quality);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.495;

const floor = new Mesh(new CircleGeometry(60, 64), new MeshPhysicalMaterial({ color: 0x2a2c30, roughness: 0.6, metalness: 0 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

/** 보통 차는 왼쪽(+x), 반투명한 차는 오른쪽(−x). 'chase'는 반투명한 차를 앞으로 보낸다. */
const SIDE = 1.35;
let tod: TimeOfDay = (params.get('tod') as TimeOfDay) ?? 'day';
let weather: Weather = (params.get('weather') as Weather) ?? 'clear';
let brake = params.has('brake');
let lights = params.has('lights') || tod === 'night';
let view = params.get('view') ?? '3q';
let index = Math.max(0, CARS.findIndex((c) => c.id === (params.get('car') ?? 'mazda-rx7')));
const paint = parseInt(params.get('paint') ?? '2366c4', 16);
let solid: CarModel | undefined;
const ghost = new GhostCar(scene);
const pose = createGhostPose();
const fleetSize = Math.min(12, Math.max(0, Number(params.get('n')) || 0));
const fleet = new GhostFleet();
fleet.layout = params.get('layout') === 'grid' ? 'grid' : 'pack';
let loading: Promise<void> = Promise.resolve();
const fleetLoad = fleet.load(scene, fleetSize).then(() => {
  fleet.show = { kind: 'ghost', count: fleetSize };
  applyConditions();
});

function applyConditions(): void {
  const c = resolveConditions(tod, weather);
  env.apply(c, pipeline);
  ghost.apply(c);
  fleet.apply(c);
}

function setCar(i: number): Promise<void> {
  index = (i + CARS.length) % CARS.length;
  const car = CARS[index]!;
  document.documentElement.dataset.ready = '0';
  if (solid) {
    scene.remove(solid.root);
    solid.dispose();
    solid = undefined;
  }
  const fit = CAR_MODEL_FITS[car.id];
  const solidLoad = fit
    ? loadModelCar(car, fit, paint).then((m) => {
        solid = m;
        m.root.position.set(SIDE, 0, 0);
        scene.add(m.root);
      })
    : Promise.resolve();
  loading = Promise.all([solidLoad, ghost.show(car, false), fleetLoad]).then(() => {
    document.documentElement.dataset.ready = '1';
  });
  return loading;
}

const VIEWS: Record<string, { cam: [number, number, number]; target: [number, number, number]; ghostZ: number }> = {
  '3q': { cam: [6.2, 1.7, 8.4], target: [0, 0.6, 0], ghostZ: 0 },
  front: { cam: [0, 1.1, 11], target: [0, 0.6, 0], ghostZ: 0 },
  // 반투명한 차 쪽 옆(그 뒤로 보통 차가 비친다)
  side: { cam: [-11, 1.2, 0.5], target: [0, 0.6, 0], ghostZ: 0 },
  rear: { cam: [-5.2, 1.8, -8.2], target: [0, 0.6, 0], ghostZ: 0 },
  // 게임 추격 시점: 보통 차 뒤에서, 반투명한 차는 9m 앞 오른쪽 차선.
  chase: { cam: [SIDE, 2.05, -6.6], target: [0.4, 1.0, 6], ghostZ: 9 },
  // 같은 추격 시점에서 반투명한 차가 카메라에서 약 30m 앞(밤·안개에서 윤곽·미등이 보이는지).
  far: { cam: [SIDE, 2.05, -6.6], target: [0, 1.0, 30], ghostZ: 24 },
  // 반투명한 차 바로 뒤 7m(디테일 확인)
  behind: { cam: [-SIDE + 0.8, 1.5, -7], target: [-SIDE, 0.6, 0], ghostZ: 0 },
  // 카메라 가까이(약 4m — 흐려지는 중)
  near: { cam: [-1.2, 1.4, -3.6], target: [-SIDE, 0.6, 0], ghostZ: 0 },
};

function setView(v: string): void {
  view = VIEWS[v] ? v : '3q';
  const s = VIEWS[view]!;
  camera.position.set(...s.cam);
  controls.target.set(...s.target);
  controls.update();
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'BracketRight') void setCar(index + 1);
  if (e.code === 'BracketLeft') void setCar(index - 1);
  if (e.code === 'Digit1') tod = 'day';
  if (e.code === 'Digit2') tod = 'sunset';
  if (e.code === 'Digit3') tod = 'night';
  if (e.code.startsWith('Digit')) {
    lights = tod === 'night';
    applyConditions();
  }
  if (e.code === 'KeyB') brake = !brake;
  if (e.code === 'KeyL') lights = !lights;
});

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  pipeline.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

/** 자유 시점(look)이 있으면 VIEWS 대신 쓴다: 반투명한 차의 앞뒤 자리(ghostZ)도 같이. */
let freeGhostZ: number | undefined;

(window as unknown as { __ghost: unknown }).__ghost = {
  ghost,
  /** 시점을 직접 놓는다(cam·target은 [x, y, z], ghostZ는 반투명한 차의 앞뒤 자리 — 오른쪽 차선 x = −SIDE). */
  look(o: { cam: [number, number, number]; target: [number, number, number]; ghostZ?: number }): void {
    camera.position.set(...o.cam);
    controls.target.set(...o.target);
    controls.update();
    freeGhostZ = o.ghostZ;
  },
  async set(o: { view?: string; tod?: TimeOfDay; weather?: Weather; brake?: boolean; lights?: boolean; car?: string }): Promise<void> {
    if (o.tod) tod = o.tod;
    if (o.weather) weather = o.weather;
    if (o.tod || o.weather) applyConditions();
    if (o.brake !== undefined) brake = o.brake;
    lights = o.lights ?? tod === 'night';
    if (o.view) {
      freeGhostZ = undefined;
      setView(o.view);
    }
    if (o.car && o.car !== CARS[index]!.id) await setCar(CARS.findIndex((c) => c.id === o.car));
    await loading;
  },
  fleet,
  /** 무리를 번갈아 보이며 프레임 비용을 잰다(직렬 — ghostFleet.ts). 재는 동안 화면 고리는 쉰다. */
  async measure(shows: FleetShow[], rounds?: number): Promise<FleetSample[]> {
    await loading;
    const before = fleet.show;
    renderer.setAnimationLoop(null);
    const out = await fleet.measure(renderer, () => draw(1 / 60), shows, rounds);
    fleet.show = before;
    renderer.setAnimationLoop(loop);
    return out;
  },
};

void setCar(index);
applyConditions();
resize();
setView(view);
const timer = new Timer();
timer.connect(document);
const focus = new Vector3();
function draw(dt: number): void {
  controls.update(dt);
  solid?.setLights({ headlights: lights ? 1 : 0, brake: brake ? 1 : 0, reverse: 0, drl: 1 });
  pose.x = -SIDE;
  pose.z = freeGhostZ ?? VIEWS[view]!.ghostZ;
  pose.brake = brake;
  ghost.headlights = lights ? 1 : 0;
  // 무리를 볼 때는 나란히 세운 한 대를 숨긴다(내 차와 무리만).
  ghost.update(pose, camera.position, dt, fleetSize > 0 ? 0 : 1);
  fleet.update(camera.position, dt);
  env.update(dt, focus, camera);
  pipeline.render(dt);
}
function loop(t: number): void {
  timer.update(t);
  draw(Math.min(timer.getDelta(), 0.1));
  const c = CARS[index]!;
  info.textContent = `${c.brand} ${c.model}  [${tod}/${weather}] ${view}${brake ? ' brake' : ''}${lights ? ' lights' : ''}  draw ${renderer.info.render.calls}`;
}
renderer.setAnimationLoop(loop);
