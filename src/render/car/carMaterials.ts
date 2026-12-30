import {
  AddEquation,
  Color,
  CustomBlending,
  Float32BufferAttribute,
  MeshPhysicalMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Vector2,
  type BufferGeometry,
  type Material,
  type MeshStandardMaterial,
  type Texture,
} from 'three';
import { GLOBAL_UNIFORMS, patchMaterial } from '../core/materialPatch';
import { softenHeadlight } from '../core/nearLight';

/**
 * 실사 차 모델 재질 손보기: 이름·속성으로 종류를 고르고(classifyMaterial), 종류마다 사실적인 값·셰이더를 준다.
 * - 도장: 클리어코트 + 아주 은은한 메탈릭 플레이크 + 반사 강조
 * - 유리·렌즈: 반사는 투명도와 상관없이 그대로 더하고(프레넬), 비치는 쪽만 틴트로 어둡게(미리 곱한 알파)
 * - 램프 속: 텍스처 밝은 부분이 앞은 흰빛, 뒤는 붉은빛으로 빛난다(블룸). 뒤에서 미등이 아닌 곳(빛나지 않는 렌즈만 덮은 곳)은 빛나지 않는다(lampSide.ts)
 * - 바퀴(타이어+휠 한 재질): 바깥 띠를 고무(무광·비금속)로
 */
export type MaterialKind =
  | 'paint'
  | 'glass'
  | 'tailLens'
  | 'headLens'
  | 'coverLens'
  | 'reflector'
  | 'lamp'
  | 'wheel'
  | 'rubber'
  | 'chrome'
  | 'mirror'
  | 'carbon'
  | 'plastic'
  | 'interior'
  | 'caliper'
  | 'other';

export interface MaterialInfo {
  name: string;
  /** 알파(불투명 1). */
  opacity: number;
  transmission: number;
  /** 색 텍스처가 있다. */
  hasMap: boolean;
  /** 금속도·거칠기 텍스처가 있다(있으면 그 값을 믿는다). */
  hasMetalnessMap: boolean;
}

export interface KindRules {
  paint: RegExp;
  brake: RegExp;
  head: RegExp;
  /** 빨간 렌즈 중 반사판인 메시 이름(없으면 반사판 없음). 재질이 아니라 메시 이름으로 본다(lensKindAt). */
  reflector?: RegExp;
}

export function materialInfo(m: Material): MaterialInfo {
  const p = m as MeshPhysicalMaterial;
  return {
    name: m.name,
    opacity: m.transparent || (p.transmission ?? 0) > 0 ? m.opacity : 1,
    transmission: p.transmission ?? 0,
    hasMap: !!p.map,
    hasMetalnessMap: !!p.metalnessMap || !!p.roughnessMap,
  };
}

/** 알파 0인 재질: 만든 사람이 숨겨 둔 부품(번호판 자리 등)이다. 유리로 치면 뿌연 판으로 드러나므로 메시째 뺀다. */
export function isInvisible(m: MaterialInfo): boolean {
  return m.opacity <= 0.01 && m.transmission === 0;
}

/** 재질 종류(순서가 곧 우선순위). */
export function classifyMaterial(m: MaterialInfo, rules: KindRules): MaterialKind {
  const n = m.name;
  const see = m.opacity < 0.99 || m.transmission > 0;
  if (rules.paint.test(n)) return 'paint';
  if (see && /red/i.test(n) && /glass|lens|light/i.test(n)) return 'tailLens';
  if (see && rules.brake.test(n)) return 'tailLens';
  if (see && rules.head.test(n)) return 'headLens';
  if (/mirror/i.test(n)) return 'mirror';
  if ((see || /window|windshield|glass/i.test(n)) && !/surround|frame|opaque/i.test(n)) return 'glass';
  if (/light|lamp/i.test(n) && m.hasMap && !see) return 'lamp';
  if (/3dwheel|wheel1a_3d/i.test(n) && !m.hasMetalnessMap) return 'wheel';
  if (/rubber|tire|tyre/i.test(n)) return 'rubber';
  if (/chrome|nickel/i.test(n)) return 'chrome';
  if (/carbon/i.test(n)) return 'carbon';
  if (/plastic/i.test(n)) return 'plastic';
  if (/interior|seat|belt/i.test(n)) return 'interior';
  if (/calip|callip/i.test(n)) return 'caliper';
  return 'other';
}

