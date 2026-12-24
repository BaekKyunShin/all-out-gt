import { CustomBlending, OneFactor, Uniform, Vector2, ZeroFactor, type Box3, type Object3D, type PerspectiveCamera } from 'three';
import { clamp } from '../../core/math';
import { bodyBox, MAX_BODIES, MotionHistory, type TrackedBody } from './motionHistory';

/** 기준 노출 시간(초): 세기 1이면 60fps 한 프레임 동안 움직인 만큼 번진다(프레임률과 무관하게 같은 길이). */
const REF_DT = 1 / 60;

/**
 * 이미 움직인 만큼 늘여 그린 빛줄기(불꽃)의 표시. 깊이를 쓰지 않는 줄기에 뒤 노면의 움직임을 또 입히면 널빤지처럼 넓어지므로
 * 모션 블러는 이 알파가 적힌 픽셀을 그대로 두고, 이웃을 모을 때도 뺀다. 빛은 더하고(가산) 알파는 덮어쓴다.
 * 값은 겹친 반투명 입자의 알파 합보다 훨씬 크게(멀티샘플 한 칸만 걸쳐도 문턱을 넘는다).
 */
export const SHARP = {
  opacity: 1000,
  blending: CustomBlending,
  blendSrc: OneFactor,
  blendDst: OneFactor,
  blendSrcAlpha: OneFactor,
  blendDstAlpha: ZeroFactor,
} as const;

/**
 * 카메라 모션 블러 GLSL(속도 효과 셰이더 안에 들어간다). 깊이로 현재 뷰 공간 위치를 되살려
 * 지난 프레임 화면 위치를 구하고, 그 차이(화면 속도)를 돌려준다. 차 위의 점은 그 차의 움직임으로 계산한다.
 */
export const MOTION_BLUR_GLSL = /* glsl */ `
#define MOTION_BODIES ${MAX_BODIES}
uniform float motion;
uniform float maxBlur;
uniform vec2 nearFar;
uniform vec2 ndcToView;
uniform mat4 worldReproject;
uniform mat4 bodyToLocal[MOTION_BODIES];
uniform mat4 bodyReproject[MOTION_BODIES];
uniform vec3 bodyCenter[MOTION_BODIES];
uniform vec3 bodyHalf[MOTION_BODIES];
uniform int bodyCount;
uniform vec4 playerRect;

/** 이미 늘여 그린 빛줄기인가(SHARP). */
bool isSharp(float alpha) {
  return alpha > ${(SHARP.opacity / 20).toFixed(1)};
}

/** 깊이 → 현재 뷰 공간 위치(대칭 원근 투영). */
vec3 viewPosition(vec2 uv, float d) {
  float z = perspectiveDepthToViewZ(d, nearFar.x, nearFar.y);
  return vec3((uv * 2.0 - 1.0) * ndcToView * -z, z);
}

bool inBody(mat4 toLocal, vec3 mid, vec3 extent, vec3 p) {
  vec3 l = (toLocal * vec4(p, 1.0)).xyz - mid;
  return all(lessThan(abs(l), extent));
}

/** 인터리브드 그래디언트 잡음: 표본 위치를 픽셀마다 밀어 계단 무늬를 고운 잡음으로 바꾼다. */
float gradientNoise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

/** 이번 노출 동안의 화면 이동(uv). 1픽셀보다 작으면 0. world: 멈춘 세계의 점인지(차 위면 false). */
vec2 motionVector(vec2 uv, float d, out bool world) {
  vec3 p = viewPosition(uv, d);
  mat4 reproject = worldReproject;
  world = true;
  for (int k = 0; k < MOTION_BODIES; k++) {
    if (k >= bodyCount) break;
    if (inBody(bodyToLocal[k], bodyCenter[k], bodyHalf[k], p)) {
      reproject = bodyReproject[k];
      world = false;
      break;
    }
  }
  vec4 prev = reproject * vec4(p, 1.0);
  if (prev.w <= 0.0001) return vec2(0.0);
  vec2 vel = (uv - (prev.xy / prev.w * 0.5 + 0.5)) * motion;
  float len = length(vel * resolution);
  float maxLen = maxBlur * resolution.y;
  if (len > maxLen) vel *= maxLen / len;
  return len < 1.0 ? vec2(0.0) : vel;
}

/** 번짐 구간이 플레이어 차 화면 사각형에 걸치는가(그럴 때만 표본마다 차인지 확인한다). */
bool nearPlayer(vec2 a, vec2 b) {
  return bodyCount > 0 && max(a.x, b.x) >= playerRect.x && min(a.x, b.x) <= playerRect.z && max(a.y, b.y) >= playerRect.y && min(a.y, b.y) <= playerRect.w;
}

/** 표본이 플레이어 차 위인가(차 색이 배경·노면으로 번지지 않게 그 표본은 뺀다). */
bool onPlayer(vec2 uv) {
  if (any(lessThan(uv, playerRect.xy)) || any(greaterThan(uv, playerRect.zw))) return false;
  return inBody(bodyToLocal[0], bodyCenter[0], bodyHalf[0], viewPosition(uv, readDepth(uv)));
}
`;

