// 브라우저에서 실행되는 차 옆모습 썸네일 굽기(scripts/assets/car-thumbs.mjs가 띄운 Vite 페이지에서 불린다).
// 게임과 같은 로더·재질(loadModelCar)로 차를 불러 스튜디오 빛 아래에서 정측면(앞이 오른쪽)으로 그린다.
//  - 망원 원근 카메라(렌즈 시프트): 차 중심면(x = 0)에서 픽셀/미터가 정확히 맞고, 틀은 그 면에서 잰다.
//  - 빛: 매끈한 빛 돔 반사맵(천장 빛 + 카메라 쪽 채움 빛) + 그림자 드리우는 주광 + 바퀴만 비추는 스포트라이트.
//  - HDR 선형 버퍼(MSAA) → 알파를 푼 뒤 게임과 같은 AgX 톤매핑 → sRGB, 곧은 알파 RGBA8로 읽어 돌려준다.
//  - 먼저 차만 그려 실루엣을 재고, 바퀴 바닥이 접지선에 오고 가로 가운데가 되게 틀을 옮겨 다시 그린다.
//  - 색 입히기 층(cfg.tint): 같은 틀에서 도장만 검정 · 하양으로 바꿔 두 번 더 그려, 선형 빛에서 비친 빛과 받는 빛을 가른다(src/data/carTint.ts).
//  - 썸네일용 손질 둘: 유리 너머 가림막(markGlass), 도장 플레이크 끄기(calmFlakes).
// 차 좌표: +Z 앞, +X 왼쪽, 바닥 y = 0. 카메라는 −X 쪽(차의 오른쪽)에서 +X를 본다 → 화면 오른쪽 = 차 앞.
import {
  AlwaysStencilFunc,
  BackSide,
  Color,
  DirectionalLight,
  DoubleSide,
  EqualStencilFunc,
  FloatType,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NoBlending,
  NoColorSpace,
  NoToneMapping,
  OrthographicCamera,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  ReplaceStencilOp,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SpotLight,
  UnsignedByteType,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { encodeLight } from '../../src/data/carTint';
import { CARS } from '../../src/data/cars';
import { CAR_MODEL_FITS } from '../../src/render/car/carModels';
import { loadModelCar } from '../../src/render/car/modelCar';
import { NEAR_LIGHT_FLAG } from '../../src/render/core/nearLight';

const renderer = new WebGLRenderer({ antialias: false, alpha: true });
renderer.setPixelRatio(1);
renderer.setSize(64, 64);
renderer.toneMapping = NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
renderer.setClearColor(0x000000, 0);
document.body.appendChild(renderer.domElement);

const DOME_FRAGMENT = /* glsl */ `
uniform float uAmbient;
uniform float uFloor;
uniform vec3 uTop;
uniform vec3 uFill;
uniform float uEnds;
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  // 천장 빛: 고도 sin이 uTop.y → uTop.z 사이에서 부드럽게 켜진다.
  float l = uAmbient + uTop.x * smoothstep(uTop.y, uTop.z, d.y);
  // 카메라 쪽(−X) 채움 빛: 고도 uFill.z(rad) 방향을 중심으로 넓게 퍼지는 코사인 로브.
  vec3 toCam = vec3(-cos(uFill.z), sin(uFill.z), 0.0);
  l += uFill.x * pow(max(dot(d, toCam), 0.0), uFill.y);
  // 앞·뒤(±Z) 채움 빛: 범퍼·램프.
  l += uEnds * pow(max(abs(d.z), 0.0), 4.0) * smoothstep(-0.1, 0.3, d.y);
  // 바닥: 지평선 아래로 부드럽게 꺼진다.
  l = mix(uFloor, l, smoothstep(-0.2, 0.1, d.y));
  gl_FragColor = vec4(vec3(l), 1.0);
}
`;

/**
 * 스튜디오 반사맵 장면: 방향만으로 밝기가 정해지는 매끈한 빛 돔. 어두운 방에 빛 덩어리 몇 개뿐이다.
 *  - 천장 빛: 보닛·지붕·어깨 윗면에 밝게 비친다.
 *  - 카메라 쪽 채움 빛(약하게): 휠·타이어·유리 테두리가 검게 뭉개지지 않게. 세면 차체 옆면 전체에 흰 반사가 얹혀 색이 바랜다.
 *  - 나머지는 어둡다 → 옆면은 어두운 방을 비춰 도장색이 짙게 남고, 옆면 밝기는 직접광(setup의 lights)이 만든다.
 * 경계가 칼같은 빛판은 쓰지 않는다: 차 모델은 삼각형을 줄인 것이라 법선이 고르지 않아, 반사된 경계가 톱니처럼 꺾여 면이 찌그러져 보인다.
 */
function buildStudio(cfg) {
  const scene = new Scene();
  const dome = new Mesh(
    new SphereGeometry(50, 96, 48),
    new ShaderMaterial({
      uniforms: {
        uAmbient: { value: cfg.ambient },
        uFloor: { value: cfg.floor },
        uTop: { value: new Vector3(cfg.top.power, Math.sin((cfg.top.from * Math.PI) / 180), Math.sin((cfg.top.to * Math.PI) / 180)) },
        uFill: { value: new Vector3(cfg.fill.power, cfg.fill.tightness, (cfg.fill.elevation * Math.PI) / 180) },
        uEnds: { value: cfg.ends },
      },
      vertexShader: 'varying vec3 vDir;\nvoid main() {\n  vDir = position;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}',
      fragmentShader: DOME_FRAGMENT,
      side: BackSide,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  dome.position.set(0, cfg.eye, 0);
  scene.add(dome);
  return scene;
}

// 게임 마무리 효과(src/render/core/finishEffect.ts)와 같은 순서·곡선: 노출 → 필름 대비(로그 기울기) → AgX → 채도(감마 공간).
// 입력은 알파를 푼 HDR 선형색, 출력은 sRGB + 곧은 알파.
const RESOLVE_FRAGMENT = /* glsl */ `
uniform sampler2D tMap;
uniform float uExposure;
uniform float uContrast;
uniform float uSaturation;
varying vec2 vUv;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

vec3 agxContrast(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

vec3 agx(vec3 color) {
  const mat3 toRec2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
  const mat3 fromRec2020 = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
  const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  color = inset * (toRec2020 * color);
  color = log2(max(color, 1e-10));
  color = clamp((color + 12.47393) / 16.5, 0.0, 1.0);
  color = outset * agxContrast(color);
  color = pow(max(color, vec3(0.0)), vec3(2.2));
  return clamp(fromRec2020 * color, 0.0, 1.0);
}

vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  // readPixels는 아래 줄부터 읽으므로 여기서 위아래를 뒤집어 둔다(받는 쪽은 위 줄부터).
  vec4 t = texture2D(tMap, vec2(vUv.x, 1.0 - vUv.y));
  float a = clamp(t.a, 0.0, 1.0);
  // 버퍼는 미리 곱한 알파: 덮인 만큼으로 나눠 표면 색을 되찾는다(어느 바탕 위에서도 가장자리 색이 맞게).
  vec3 c = a > 1e-4 ? max(t.rgb, 0.0) / a : vec3(0.0);
  c *= uExposure;
  float y = max(dot(c, LUMA), 1e-7);
  c *= 0.18 * exp2(log2(y / 0.18) * uContrast) / y;
  vec3 g = pow(agx(c), vec3(1.0 / 2.2));
  g = clamp(mix(vec3(dot(g, LUMA)), g, uSaturation), 0.0, 1.0);
  gl_FragColor = vec4(toSrgb(pow(g, vec3(2.2))), a);
}
`;

const resolveMaterial = new ShaderMaterial({
  uniforms: { tMap: { value: null }, uExposure: { value: 1 }, uContrast: { value: 1 }, uSaturation: { value: 1 } },
  vertexShader: 'varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = vec4(position.xy, 0.0, 1.0);\n}',
  fragmentShader: RESOLVE_FRAGMENT,
  blending: NoBlending,
  depthTest: false,
  depthWrite: false,
  toneMapped: false,
});
const resolveScene = new Scene();
const resolveQuad = new Mesh(new PlaneGeometry(2, 2), resolveMaterial);
resolveQuad.frustumCulled = false;
resolveScene.add(resolveQuad);
const resolveCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

function toBase64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}

/** 알파가 threshold 이상인 픽셀의 경계(x1·y1은 끝 다음 칸). */
function alphaBounds(px, w, h, threshold) {
  let x0 = w;
  let x1 = 0;
  let y0 = h;
  let y1 = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4 + 3;
    for (let x = 0; x < w; x++) {
      if (px[row + x * 4] < threshold) continue;
      if (x < x0) x0 = x;
      if (x >= x1) x1 = x + 1;
      if (y < y0) y0 = y;
      y1 = y + 1;
    }
  }
  return { x0, x1, y0, y1 };
}

let stage;

/** 장면·반사맵·렌더 타깃(한 번만 만든다). */
function setup(cfg) {
  if (stage) return stage;
  const w = cfg.width * cfg.ss;
  const h = cfg.height * cfg.ss;
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const studio = buildStudio(cfg.studio);
  scene.environment = pmrem.fromScene(studio, 0, 0.1, 100, { size: cfg.studio.size, position: new Vector3(0, cfg.studio.eye, 0) }).texture;
  scene.environmentIntensity = cfg.studio.intensity;
  pmrem.dispose();
  for (const l of cfg.lights) {
    const light = new DirectionalLight(new Color(...l.color), l.power);
    light.position.set(...l.from);
    if (l.shadow) {
      // 그림자: 지붕이 실내를, 펜더가 타이어 윗부분을 가린다(없으면 실내·휠하우스가 환하게 떠 납작해 보인다).
      light.castShadow = true;
      light.shadow.mapSize.set(4096, 4096);
      const cam = light.shadow.camera;
      cam.left = cam.bottom = -3.4;
      cam.right = cam.top = 3.4;
      cam.near = 1;
      cam.far = 30;
      cam.updateProjectionMatrix();
      light.shadow.bias = -0.0004;
      light.shadow.normalBias = 0.02;
      light.shadow.radius = 2.5;
    }
    scene.add(light, light.target);
  }
  // 바퀴 조명: 카메라 쪽 바퀴 둘을 하나씩 좁게 비추는 스포트라이트(차마다 aimWheelSpots로 자리를 옮긴다).
  // 타이어·검은 휠은 펜더 그늘에 들어 어두운 바탕에 묻힌다. 평행광으로 살리면 차체 옆면까지 번들거려 납작해지므로 바퀴만 따로 비춘다.
  const spots = [0, 1].map(() => {
    const spot = new SpotLight(0xffffff, 0, 0, 0.1, cfg.wheelSpot.penumbra, 2);
    scene.add(spot, spot.target);
    return spot;
  });
  // 유리 너머 가림막: 유리가 보이는 픽셀(스텐실 1)에만, 차 건너편에 세운 어두운 판을 그린다.
  const cabin = new Mesh(
    new PlaneGeometry(40, 20),
    new MeshBasicMaterial({
      color: new Color(...cfg.cabin.color),
      opacity: cfg.cabin.opacity,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      stencilWrite: true,
      stencilFunc: EqualStencilFunc,
      stencilRef: 1,
    }),
  );
  cabin.rotation.y = Math.PI / 2;
  cabin.position.x = 4;
  cabin.renderOrder = -1;
  scene.add(cabin);
  const hdr = new WebGLRenderTarget(w, h, {
    type: HalfFloatType,
    format: RGBAFormat,
    samples: cfg.msaa,
    stencilBuffer: true,
    colorSpace: LinearSRGBColorSpace,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
  });
  // 마지막 버퍼: 셰이더가 직접 sRGB로 바꿔 쓰므로 색공간 변환 없는 8비트(NoColorSpace)로 둔다(sRGB 타깃이면 두 번 변환된다).
  const out = new WebGLRenderTarget(w, h, { type: UnsignedByteType, format: RGBAFormat, depthBuffer: false, colorSpace: NoColorSpace });
  const camera = new PerspectiveCamera();
  camera.matrixAutoUpdate = true;
  stage = { scene, hdr, out, camera, spots, w, h, pixels: new Uint8Array(w * h * 4) };
  return stage;
}

/** 유리 자리 표시(색·깊이는 안 쓰고 스텐실만 1로). 투명 물체 가운데 가장 먼저 그린다. */
const glassMark = new MeshBasicMaterial({
  colorWrite: false,
  depthWrite: false,
  transparent: true,
  side: DoubleSide,
  stencilWrite: true,
  stencilFunc: AlwaysStencilFunc,
  stencilRef: 1,
  stencilZPass: ReplaceStencilOp,
});

/**
 * 옆에서 보면 양쪽 창을 지나 배경이 그대로 비쳐, 밝은 바탕 위에서는 창이 허옇게 뜬다.
 * 유리·렌즈 메시마다 스텐실 표시용 복사본을 붙여, 그 픽셀에만 어두운 가림막(setup의 cabin)이 유리보다 먼저 깔리게 한다.
 * (불투명한 실내 부품이 보이는 곳은 깊이 검사로 가림막이 가려진다.)
 */
function markGlass(root, skip) {
  const glass = [];
  root.traverse((o) => {
    if (o.isMesh && o !== skip && !Array.isArray(o.material) && o.material.transparent && o.material.opacity < 0.99) glass.push(o);
  });
  for (const o of glass) {
    const mark = new Mesh(o.geometry, glassMark);
    mark.renderOrder = -2;
    o.add(mark);
  }
}

/**
 * 카메라 쪽(−X) 바퀴마다 스포트라이트를 맞춘다: 바퀴 정면에서 살짝 아래·바깥에서 비추고, 빛 원뿔은 타이어 바깥지름을 조금 넘는 크기.
 * power = 바퀴 면이 받는 조도(평행광 세기와 같은 단위).
 */
function aimWheelSpots(spots, wheels, cfg) {
  const near = wheels.filter((w) => w.x < 0);
  spots.forEach((spot, i) => {
    const w = near[i];
    if (!w) {
      spot.intensity = 0;
      return;
    }
    const face = w.x - w.width / 2;
    spot.position.set(face - cfg.distance, w.y + cfg.rise, w.z);
    spot.target.position.set(face, w.y, w.z);
    spot.target.updateMatrixWorld();
    const d = Math.hypot(cfg.distance, cfg.rise);
    spot.angle = Math.atan((w.radius * cfg.reach) / d);
    spot.intensity = cfg.power * d * d;
  });
}

/**
 * 도장의 메탈릭 플레이크는 칸이 화면 픽셀보다 작아지면 꺼지게 돼 있다(게임 셰이더, carMaterials.ts).
 * 초표본 해상도에서는 칸이 픽셀보다 커서 켜지고, 줄인 뒤에는 얼룩으로 남는다 → 칸 수를 초표본 배율만큼 늘려
 * 마지막 해상도에서 게임이 그리는 것과 같게(이 거리에서는 꺼짐) 맞춘다.
 */
function calmFlakes(root, ss) {
  const seen = new Set();
  root.traverse((o) => {
    const m = o.isMesh && !Array.isArray(o.material) ? o.material : null;
    if (!m || m.name !== 'apex-paint' || seen.has(m)) return;
    seen.add(m);
    const compile = m.onBeforeCompile;
    m.onBeforeCompile = (shader, r) => {
      compile(shader, r);
      const u = shader.uniforms.uFlakeScale;
      if (u) shader.uniforms.uFlakeScale = { value: u.value * ss };
    };
  });
}

/**
 * 틀을 정한다: 차 중심면(x = 0)에서 가로 [cz + ox ± 폭/2], 세로 [yb, yb + 높이](m).
 * 카메라는 (−distance, eye, cz)에서 +X를 똑바로 보고, 틀은 렌즈 시프트(비대칭 절두체)로 옮긴다 → 수직선이 기울지 않는다.
 */
function frame(camera, cfg, cz, ox, yb) {
  const d = cfg.distance;
  const near = Math.max(0.5, d - 6);
  const far = d + 6;
  const wm = cfg.width / cfg.pxPerMeter;
  const hm = cfg.height / cfg.pxPerMeter;
  const k = near / d;
  camera.position.set(-d, cfg.eye, cz);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, cfg.eye, cz);
  camera.updateMatrixWorld(true);
  camera.projectionMatrix.copy(new Matrix4().makePerspective((ox - wm / 2) * k, (ox + wm / 2) * k, (yb + hm - cfg.eye) * k, (yb - cfg.eye) * k, near, far));
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

/** 한 장 그린다: 장면 → HDR 버퍼 → 톤매핑 → 8비트로 읽기(위 줄부터). 돌려주는 배열은 다음 호출 때 덮어쓴다. */
function shoot(s, cfg) {
  renderer.setRenderTarget(s.hdr);
  renderer.clear(true, true, true);
  renderer.render(s.scene, s.camera);
  resolveMaterial.uniforms.tMap.value = s.hdr.texture;
  resolveMaterial.uniforms.uExposure.value = cfg.exposure;
  resolveMaterial.uniforms.uContrast.value = cfg.contrast;
  resolveMaterial.uniforms.uSaturation.value = cfg.saturation;
  renderer.setRenderTarget(s.out);
  renderer.render(resolveScene, resolveCamera);
  renderer.readRenderTargetPixels(s.out, 0, 0, s.w, s.h, s.pixels);
  renderer.setRenderTarget(null);
  return s.pixels;
}

/** 받는 빛이 이보다 작은 화소는 도장이 아니다(유리에 비친 도장 같은 것까지 칠하지 않게). */
const BODY_MIN = 0.004;
let lightTarget;

/** 지금 장면의 선형 빛(미리 곱한 알파)을 마지막 해상도로 고르게 줄여 읽는다(위 줄부터). */
function shootLight(s, cfg) {
  lightTarget ??= new WebGLRenderTarget(s.w, s.h, { type: FloatType, format: RGBAFormat, samples: cfg.msaa, stencilBuffer: true, colorSpace: LinearSRGBColorSpace });
  renderer.setRenderTarget(lightTarget);
  renderer.clear(true, true, true);
  renderer.render(s.scene, s.camera);
  const full = new Float32Array(s.w * s.h * 4);
  renderer.readRenderTargetPixels(lightTarget, 0, 0, s.w, s.h, full);
  renderer.setRenderTarget(null);
  const { ss, width, height } = cfg;
  const out = new Float32Array(width * height * 4);
  for (let y = 0; y < s.h; y++) {
    const row = (height - 1 - Math.floor(y / ss)) * width;
    for (let x = 0; x < s.w; x++) {
      const o = (row + Math.floor(x / ss)) * 4;
      const i = (y * s.w + x) * 4;
      for (let k = 0; k < 4; k++) out[o + k] += full[i + k] / (ss * ss);
    }
  }
  return out;
}

/** 색 입히기 층: 비친 빛(도장이 검정일 때 남는 것)을 모두, 그다음 도장이 받는 빛(하양 − 검정)을 모두. 두 빛은 거의 무채색이라 한 값씩이면 된다. */
function bakeTint(s, cfg, root) {
  const paints = new Set();
  root.traverse((o) => {
    for (const m of o.material ? [o.material].flat() : []) if (m.name === 'apex-paint') paints.add(m);
  });
  if (paints.size === 0) throw new Error(`${cfg.id}: 도장 재질(apex-paint)이 없음`);
  const [black, white] = [0, 1].map((v) => {
    for (const m of paints) m.color.setRGB(v, v, v);
    return shootLight(s, cfg);
  });
  const n = cfg.width * cfg.height;
  const layers = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) {
    const at = i * 4;
    const a = black[at + 3];
    if (a < 1e-3) continue;
    const body = [0, 1, 2].reduce((sum, k) => sum + Math.max(0, white[at + k] - black[at + k]), 0) / 3 / a;
    if (body < BODY_MIN) continue;
    layers[i] = encodeLight((0.2126 * black[at] + 0.7152 * black[at + 1] + 0.0722 * black[at + 2]) / a);
    layers[n + i] = encodeLight(body);
  }
  return layers;
}

/**
 * 차 한 대를 굽는다. 돌려주는 값: rgba(base64, 초표본 해상도 width·ss × height·ss, 위 줄부터, 곧은 알파),
 * tint(base64, 마지막 해상도의 두 층 — bakeTint), box(초표본 픽셀: 차체 실루엣 경계, 접지 그림자 제외), size(차 스펙 길이·높이 m).
 */
window.bakeCarThumb = async (cfg) => {
  const car = CARS.find((c) => c.id === cfg.id);
  const fit = CAR_MODEL_FITS[cfg.id];
  if (!car || !fit) throw new Error(`${cfg.id}: 차 또는 실사 모델 설정 없음`);
  const s = setup(cfg);
  const model = await loadModelCar(car, fit);
  // 바퀴를 비추는 스튜디오 스포트라이트까지 게임 전조등처럼 누르지 않게 표시를 뗀다(안 떼면 타이어가 바탕에 묻힌다).
  model.root.traverse((o) => {
    for (const m of o.material ? [o.material].flat() : []) if (m.defines) delete m.defines[NEAR_LIGHT_FLAG];
  });
  model.setLights({ headlights: 0, brake: 0, reverse: 0, drl: 1 });
  s.scene.add(model.root);
  model.root.updateMatrixWorld(true);
  // 차 밑 접지 그림자(게임의 것): 실루엣을 잴 때는 숨기고, 마지막에 옅게만 남긴다.
  const shadow = model.root.children.find((o) => o.isMesh && o.material.isMeshBasicMaterial);
  if (shadow) shadow.visible = false;
  markGlass(model.root, shadow);
  calmFlakes(model.root, cfg.ss);
  aimWheelSpots(s.spots, model.wheels, cfg.wheelSpot);
  const cz = (model.wheels[0].z + model.wheels[2].z) / 2;
  let ox = 0;
  let yb = -(cfg.height - cfg.groundY) / cfg.pxPerMeter;
  frame(s.camera, cfg, cz, ox, yb);
  const first = alphaBounds(shoot(s, cfg), s.w, s.h, 128);
  if (first.x1 <= first.x0) throw new Error(`${cfg.id}: 아무것도 그려지지 않음`);
  const unit = cfg.ss * cfg.pxPerMeter;
  const dx = (s.w - (first.x0 + first.x1)) / 2;
  const dy = cfg.groundY * cfg.ss - first.y1;
  ox -= dx / unit;
  yb += dy / unit;
  frame(s.camera, cfg, cz, ox, yb);
  // 옮긴 틀에서 차만 다시 재고(검증·메타용), 그림자를 켜 마지막 장을 그린다.
  const box = alphaBounds(shoot(s, cfg), s.w, s.h, 128);
  if (shadow) {
    // 그림자는 잰 접지선 높이에 깐다: 모델에 타이어보다 아래로 내려간 부품이 있으면 타이어 바닥이 y = 0이 아니다.
    // 접지선의 중심면 높이 → 카메라 쪽 타이어 바깥면 깊이에서의 실제 높이(원근만큼 줄인다).
    const nearFace = Math.min(...model.wheels.map((w) => w.x - w.width / 2));
    const lineY = yb + (cfg.height - cfg.groundY) / cfg.pxPerMeter;
    shadow.position.y = cfg.eye + (lineY - cfg.eye) * (1 + nearFace / cfg.distance) + 0.02;
    shadow.visible = cfg.shadow > 0;
    shadow.material.opacity = cfg.shadow;
  }
  const rgba = toBase64(shoot(s, cfg));
  const tint = toBase64(bakeTint(s, cfg, model.root));
  s.scene.remove(model.root);
  model.dispose();
  return { rgba, tint, box, size: { length: car.dims.length, height: car.dims.height } };
};

/** 구울 수 있는 차(게임 목록 순서). */
window.carThumbIds = CARS.filter((c) => CAR_MODEL_FITS[c.id]).map((c) => c.id);
window.bakeReady = true;