/**
 * 렌즈 메시 하나의 종류를 붙은 자리와 모델 지정으로 고친다(재질은 이름으로만 고르는데, 한 재질을 여러 부품이 같이 쓰는 모델이 있다).
 * - 뒤에 붙은 투명(전조등) 렌즈는 덮개 렌즈: 뒤 램프 덮개·후진등 렌즈는 전조등처럼 빛나지 않는다. RX-7은 투명 렌즈 재질 하나를
 *   앞 전조등과 뒤 램프 덮개(미등·방향지시등·가운데 판을 덮는 띠)·범퍼 후진등에 같이 써서 뒤 띠 전체가 전조등 세기로 하얗게 빛났다.
 * - 모델이 반사판으로 정한 빨간 렌즈(`ModelFit.reflector`)는 반사판: 스스로 빛나지 않는다(RX-7 범퍼 — 미등과 같은 재질).
 * 다른 종류는 그대로.
 */
export function lensKindAt(kind: MaterialKind, at: { rear: boolean; reflector: boolean }): MaterialKind {
  if (kind === 'headLens' && at.rear) return 'coverLens';
  if (kind === 'tailLens' && at.reflector) return 'reflector';
  return kind;
}

/** 도장 반사 강조(직접 만든 차체와 같은 방식, 실시간 반사가 들어와 조금 낮춤). */
const PAINT_ENV_BOOST = 1.35;

const FLAKE_HEADER = /* glsl */ `
varying vec3 vFlakePos;
uniform float uFlakeScale;
vec3 apexFlakeHash(vec3 p) {
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yxz + 19.19);
  return fract((p.xxy + p.yxx) * p.zyx);
}
`;

/**
 * 메탈릭 플레이크: 바탕층 법선만 칸마다 살짝 흔든다(클리어코트 법선은 매끈하게 둔다).
 * 칸이 화면 픽셀보다 작아지면(멀리서) 꺼서 반짝이 잡음이 생기지 않게 한다.
 */
const FLAKE_NORMAL = /* glsl */ `
{
  vec3 fp = vFlakePos * uFlakeScale;
  float px = length(fwidth(fp));
  float vis = 1.0 - smoothstep(0.7, 2.2, px);
  if (vis > 0.0) normal = normalize(normal + (apexFlakeHash(floor(fp)) * 2.0 - 1.0) * 0.16 * vis);
}
`;

const ENV_BOOST = /* glsl */ `
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  radiance *= ${PAINT_ENV_BOOST.toFixed(2)};
  #ifdef USE_CLEARCOAT
    clearcoatRadiance *= ${PAINT_ENV_BOOST.toFixed(2)};
  #endif
#endif
`;

/** 플레이크 한 칸 크기(m). 약 2.5mm. */
const FLAKE_CELL = 0.0025;

/**
 * 도장: 바탕(색 + 약한 금속감 + 플레이크) 위에 아주 매끈한 클리어코트.
 * metersPerUnit = 모델 좌표 1이 몇 m인가(플레이크 크기를 실제 크기로 맞춘다).
 */
export function createPaintMaterial(color: Color, normalMap: Texture | null, metersPerUnit: number): MeshPhysicalMaterial {
  const p = new MeshPhysicalMaterial({
    name: 'apex-paint',
    color,
    metalness: 0.32,
    roughness: 0.36,
    clearcoat: 1,
    clearcoatRoughness: 0.035,
    normalMap,
  });
  return patchMaterial(p, {
    key: 'apex-model-paint',
    uniforms: { uFlakeScale: { value: metersPerUnit / FLAKE_CELL } },
    vertexHeader: 'varying vec3 vFlakePos;',
    vertexAfter: [['#include <begin_vertex>', 'vFlakePos = position;']],
    fragmentHeader: FLAKE_HEADER,
    fragmentAfter: [
      ['#include <normal_fragment_maps>', FLAKE_NORMAL],
      ['#include <lights_fragment_maps>', ENV_BOOST],
    ],
  });
}

/**
 * 유리·렌즈: 반사(스페큘러)·발광은 투명도와 상관없이 그대로 더하고, 뒤에 비치는 것은 (1−알파)(1−프레넬)만큼만 남긴다.
 * three 기본 투명은 반사까지 알파로 줄여 창이 구멍처럼 보인다.
 */
const GLASS_OUT = /* glsl */ `
{
  float apexF = 0.04 + 0.96 * pow(1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0), 5.0);
  float apexA = 1.0 - (1.0 - diffuseColor.a) * (1.0 - apexF);
  gl_FragColor = vec4(totalDiffuse * diffuseColor.a + totalSpecular + totalEmissiveRadiance, apexA);
}
`;

