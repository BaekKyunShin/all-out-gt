import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LessDepth,
  LessEqualDepth,
  Matrix4,
  Mesh,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector3,
  type Material,
  type Object3D,
  type Scene,
} from 'three';
import type { Conditions } from '../../data/conditions';
import type { GhostPose } from '../../sim/race/ghostPlayback';
import type { CarSpec } from '../../sim/vehicle/types';
import { buildCar, contactShadowTexture, type CarModel } from './buildCar';
import { isCarGlass, lampLevels, lensSide } from './carMaterials';
import { modelFitFor } from './carModels';
import { carTemplateNow, createAiCar, loadCarTemplate } from './modelCar';
import { PATTERN } from './partsMaterial';
import { tailCoverMask } from './ghostTail';

/** 반투명한 차의 기본 불투명도(카메라가 가까이 오거나 기록이 끝나면 여기서 줄어든다). */
export const GHOST_OPACITY = 0.32;
/** 카메라 거리(m): 이 안에서는 사라지고, FAR 밖에서는 다 보인다. */
const FADE_NEAR = 2;
const FADE_FAR = 6;
/**
 * 깊이만 먼저 쓰고(20) 그 깊이와 같은 면만 색을 칠한다(21). 투명 물체 목록 안에서의 순서로,
 * 깊이를 쓰지 않는 비·연기·공기 줄무늬·슬립스트림(9~12)보다 뒤에 그린다:
 * 반투명한 차 뒤의 비·연기는 차 너머로 비쳐 보이고(먼저 그리면 차 깊이에 가려 사라진다),
 * 대신 차 앞의 연기·빗줄기 위로는 반투명한 차가 한 겹(불투명도 0.32 이하) 덧칠된다 — 덜 거슬리는 쪽을 골랐다.
 */
const DEPTH_ORDER = 20;
const COLOR_ORDER = 21;
const TAU = Math.PI * 2;
/**
 * 시간대별 흰빛 세기. 조명을 받지 않아 어둠 속에서도 보이지만, 밤에는 장면 노출이 올라가 그대로 두면
 * 반투명이 아니라 하얀 차처럼 뜬다 — 연기(CarFx)처럼 주변 밝기에 맞춰 낮춘다.
 */
const LIGHT: Record<Conditions['time'], number> = { day: 1, sunset: 0.8, night: 0.32 };
/**
 * 테두리 빛의 바닥: 몸체는 위처럼 낮추되 테두리는 이만큼 남긴다 — 밤·안개에서 30m 앞 반투명한 차의 윤곽이 보이게.
 * 낮(1)에는 몸체와 같아 모습이 그대로다.
 */
const RIM_FLOOR = 0.85;
/**
 * 날씨별 배수(몸체 흰빛, 테두리 빛). 비: 장면이 어두워 노출이 올라가면 조명을 받지 않는 몸체가 밝은 빗속 회색과 섞여
 * 20m 앞에서는 거의 안 보이고 12~16m에서는 우윳빛 덩어리가 됐다 — 몸체는 낮추고 테두리를 올려 윤곽으로 읽히게 한다.
 * 맑음·안개·눈은 그대로(안개·밤 모습은 RIM_FLOOR로 맞춰 둔 것).
 */
const WEATHER_LOOK: Record<Conditions['weather'], { light: number; rim: number }> = {
  clear: { light: 1, rim: 1 },
  fog: { light: 1, rim: 1 },
  rain: { light: 0.45, rim: 1.4 },
  snow: { light: 1, rim: 1 },
};

/** 반투명한 차의 모습. 모두 유니폼이라 언제 바꿔도 셰이더를 다시 짓지 않는다. */
export interface GhostLook {
  /** 몸체 · 테두리의 색(0xRRGGBB). */
  body: number;
  rim: number;
  /** 몸체 밝기의 바닥(낮 = 1): 어두운 때에도 이만큼은 밝다. */
  light: number;
  /** 불투명도 배수(1 = GHOST_OPACITY). */
  opacity: number;
  /** 창과 타이어를 어둡고 짙게(0 = 온몸이 한 색, 1 = 다). 색을 입힌 차가 색 덩어리가 아니라 차로 보이게 한다. */
  shade: number;
  /** 전조등을 켜지 않는 때에도 켜 두는 미등(전조등 세기 0~1). 0이면 낮에는 끈다. */
  dayTail: number;
}