/**
 * 카메라 모션 블러 제어(CPU 쪽): 매 프레임 카메라·차 행렬로 재투영 행렬을 만들어 셰이더 유니폼에 넣는다.
 * 고속에서 옆 벽·건물·노면이 실제 카메라 움직임대로 흐르고, 카메라가 따라가는 플레이어 차(와 가까운 상대 차)는
 * 자기 움직임으로 따로 계산해 거의 번지지 않는다. 세기 0·화면 전환 프레임이면 셰이더가 원래 화면을 그대로 낸다.
 */
export class MotionBlur {
  /** 셔터 배수(0이면 끔, 1이면 60fps 한 프레임 이동만큼). */
  strength = 0;
  /** 최대 번짐 길이(화면 높이 비율). */
  maxBlur = 0.045;
  /** 속도 효과 셰이더에 넣을 유니폼. */
  readonly uniforms: [string, Uniform][];
  private readonly view: PerspectiveCamera;
  private readonly history = new MotionHistory();
  private readonly u: Record<string, Uniform>;
  private roots: readonly Object3D[] = [];
  private readonly boxes = new WeakMap<Object3D, Box3>();
  private readonly tracked: TrackedBody[] = [];

  constructor(camera: PerspectiveCamera) {
    this.view = camera;
    const h = this.history;
    this.u = {
      motion: new Uniform(0),
      maxBlur: new Uniform(this.maxBlur),
      nearFar: new Uniform(new Vector2(camera.near, camera.far)),
      ndcToView: new Uniform(new Vector2(1, 1)),
      worldReproject: new Uniform(h.worldReproject),
      bodyToLocal: new Uniform(h.bodies.map((b) => b.toLocal)),
      bodyReproject: new Uniform(h.bodies.map((b) => b.reproject)),
      bodyCenter: new Uniform(h.bodies.map((b) => b.center)),
      bodyHalf: new Uniform(h.bodies.map((b) => b.half)),
      bodyCount: new Uniform(0),
      playerRect: new Uniform(h.playerRect),
    };
    this.uniforms = Object.entries(this.u);
  }

  /** 따로 움직임을 계산할 차 루트들. 0번은 플레이어 차(그 차 픽셀은 배경으로 번지지 않게 막는다). */
  setBodies(roots: readonly Object3D[]): void {
    this.roots = roots;
  }

  /** 기록을 지운다(카메라 순간이동 직후 등). 다음 프레임은 번지지 않는다. */
  resetHistory(): void {
    this.history.reset();
  }

  /**
   * 장면을 그린 뒤(행렬이 이번 프레임 값일 때) 매 프레임 부른다. 세기와 상관없이 기록은 갱신해야
   * 켜지는 순간 엉뚱하게 번지지 않는다.
   */
  update(deltaTime: number): void {
    const tracked = this.tracked;
    tracked.length = 0;
    for (const root of this.roots) {
      let box = this.boxes.get(root);
      if (!box) {
        // 바닥 가까이(4cm 아래)는 노면으로 둔다: 상자에 노면을 넣으면 차 둘레 노면만 또렷한 네모가 생긴다.
        box = bodyBox(root);
        this.boxes.set(root, box);
      }
      tracked.push({ key: root, matrixWorld: root.matrixWorld, box });
    }
    const h = this.history;
    h.update(this.view, tracked);
    const ratio = clamp(REF_DT / Math.max(deltaTime, 1e-4), 0.25, 2.5);
    const u = this.u;
    u['motion']!.value = h.cut ? 0 : this.strength * ratio;
    u['maxBlur']!.value = this.maxBlur;
    (u['nearFar']!.value as Vector2).set(this.view.near, this.view.far);
    const e = this.view.projectionMatrix.elements;
    (u['ndcToView']!.value as Vector2).set(1 / e[0]!, 1 / e[5]!);
    u['bodyCount']!.value = h.bodyCount;
  }
}