/** 창유리 틴트(선형 RGB): 짙고 살짝 푸른 회색. */
const GLASS_TINT = [0.012, 0.016, 0.02] as const;

/**
 * 유리 겉면 색: 무채색 유리(검정·회색·흰색)는 모두 같은 짙은 틴트, 색 있는 렌즈(주황 방향지시등 등)는 원래 색.
 * 받은 모델의 유리 색은 '비치는 빛의 색'이라 맑은 유리가 흰색·회색으로 들어 있기도 한데(AMG·812·720S),
 * 여기서는 그 색이 겉면이 빛을 받아 내는 색으로 쓰여, 그대로 두면 창이 뿌옇게 뜬다.
 */
export function glassColor(r: number, g: number, b: number): [number, number, number] {
  const neutral = Math.max(r, g, b) - Math.min(r, g, b) < 0.08;
  return neutral ? [GLASS_TINT[0], GLASS_TINT[1], GLASS_TINT[2]] : [r, g, b];
}

function premultipliedGlass(m: MeshPhysicalMaterial, key: string): void {
  m.transmission = 0;
  m.transparent = true;
  m.depthWrite = false;
  m.blending = CustomBlending;
  m.blendEquation = AddEquation;
  m.blendSrc = OneFactor;
  m.blendDst = OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = OneFactor;
  m.blendDstAlpha = OneMinusSrcAlphaFactor;
  patchMaterial(m, { key, fragmentAfter: [['#include <opaque_fragment>', GLASS_OUT]] });
}

/** 램프 속 그림에서 빛나기 시작하는 밝기와 다 빛나는 밝기. 모델이 정하면(ModelFit.tail) 뒤만 그것을 쓴다. */
export const LAMP_LIT = [0.22, 0.75] as const;
export const LAMP_LIT_GLSL = `vec2(${LAMP_LIT[0].toFixed(2)}, ${LAMP_LIT[1].toFixed(2)})`;

/** 램프 밝기 유니폼(차 한 대의 램프 재질들이 같이 쓴다). */
export interface LampUniforms {
  uLampHead: { value: number };
  uLampTail: { value: number };
  /** 뒤 램프 속 그림에서 빛나기 시작하는 밝기 · 다 빛나는 밝기. */
  uTailLit: { value: Vector2 };
}

export function createLampUniforms(tailLit: readonly [number, number] = LAMP_LIT): LampUniforms {
  return { uLampHead: { value: 0 }, uLampTail: { value: 0 }, uTailLit: { value: new Vector2(...tailLit) } };
}

/**
 * 램프 속(텍스처 아틀라스): 밝은 부분이 앞(aLamp +1)은 흰빛, 뒤(−1)는 붉은빛으로 빛난다. LAMP_OFF(−2, 뒤인데 미등이 아닌 곳)는 빛나지 않는다.
 * 제 빛을 그려 둔 모델(발광 텍스처 — AMG)은 뒤에서 그 그림이 등의 모양이 된다: 그대로 두면 낮에도, 브레이크를 밟지 않아도 늘 하얗게 켜져 있다. 앞은 주간등이라 그대로다.
 */
const LAMP_GLOW = /* glsl */ `
{
  bool apexRear = vLamp < 0.0;
  vec2 apexLit = apexRear ? uTailLit : ${LAMP_LIT_GLSL};
  float apexLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  float apexGlow = smoothstep(apexLit.x, apexLit.y, apexLum) * (1.0 - step(1.5, abs(vLamp)));
  #ifdef USE_EMISSIVEMAP
    if (apexRear) {
      apexGlow *= dot(emissiveColor.rgb, vec3(0.299, 0.587, 0.114));
      totalEmissiveRadiance = vec3(0.0);
    }
  #endif
  totalEmissiveRadiance += apexGlow * (apexRear ? vec3(1.0, 0.012, 0.008) * uLampTail : vec3(1.0, 0.95, 0.88) * uLampHead);
}
`;

/** 바퀴(타이어+휠 한 재질): 바퀴 반지름 대비 바깥 띠(aRadial)를 고무로. */
const RUBBER_START = 0.7;
const WHEEL_ROUGH = /* glsl */ `
float apexRubber = smoothstep(${RUBBER_START.toFixed(3)}, ${(RUBBER_START + 0.035).toFixed(3)}, vRadial);
roughnessFactor = mix(roughnessFactor, 0.82, apexRubber);
`;