/**
 * 기록 도전의 모습: 한 가지 차가운 흰빛. 테두리만 아주 옅은 얼음빛 파랑(#9ad7ff보다 옅게 — 사용자 「아주 옅은」)이라,
 * 흰 차 곁에서도 반투명한 차의 윤곽이 칠한 흰색과 갈린다.
 */
const PLAIN: GhostLook = { body: 0xdfe9ff, rim: 0xc4e8ff, light: 0, opacity: 1, shade: 0, dayTail: 0 };

/** 카메라 거리 → 불투명도 배수: 2m 안 0 → 6m 이상 1(smoothstep). NaN이면 0. */
export function ghostFade(distance: number): number {
  if (!(distance > FADE_NEAR)) return 0;
  if (distance >= FADE_FAR) return 1;
  const t = (distance - FADE_NEAR) / (FADE_FAR - FADE_NEAR);
  return t * t * (3 - 2 * t);
}

const VERTEX = /* glsl */ `
attribute vec4 aPbr;
attribute float aGhostTail;
varying vec3 vGhostNormal;
varying vec3 vGhostView;
varying vec3 vGhostColor;
varying vec4 vGhostPbr;
varying float vGhostTail;
#include <common>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 mvPosition = vec4(position, 1.0);
  vec3 objectNormal = normal;
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
    objectNormal = mat3(instanceMatrix) * objectNormal;
  #endif
  mvPosition = modelViewMatrix * mvPosition;
  vGhostNormal = normalMatrix * objectNormal;
  vGhostView = -mvPosition.xyz;
  #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
    vGhostColor = color.rgb;
  #else
    vGhostColor = vec3(1.0);
  #endif
  vGhostPbr = aPbr;
  vGhostTail = aGhostTail;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
  #include <fog_vertex>
}
`;

/**
 * 조명을 받지 않는 차가운 흰빛(× 시간대 세기) + 면이 비스듬할수록 밝고 짙은 테두리(프레넬, × 테두리 세기 — 밤에도 덜 어두워진다)
 * — 밤·안개에서도 윤곽이 보인다.
 * 램프 속(가벼운 버전 정점 무늬 7, 렌즈는 뺐다)은 AI 차와 같은 규칙으로 빛나고, 그 빛은 불투명도와 상관없이 더한다.
 * 미등 덮개(aGhostTail — 미등 렌즈는 1, 렌즈가 유리에 섞인 차는 뒤 램프 속에 붙은 유리만, ghostTail.ts)는 uTailFloor만큼 미등 빛으로
 * 빛난다(전조등을 켜는 조건에서 1): 미등 속이 어두운 색인 차(911·R8)도, 렌즈가 따로 없는 차(812·720S·AMG)도 미등 모양이 매끈한 한 면으로 보인다.
 * 램프 속 전체를 칠하면 덮개 사이로 비치는 면·작은 부품이 붉은 점으로 흩어졌다.
 * 직접 만든 차(실사 모델을 못 받았을 때)는 램프에 무늬가 없어 빛나지 않는다.
 * uShade면 창(투명 재질이라 정점 무늬 aPbr이 없다)과 어두운 부품(타이어 · 검은 장식 — 무늬 0에 어두운 정점 색)을 어둡고 짙게 남긴다.
 *
 * 깊이(gl_FragDepth): 표준 깊이(가까울수록 작다)면 uDepthBias만큼 빼고, 뒤집힌 깊이(가까울수록 크다 — three가 Less를
 * Greater로 바꾼다)면 더한다. 로그 깊이는 three와 같은 식으로 쓴 뒤 뺀다. 게임은 표준 깊이(시험은 세 방식 모두).
 * 로그 깊이와 뒤집힌 깊이를 함께 쓰는 경우는 따지지 않았다.
 *
 * uSolid면 비치지 않는다(1 = 뒤가 하나도 안 보인다). 겹쳐 선 진짜 차를 덮었다가 풀어, 반투명한 차로 바뀌는 순간이 튀지 않게 한다(GhostCar.solid).
 */