/**
 * tuneMaterial이 렌즈로 손본 재질이면 그 종류(미등 'tail' · 전조등 'head' · 빛나지 않는 렌즈 'cover' — 뒤 투명 덮개·반사판), 아니면 undefined.
 * 손볼 때 `userData.apexLens`를 남긴다(복제에도 따라간다). 반투명한 차는 전조등·빛나지 않는 렌즈를 떼고 미등 렌즈를 미등 덮개로 빛낸다(ghostCar.ts).
 */
export function lensSide(m: Material): 'tail' | 'head' | 'cover' | undefined {
  const lens = m.userData['apexLens'];
  return lens === 'tail' || lens === 'head' || lens === 'cover' ? lens : undefined;
}

/**
 * tuneMaterial이 창유리로 손본 재질인가(`userData.apexGlass`, 복제에도 따라간다).
 * 미등 렌즈가 따로 없는 차(812·720S·AMG)는 미등 덮개가 이 유리에 섞여 있다 — 반투명한 차가 뒤 램프 속에 붙은 곳을 찾아 빛낸다.
 */
export function isCarGlass(m: Material): boolean {
  return m.userData['apexGlass'] === true;
}

interface TuneOptions {
  paint?: Color;
  metersPerUnit: number;
  lamp: LampUniforms;
}

/**
 * 재질 하나를 종류에 맞게 손본다. 도장은 새 재질을 돌려주고(바꿔 끼울 것), 나머지는 그 자리에서 고친다.
 * lamp: 램프 재질이 쓸 유니폼(차 한 대 몫).
 */
export function tuneMaterial(m: Material, kind: MaterialKind, opts: TuneOptions): Material {
  // 앞에 바짝 붙은 차가 내 전조등에 타지 않게(모든 종류 공통)
  return softenHeadlight(tuneKind(m, kind, opts));
}

function tuneKind(m: Material, kind: MaterialKind, opts: TuneOptions): Material {
  const s = m as MeshPhysicalMaterial;
  switch (kind) {
    case 'paint':
      return createPaintMaterial(opts.paint ?? s.color?.clone() ?? new Color(0xffffff), s.normalMap ?? null, opts.metersPerUnit);
    case 'glass': {
      // 짙은 틴트 + 아주 매끈한 면(색 있는 렌즈만 원래 색).
      if (s.color) s.color.setRGB(...glassColor(s.color.r, s.color.g, s.color.b));
      s.opacity = Math.min(0.6, Math.max(s.opacity, 0.34));
      s.roughness = 0.02;
      s.metalness = 0;
      s.userData['apexGlass'] = true;
      premultipliedGlass(s, 'apex-car-glass');
      return m;
    }
    case 'tailLens':
    case 'reflector': {
      // 반사판은 미등 렌즈와 같은 붉은 렌즈이되 빛나지 않는다(발광 0 — 램프 밝기 목록에도 넣지 않는다).
      const lit = kind === 'tailLens';
      s.color?.setRGB(0.45, 0.012, 0.01);
      s.opacity = Math.min(0.7, Math.max(s.opacity, 0.45));
      s.roughness = 0.03;
      s.metalness = 0;
      if (lit) s.emissive?.setRGB(1, 0.012, 0.008);
      else s.emissive?.setRGB(0, 0, 0);
      s.emissiveIntensity = 0;
      s.userData['apexLens'] = lit ? 'tail' : 'cover';
      premultipliedGlass(s, 'apex-car-glass');
      return m;
    }
    case 'headLens':
    case 'coverLens': {
      // 덮개 렌즈는 전조등 렌즈와 같은 맑은 면이되 빛나지 않는다(발광 0 — 램프 밝기 목록에도 넣지 않는다).
      const head = kind === 'headLens';
      s.opacity = Math.min(0.3, Math.max(s.opacity, 0.08));
      s.roughness = 0.02;
      s.metalness = 0;
      if (head) s.emissive?.setRGB(1, 0.96, 0.9);
      else s.emissive?.setRGB(0, 0, 0);
      s.emissiveIntensity = 0;
      s.userData['apexLens'] = head ? 'head' : 'cover';
      premultipliedGlass(s, 'apex-car-glass');
      return m;
    }
    case 'lamp':
      patchMaterial(s, {
        key: 'apex-car-lamp',
        uniforms: opts.lamp as unknown as Record<string, { value: unknown }>,
        vertexHeader: 'attribute float aLamp;\nvarying float vLamp;',
        vertexAfter: [['#include <begin_vertex>', 'vLamp = aLamp;']],
        fragmentHeader: 'varying float vLamp;\nuniform float uLampHead;\nuniform float uLampTail;\nuniform vec2 uTailLit;',
        fragmentAfter: [['#include <emissivemap_fragment>', LAMP_GLOW]],
      });
      return m;
    case 'wheel':
      patchMaterial(s, {
        key: 'apex-car-wheel',
        vertexHeader: 'attribute float aRadial;\nvarying float vRadial;',
        vertexAfter: [['#include <begin_vertex>', 'vRadial = aRadial;']],
        fragmentHeader: 'varying float vRadial;',
        fragmentAfter: [
          ['#include <roughnessmap_fragment>', WHEEL_ROUGH],
          ['#include <metalnessmap_fragment>', 'metalnessFactor = mix(metalnessFactor, 0.0, apexRubber);'],
          ['#include <lights_physical_fragment>', '#ifdef USE_CLEARCOAT\n material.clearcoat *= 1.0 - apexRubber;\n#endif'],
        ],
      });
      return m;
    case 'rubber':
      s.metalness = 0;
      s.roughness = 0.84;
      if ('clearcoat' in s) s.clearcoat = 0;
      return m;
    case 'chrome':
      s.metalness = 1;
      s.roughness = 0.07;
      if (s.color && s.color.getHSL({ h: 0, s: 0, l: 0 }).l < 0.5) s.color.setRGB(0.62, 0.62, 0.63);
      return m;
    case 'mirror':
      s.metalness = 1;
      s.roughness = 0.03;
      s.color?.setRGB(0.85, 0.86, 0.88);
      return m;
    case 'carbon':
      s.metalness = Math.min(s.metalness ?? 0, 0.15);
      s.roughness = 0.42;
      if ('clearcoat' in s) {
        s.clearcoat = 1;
        s.clearcoatRoughness = 0.05;
      }
      return m;
    case 'plastic':
      s.metalness = 0;
      s.roughness = /rough/i.test(m.name) ? 0.62 : /smooth/i.test(m.name) ? 0.3 : Math.max(s.roughness ?? 0.5, 0.35);
      return m;
    case 'interior':
      s.metalness = Math.min(s.metalness ?? 0, 0.12);
      return m;
    case 'caliper':
      s.roughness = 0.4;
      s.metalness = Math.min(s.metalness ?? 0, 0.25);
      if ('clearcoat' in s) {
        s.clearcoat = 1;
        s.clearcoatRoughness = 0.12;
      }
      return m;
    default:
      return m;
  }
}

/** 램프 지오메트리에 빛 표시(앞 +1 · 뒤 −1 · 뒤인데 미등이 아닌 곳 LAMP_OFF)를 굽는다. sideOf(i) = i번째 정점의 표시(lampSide.ts). */
export function bakeLampSide(g: BufferGeometry, sideOf: (i: number) => number): void {
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = sideOf(i);
  g.setAttribute('aLamp', new Float32BufferAttribute(a, 1));
}

/** 바퀴 지오메트리(바퀴 좌표, 축 = x)에 반지름 비율을 굽는다. */
export function bakeWheelRadial(g: BufferGeometry, radius: number): void {
  const pos = g.getAttribute('position');
  const n = pos.count;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = Math.hypot(pos.getY(i), pos.getZ(i)) / Math.max(1e-4, radius);
  g.setAttribute('aRadial', new Float32BufferAttribute(a, 1));
}

/** 바퀴 정점이 고무 띠인가(가벼운 버전 굽기용, 셰이더와 같은 경계). */
export function isRubber(radialRatio: number): boolean {
  return radialRatio > RUBBER_START + 0.0175;
}

/** 전조등을 켜지 않은 낮의 미등: 은은하게 붉다. */
const DAY_TAIL = 0.2;

/** 램프 밝기: 미등(밤)·브레이크·전조등·주간등. 전조등을 켠 미등과 브레이크등의 빛은 그때의 조건이 정한다(Conditions.tailLight). */
export function lampLevels(l: { headlights: number; brake: number; drl: number }, [run, stop] = GLOBAL_UNIFORMS.uTailLight.value): { head: number; tail: number } {
  return { head: l.drl * 0.5 + l.headlights * 7, tail: DAY_TAIL + (run - DAY_TAIL) * l.headlights + stop * l.brake };
}

export type { MeshStandardMaterial };