const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uRim;
uniform float uOpacity;
uniform float uSolid;
uniform float uLight;
uniform float uRimLight;
uniform float uShade;
uniform float uTailFloor;
uniform float uLampHead;
uniform float uLampTail;
uniform float uDepthBias;
varying vec3 vGhostNormal;
varying vec3 vGhostView;
varying vec3 vGhostColor;
varying vec4 vGhostPbr;
varying float vGhostTail;
#include <common>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
void main() {
  float nLen = length(vGhostNormal);
  // 반올림으로 1을 조금 넘으면 pow(음수)가 NaN이 된다 — 잘라 둔다.
  float facing = nLen > 1e-5 ? clamp(abs(dot(vGhostNormal / nLen, normalize(vGhostView))), 0.0, 1.0) : 1.0;
  float rim = pow(1.0 - facing, 2.0);
  float cover = 0.45 + 0.55 * rim;
  float glass = 1.0 - step(0.001, vGhostPbr.x + vGhostPbr.w);
  float black = (1.0 - step(0.5, vGhostPbr.w)) * (1.0 - smoothstep(0.03, 0.22, dot(vGhostColor, vec3(0.299, 0.587, 0.114))));
  float dark = uShade * max(glass, black);
  float seen = uOpacity * cover * (1.0 + 0.5 * dark);
  float alpha = mix(seen, 1.0, uSolid);
  vec3 color = mix(uColor * uLight * (1.0 - 0.9 * dark), uRim * uRimLight * (1.0 - 0.45 * dark), rim);
  const vec3 TAIL = vec3(1.0, 0.012, 0.008);
  vec3 lamp = vGhostTail * uTailFloor * TAIL * uLampTail;
  if (floor(vGhostPbr.w + 0.5) == 7.0) {
    bool head = vGhostPbr.z > 0.0;
    // 빛 표시 LAMP_OFF(−2, 뒤인데 미등이 아닌 곳 — 빛나지 않는 렌즈만 덮은 방향지시등·후진등 자리)는 빛나지 않는다(lampSide.ts).
    float glow = smoothstep(0.22, 0.75, dot(vGhostColor, vec3(0.299, 0.587, 0.114))) * (1.0 - step(1.5, abs(vGhostPbr.z)));
    lamp += glow * (head ? vec3(1.0, 0.95, 0.88) * uLampHead : TAIL * uLampTail);
  }
  // 혼합 뒤 화면에 lamp × (불투명도 배수 uOpacity / GHOST_OPACITY)만큼 더해지게 알파(uOpacity × cover)로 나눠 둔다 — 불투명도는 약분해
  // 나누지 않는다(사라지는 중에 아주 작은 알파로 나눠 반정밀도 버퍼가 넘치지 않게). 짙어진 만큼은 빛이 세지지 않게 되돌린다.
  color += lamp / (GHOST_OPACITY * cover) * (uSolid > 0.0 ? seen / alpha : 1.0);
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
  // 색 칠은 맨 앞 깊이보다 조금 앞을 써(깊이 시험 Less) 같은 깊이의 겹친 면(모델의 뒤집힌 복제 면·붙인 장식)이 두 번 칠해지지 않는다.
  #if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
    #include <logdepthbuf_fragment>
    gl_FragDepth -= uDepthBias;
  #elif defined( USE_REVERSED_DEPTH_BUFFER )
    gl_FragDepth = gl_FragCoord.z + uDepthBias;
  #else
    gl_FragDepth = gl_FragCoord.z - uDepthBias;
  #endif
}
`;

/** 색 칠이 쓰는 깊이를 맨 앞 면보다 당기는 양(24비트 깊이 버퍼 눈금 4칸 — 그 안쪽 면만 같은 깊이로 본다). */
const DEPTH_BIAS = 2 ** -22;
/** 짙을 때 두 칠을 함께 당기는 양: 같은 자리에 겹쳐 선 진짜 차보다 확실히 앞이다(10m에서 약 4mm). */
const SOLID_BIAS = 2 ** -18;

/**
 * 고스트 재질 한 벌: 깊이 먼저(색 안 씀, 맨 앞 면의 깊이를 쓴다)와 색(투명, 그 깊이를 통과한 맨 앞 면을 한 번만 칠한다).
 * 둘은 셰이더·정의가 같아 프로그램 하나를 같이 쓰고 깊이가 비트까지 같다(두 패스가 엇갈려 지글거리지 않는다).
 * 색 패스는 깊이를 DEPTH_BIAS만큼 당겨 쓰고 Less로 시험한다 — 같은 깊이에 겹친 면은 처음 하나만 칠해진다.
 * 차가 바뀌어도 이 재질을 계속 쓴다(셰이더 재컴파일 없음, 세기는 유니폼으로만).
 */
function createGhostMaterials(): { color: ShaderMaterial; depth: ShaderMaterial } {
  const uniforms = {
    ...UniformsUtils.clone(UniformsLib.fog),
    uColor: { value: new Color() },
    uRim: { value: new Color() },
    uOpacity: { value: GHOST_OPACITY },
    uSolid: { value: 0 },
    uLight: { value: 1 },
    uRimLight: { value: 1 },
    uShade: { value: 0 },
    uTailFloor: { value: 0 },
    uLampHead: { value: 0 },
    uLampTail: { value: 0 },
  };
  const make = (bias: number): ShaderMaterial => {
    const m = new ShaderMaterial({
      // 유니폼 값 객체는 두 재질이 같이 쓰고, 깊이 당김만 따로.
      uniforms: { ...uniforms, uDepthBias: { value: bias } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      defines: { GHOST_OPACITY: GHOST_OPACITY.toFixed(4) },
      vertexColors: true,
      fog: true,
      transparent: true,
      // 안팎이 뒤집힌 면이 있는 모델도 구멍 없이: 양면 + 한 번에(깊이 먼저가 앞뒤를 가린다).
      side: DoubleSide,
      forceSinglePass: true,
    });
    // 정점 무늬가 없는 지오메트리(유리·직접 만든 차체)는 무늬 0(램프 아님), 미등 덮개 무늬가 없으면 덮개 아님.
    (m as { defaultAttributeValues: Record<string, number[]> }).defaultAttributeValues = { ...m.defaultAttributeValues, aPbr: [0, 0, 0, 0], aGhostTail: [0] };
    return m;
  };
  const color = make(DEPTH_BIAS);
  color.name = 'apex-ghost';
  color.depthWrite = true;
  color.depthFunc = LessDepth;
  const depth = make(0);
  depth.name = 'apex-ghost-depth';
  depth.colorWrite = false;
  depth.depthWrite = true;
  depth.depthFunc = LessEqualDepth;
  return { color, depth };
}

/**
 * 어떤 차든 쓰는 셰이더 모두(정점 색이 세 칸인 모델 · 네 칸인 모델): 차를 받기 전에 지어 두려는 것이라 장면에는 넣지 않는다.
 * 버리지 않고 들고 있으면 차를 모두 치워도 셰이더가 남아 다음 차가 다시 짓지 않는다.
 */
export function ghostShaders(): Object3D {
  const out = new Group(), { color } = createGhostMaterials();
  for (const size of [3, 4]) {
    const g = new BufferGeometry();
    for (const [name, n] of [['position', 3], ['normal', 3], ['color', size]] as const) g.setAttribute(name, new Float32BufferAttribute(new Float32Array(3 * n), n));
    out.add(new Mesh(g, color));
    if (size === 3) out.add(new InstancedMesh(g, color, 1)); // 직접 만든 차체의 바퀴
  }
  return out;
}

/** 메시가 지금 그려지는가(root까지 모든 조상이 보임). */
function drawn(o: Object3D, root: Object3D): boolean {
  for (let p: Object3D | null = o; p && p !== root; p = p.parent) if (!p.visible) return false;
  return true;
}

/** 유리 정점이 뒤 램프 속에서 이 거리(m) 안이면 미등 덮개(1), FAR 밖이면 아니다(0) — 사이는 부드럽게. */
const COVER_NEAR = 0.03;
const COVER_FAR = 0.06;
const TAIL_ATTR = 'aGhostTail';

/** 뒤 램프 속 점(xyz 나열): 미등(빛 표시 −1)과 미등이 아닌 곳(LAMP_OFF — RX-7의 방향지시등·후진등·반사판 자리). */
interface RearLampPoints {
  lit: number[];
  off: number[];
}

/** 가벼운 버전 메시들에서 뒤 램프 속 정점(무늬 7, 빛 표시 −1·LAMP_OFF)을 부모(차체·바퀴 묶음)별로 모은다 — 같은 부모의 유리와 좌표가 같다. */
function rearLampPoints(meshes: readonly Mesh[]): Map<Object3D, RearLampPoints> {
  const out = new Map<Object3D, RearLampPoints>();
  for (const mesh of meshes) {
    const pbr = mesh.geometry.getAttribute('aPbr');
    if (!pbr || !mesh.parent) continue;
    const pos = mesh.geometry.getAttribute('position');
    let pts = out.get(mesh.parent);
    for (let i = 0; i < pos.count; i++) {
      // 앞(+1)은 빼고, 뒤(−1)는 미등, LAMP_OFF(−2)는 미등이 아닌 곳.
      const side = pbr.getZ(i);
      if (Math.round(pbr.getW(i)) !== 7 || side > -0.5) continue;
      if (!pts) out.set(mesh.parent, (pts = { lit: [], off: [] }));
      (side < -1.5 ? pts.off : pts.lit).push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
  }
  return out;
}

/** 구운 무늬가 어떤 규칙으로 구워졌는지(지오메트리 userData) — 거리 상수·규칙(off: 미등이 아닌 램프 속 빼기)을 바꾸면 다음 로드에 다시 굽는다. */
const COVER_KEY = `${COVER_NEAR}|${COVER_FAR}|off`;

/** 이미 이 규칙으로 구운 미등 덮개 무늬가 있는가. */
function hasTailCover(g: BufferGeometry): boolean {
  return g.getAttribute(TAIL_ATTR) !== undefined && g.userData['ghostTailKey'] === COVER_KEY;
}

/**
 * 미등 덮개 무늬(aGhostTail)를 지오메트리에 한 번 굽는다: 미등 렌즈는 통째로 1(whole), 창유리는 뒤 램프 속(미등)에 붙은 정점만(tailCoverMask —
 * 미등이 아닌 램프 속이 더 가까운 정점은 뺀다).
 * 지오메트리는 차종 원본(AI 차와 같이 쓴다)이고 램프 점도 같은 원본의 가벼운 버전에서만 모으므로, 한 번 구운 무늬를 다음 반투명한 차도
 * 그대로 쓴다(거리 상수가 바뀌면 COVER_KEY로 알아보고 다시 굽는다). 다른 재질은 이 속성을 읽지 않는다.
 */
function bakeTailCover(g: BufferGeometry, lamps: RearLampPoints | undefined, whole: boolean): void {
  if (hasTailCover(g)) return;
  const pos = g.getAttribute('position');
  let mask: Float32Array;
  if (whole) mask = new Float32Array(pos.count).fill(1);
  else if (lamps) {
    // 속성이 끼워 넣기·양자화일 수도 있어 좌표를 하나씩 읽는다.
    const xyz = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      xyz[i * 3] = pos.getX(i);
      xyz[i * 3 + 1] = pos.getY(i);
      xyz[i * 3 + 2] = pos.getZ(i);
    }
    mask = tailCoverMask(xyz, lamps.lit, COVER_NEAR, COVER_FAR, lamps.off);
  } else mask = new Float32Array(pos.count);
  g.setAttribute(TAIL_ATTR, new Float32BufferAttribute(mask, 1));
  g.userData['ghostTailKey'] = COVER_KEY;
}

/** 지오메트리 전체를 도장으로 표시한다. */
function markPaint(g: BufferGeometry): void {
  const { count } = g.getAttribute('position');
  const pbr = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) pbr[i * 4 + 3] = PATTERN.paint;
  g.setAttribute('aPbr', new Float32BufferAttribute(pbr, 4));
}

/**
 * 차 모델을 반투명한 차 모습으로 한 번 바꾼다. 그리지 않는 부품(가까운 버전 전용)·접지 그림자·전조등 렌즈·뒤 투명 덮개 렌즈(RX-7)는 떼어 내고,
 * 나머지 메시는 고스트 색 재질로 바꿔 끼우고(공용 재질은 건드리지 않는다) 같은 지오메트리로 깊이만 쓰는 짝을 자식으로 붙인다.
 * 렌즈를 떼면 그 뒤 램프 속이 맨 앞 면이 되어 빛난다. 미등 렌즈는 남기되 전조등을 켜는 조건에서만 보인다(돌려주는 목록, apply가 켜고 끈다):
 * 그때는 렌즈가 미등 모양 전체로 빛나고, 낮 맑음에는 지금처럼 렌즈 없이 램프 속이 보인다.
 */
function applyGhostLook(model: CarModel, color: ShaderMaterial, depth: ShaderMaterial): Mesh[] {
  const root = model.root;
  const meshes: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) meshes.push(o as Mesh);
  });
  const shadowTex = contactShadowTexture();
  const shown = meshes.filter((m) => drawn(m, root) && !(shadowTex && (m.material as { map?: unknown }).map === shadowTex));
  // 아직 무늬를 굽지 않은 유리가 있을 때만 램프 점을 모은다(같은 차를 다시 보이면 건너뛴다).
  const lamps = shown.some((m) => isCarGlass(m.material as Material) && !hasTailCover(m.geometry)) ? rearLampPoints(shown) : new Map<Object3D, RearLampPoints>();
  const tailLenses: Mesh[] = [];
  for (const mesh of meshes) {
    const mat = mesh.material as Material;
    const lens = lensSide(mat);
    if (!shown.includes(mesh) || lens === 'head' || lens === 'cover') {
      mesh.removeFromParent();
      continue;
    }
    if (lens === 'tail') {
      bakeTailCover(mesh.geometry, undefined, true);
      tailLenses.push(mesh);
    } else if (isCarGlass(mat) && mesh.parent) bakeTailCover(mesh.geometry, lamps.get(mesh.parent), false);
    // 직접 만든 차체에는 정점 무늬가 없다 — 그대로 두면 창으로 보인다(uShade).
    if (!mat.transparent && !mesh.geometry.getAttribute('aPbr')) markPaint(mesh.geometry);
    mesh.material = color;
    const inst = mesh as InstancedMesh;
    let pre: Mesh;
    if (inst.isInstancedMesh) {
      const p = new InstancedMesh(inst.geometry, depth, inst.count);
      // 바퀴를 돌리면 원본 인스턴스 행렬이 바뀐다 — 같은 버퍼를 같이 쓴다.
      p.instanceMatrix = inst.instanceMatrix;
      pre = p;
    } else pre = new Mesh(mesh.geometry, depth);
    pre.name = 'ghost-depth';
    pre.frustumCulled = mesh.frustumCulled;
    for (const m of [mesh, pre]) {
      m.castShadow = false;
      m.receiveShadow = false;
      // N8AO가 투명 물체로 보고 한 번 더 그리지 않게.
      m.userData['treatAsOpaque'] = true;
    }
    mesh.renderOrder = COLOR_ORDER;
    pre.renderOrder = DEPTH_ORDER;
    mesh.add(pre);
  }
  return tailLenses;
}

type GhostConditions = Pick<Conditions, 'time' | 'weather' | 'headlights'>;

const up = new Vector3();
const fwd = new Vector3();
const left = new Vector3();
const basis = new Matrix4();
const ZERO = [0, 0, 0, 0] as const;

export interface GhostCarOptions {
  /** 모델 받기. 기본은 AI 차와 같은 가벼운 실사 모델, 없거나 못 받으면 직접 만든 차(시험은 실패하는 받기를 넣는다). */
  load?: (spec: CarSpec, devModel: boolean) => Promise<CarModel>;
  /** 모습. 기본은 기록 도전의 차가운 흰빛. */
  look?: GhostLook;
}

/**
 * 반투명한 차(기록 도전의 최고 기록 · 친구 방의 친구): 그 차의 가벼운 모델을 한 가지 빛깔로, 앞면만 보이게 그린다.
 * 그림자·충돌 없음, 카메라가 가까이 오면 흐려지고, 기록이 끝나거나 소식이 끊기면(fade) 사라진다.
 */
export class GhostCar {
  /** 0~1: 전조등(밤·악천후). 미등도 같이 밝아진다. */
  headlights = 0;
  private readonly scene: Scene;
  private readonly load: (spec: CarSpec, devModel: boolean) => Promise<CarModel>;
  private readonly color: ShaderMaterial;
  private readonly depth: ShaderMaterial;
  private dress!: GhostLook;
  private conditions: GhostConditions | undefined;
  private model: CarModel | undefined;
  /** 지금 보이려는 차(`id|dev`). */
  private key: string | undefined;
  private loading: Promise<void> | undefined;
  /** show마다 늘어난다: 늦게 도착한 옛 모델을 버린다. */
  private token = 0;
  private shown = false;
  private disposed = false;
  /** 지금 모델의 미등 렌즈: 전조등을 켜는 조건에서만 보인다(apply). */
  private tailLenses: Mesh[] = [];
  private readonly spin = [0, 0, 0, 0];
  private readonly steer = [0, 0, 0, 0];

  constructor(scene: Scene, opts: GhostCarOptions = {}) {
    this.scene = scene;
    this.load = opts.load ?? loadGhostModel;
    const m = createGhostMaterials();
    this.color = m.color;
    this.depth = m.depth;
    this.look = opts.look ?? PLAIN;
  }

  /** 모습을 바꾼다. */
  set look(look: GhostLook) {
    this.dress = look;
    const u = this.color.uniforms;
    (u['uColor']!.value as Color).set(look.body);
    (u['uRim']!.value as Color).set(look.rim);
    u['uShade']!.value = look.shade;
    if (this.conditions) this.apply(this.conditions);
  }

  /**
   * 짙기(0 = 평소의 반투명한 차, 1 = 하나도 비치지 않는다). 같은 자리에 겹쳐 선 진짜 차를 가리는 데 쓴다. 다음 update부터 보인다.
   */
  set solid(v: number) {
    this.color.uniforms['uSolid']!.value = v;
    const pull = v > 0 ? SOLID_BIAS : 0;
    this.color.uniforms['uDepthBias']!.value = DEPTH_BIAS + pull;
    this.depth.uniforms['uDepthBias']!.value = pull;
  }

  /** 지금 장면에 있는 반투명한 차의 루트(모델을 받기 전이면 undefined). */
  get root(): Object3D | undefined {
    return this.model?.root;
  }

  /**
   * 그 차로 보인다. 같은 차면 모델을 그대로 쓰고, 다른 차면 새로 받는다(가벼운 실사 모델, 못 받으면 직접 만든 차).
   * 받는 순서(플레이어 차 먼저)는 부르는 쪽이 정한다. 다음 update까지는 숨어 있다.
   * 받기나 모습 바꾸기가 실패하면 거부하고(받은 모델은 버린다), 같은 차를 다시 보이면 처음부터 다시 받는다.
   */
  show(spec: CarSpec, devModel: boolean): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.shown = true;
    const key = `${spec.id}|${devModel ? 'dev' : ''}`;
    if (key === this.key && this.loading) return this.loading;
    this.key = key;
    this.drop();
    const token = ++this.token;
    const loading = this.load(spec, devModel).then((model) => {
      if (token !== this.token || this.disposed) {
        model.dispose();
        return;
      }
      try {
        this.tailLenses = applyGhostLook(model, this.color, this.depth);
      } catch (e) {
        model.dispose();
        throw e;
      }
      this.showTailLenses();
      model.root.visible = false;
      this.model = model;
      this.spin.fill(0);
      this.scene.add(model.root);
    });
    this.loading = loading;
    // 실패를 기억해 두지 않는다: 그사이 다른 show가 없었으면 같은 차도 다시 받게 비운다(거부는 부른 쪽이 받는다).
    loading.catch(() => {
      if (token !== this.token) return;
      this.key = undefined;
      this.loading = undefined;
    });
    return loading;
  }

  /**
   * 시간대·날씨: 흰빛·테두리 세기(비는 몸체를 낮추고 테두리를 올린다)와 전조등, 전조등을 켜는 조건(밤·노을·악천후)이면
   * 미등 덮개(렌즈·덮개 유리) 전체를 밝힌다(셰이더는 그대로, 유니폼과 미등 렌즈 메시를 보이고 숨기기만).
   * 낮 맑음에는 모습에 낮 미등(dayTail)이 있을 때만 켠다.
   */
  apply(c: GhostConditions): void {
    this.conditions = c;
    const u = this.color.uniforms;
    const { light, dayTail } = this.dress;
    const air = WEATHER_LOOK[c.weather];
    u['uLight']!.value = Math.max(light, LIGHT[c.time] * air.light);
    u['uRimLight']!.value = Math.max(LIGHT[c.time], RIM_FLOOR) * air.rim;
    this.headlights = c.headlights ? 1 : dayTail;
    u['uTailFloor']!.value = this.headlights > 0 ? 1 : 0;
    this.showTailLenses();
  }

  /** 미등 렌즈는 미등 덮개를 밝힐 때만 보인다 — 그 밖에는 렌즈를 뗀 모습(램프 속이 맨 앞 면). */
  private showTailLenses(): void {
    const on = (this.color.uniforms['uTailFloor']!.value as number) > 0;
    for (const m of this.tailLenses) m.visible = on;
  }

  /** 숨긴다(모델은 남겨 다음 show에서 다시 쓴다). */
  hide(): void {
    this.shown = false;
    if (this.model) this.model.root.visible = false;
  }

  /**
   * 기록의 자세로 놓는다. camera: 카메라 위치(가까우면 흐려진다), dt: 바퀴를 굴릴 시간(s),
   * fade: 기록이 끝나거나 소식이 끊긴 만큼의 배수(`GhostPlayback.fadeAt` 등, 0이면 숨는다), tail: 뒤 램프(미등 · 브레이크등) 빛의 배수.
   */
  update(pose: GhostPose, camera: Vector3, dt: number, fade = 1, tail = 1): void {
    const model = this.model;
    if (!model) return;
    const root = model.root;
    root.position.set(pose.x, pose.y, pose.z);
    // CarView와 같은 기준: 노면 법선에 맞춰 기울이고, 그 위에서 yaw 방향을 본다.
    up.set(pose.nx, pose.ny, pose.nz).normalize();
    fwd.set(Math.sin(pose.yaw), 0, Math.cos(pose.yaw));
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    left.crossVectors(up, fwd).normalize();
    basis.makeBasis(left, up, fwd);
    root.quaternion.setFromRotationMatrix(basis);
    model.body.rotation.set(-pose.bodyPitch, 0, pose.bodyRoll, 'YXZ');

    // 바퀴: 회전은 속도로 굴리고, 조향은 앞바퀴만 기록값, 서스펜션은 움직이지 않는다.
    const step = Number.isFinite(dt) ? pose.speed * dt : 0;
    for (let i = 0; i < 4; i++) {
      const w = model.wheels[i]!;
      this.spin[i] = (this.spin[i]! + step / w.radius) % TAU;
      this.steer[i] = w.front ? pose.steer : 0;
    }
    model.updateWheels(this.spin, this.steer, ZERO);

    const lv = lampLevels({ headlights: this.headlights, brake: pose.brake ? 1 : 0, drl: 1 });
    const u = this.color.uniforms;
    u['uLampHead']!.value = lv.head;
    u['uLampTail']!.value = lv.tail * tail;
    const f = fade > 0 ? Math.min(1, fade) : 0;
    const opacity = GHOST_OPACITY * this.dress.opacity * ghostFade(camera.distanceTo(root.position)) * f;
    u['uOpacity']!.value = opacity;
    root.visible = this.shown && (opacity > 0 || (u['uSolid']!.value as number) > 0);
  }

  dispose(): void {
    this.disposed = true;
    this.shown = false;
    this.token++;
    this.drop();
    this.color.dispose();
    this.depth.dispose();
  }

  /** 지금 모델을 장면에서 빼고 버린다(재질은 남긴다). */
  private drop(): void {
    const model = this.model;
    if (!model) return;
    this.model = undefined;
    this.tailLenses = [];
    model.root.removeFromParent();
    model.root.traverse((o) => {
      if (o.name === 'ghost-depth' && (o as InstancedMesh).isInstancedMesh) (o as InstancedMesh).dispose();
    });
    model.dispose();
  }
}

/** 가벼운 실사 모델(AI 차와 같은 원본)을 받는다. 실사 모델이 없는 차면 직접 만든 차. 받지 못하면 거부한다 — 다시 받을지는 부르는 쪽이 정한다(친구 방). */
export async function fetchGhostModel(spec: CarSpec, devModel: boolean): Promise<CarModel> {
  const fit = modelFitFor(spec, devModel);
  return fit ? createAiCar(await loadCarTemplate(spec, fit), spec, 0xffffff) : buildCar(spec);
}

/** 지금 바로 그릴 수 있는 모델: 원본을 누가 이미 받아 두었으면 실사, 아니면 직접 만든 차. */
export function ghostModelNow(spec: CarSpec, devModel: boolean): CarModel {
  const fit = modelFitFor(spec, devModel), template = fit && carTemplateNow(spec, fit);
  return template ? createAiCar(template, spec, 0xffffff) : buildCar(spec);
}

/**
 * 반투명한 차의 기본 모델 받기: fetchGhostModel과 같되, 못 받으면 직접 만든 차로 대신한다.
 * 기록 도전의 차가 쓴다(친구 방은 못 받은 것을 알아야 다시 받으므로 fetchGhostModel). Game은 받는 순서(플레이어 차 먼저)를 지키려고 상대 차 받기 문(LoadGate)에 넣어 쓴다.
 */
export async function loadGhostModel(spec: CarSpec, devModel: boolean): Promise<CarModel> {
  try {
    return await fetchGhostModel(spec, devModel);
  } catch (e) {
    console.warn(`반투명한 차 모델을 받지 못해 직접 만든 차로 보인다(${spec.id})`, e);
    return buildCar(spec);
  }
}
