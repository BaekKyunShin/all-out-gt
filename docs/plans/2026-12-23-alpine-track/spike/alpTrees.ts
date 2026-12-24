// @ts-nocheck
import * as T from 'three';
import { GLOBAL_UNIFORMS, patchMaterial } from '../core/materialPatch';
const { MeshStandardMaterial, MeshDepthMaterial, DoubleSide, Vector4, Vector2 } = T;
/**
 * 공통 정점 코드: 판을 카메라(그림자 패스에서는 해) 쪽으로 세로축 회전시키고,
 * 보는 방위에 맞는 프레임 두 장과 섞는 비율을 고른다.
 */
const VERTEX_HEADER = /* glsl */ `
attribute vec4 aTree;
uniform vec4 uTreeGrid;
varying vec2 vTreeUv0;
varying vec2 vTreeUv1;
varying float vTreeBlend;
varying vec4 vTreeAz;
varying float vTreeSeed;
// aTree: x 방향(yaw), y 종 시작 행, z 판 아래 끝(판 비율), w 무작위 0~1. 인스턴스 행렬 = 위치 + 판 크기 배율(회전 없음).
void treeFacing(out vec3 tTo, out vec3 tRight) {
  vec3 base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  // 정사영(해 그림자) 카메라는 보는 방향, 원근 카메라는 카메라 위치 쪽.
  tTo = projectionMatrix[3][3] > 0.5 ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - base;
  tTo.y = 0.0;
  float len = length(tTo);
  tTo = len > 1e-4 ? tTo / len : vec3(0.0, 0.0, 1.0);
  tRight = vec3(tTo.z, 0.0, -tTo.x);
}
vec3 treeVertex(vec3 tTo, vec3 tRight) {
  float h = position.y;
  vec3 p = tRight * position.x + vec3(0.0, h + aTree.z, 0.0);
  // 바람: 위로 갈수록 크게, 나무마다 다른 위상(그림자도 같이 흔들린다).
  float sway = (sin(uTime * 1.3 + aTree.w * 37.0) * 0.65 + sin(uTime * 2.9 + aTree.w * 91.0) * 0.35) * 0.006 * h * h;
  p.xz += vec2(0.8, 0.6) * sway;
  return p;
}
void treeFrames(vec3 tTo) {
  float views = uTreeGrid.z;
  float f = fract((atan(tTo.x, tTo.z) - aTree.x) / 6.28318531) * views;
  float k0 = min(floor(f), views - 1.0);
  float k1 = mod(k0 + 1.0, views);
  vTreeBlend = f - k0;
  vec2 local = vec2(position.x + 0.5, 1.0 - position.y);
  vTreeUv0 = (vec2(mod(k0, uTreeGrid.x), floor(k0 / uTreeGrid.x) + aTree.y) + local) / uTreeGrid.xy;
  vTreeUv1 = (vec2(mod(k1, uTreeGrid.x), floor(k1 / uTreeGrid.x) + aTree.y) + local) / uTreeGrid.xy;
  float a0 = k0 / views * 6.28318531 + aTree.x;
  float a1 = k1 / views * 6.28318531 + aTree.x;
  vTreeAz = vec4(cos(a0), sin(a0), cos(a1), sin(a1));
  vTreeSeed = aTree.w;
}
`;

const FRAGMENT_COMMON = /* glsl */ `
uniform sampler2D uTreeColor;
uniform sampler2D uTreeNormal;
uniform vec2 uTreeAtlasPx;
varying vec2 vTreeUv0;
varying vec2 vTreeUv1;
varying float vTreeBlend;
varying vec4 vTreeAz;
varying float vTreeSeed;
/** 두 프레임을 섞은 덮임(알파). 멀어져 밉맵이 작아질수록 알파를 키워 잎이 성겨지지 않게 한다. */
float treeAlpha(float a0, float a1) {
  vec2 dx = dFdx(vTreeUv0 * uTreeAtlasPx);
  vec2 dy = dFdy(vTreeUv0 * uTreeAtlasPx);
  float mip = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  return mix(a0, a1, vTreeBlend) * (1.0 + mip * 0.22);
}
`;

const FRAGMENT_HEADER =
  FRAGMENT_COMMON +
  /* glsl */ `
uniform float uTreeTrans;
uniform vec4 uTreeAo;
uniform float uTreeWrap;
uniform vec3 uTreeSunView;
float tLeaf = 1.0;
vec3 octDecode(vec2 f) {
  vec3 n = vec3(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
  float t = max(-n.z, 0.0);
  n.x += n.x >= 0.0 ? -t : t;
  n.y += n.y >= 0.0 ? -t : t;
  return normalize(n);
}
/** 프레임 공간(오른쪽, 위, 카메라 쪽) 노멀 → 월드. az = (cos, sin) 프레임 방위. */
vec3 frameToWorld(vec3 n, vec2 az) {
  return vec3(n.x * az.x + n.z * az.y, n.y, -n.x * az.y + n.z * az.x);
}
`;

/** 잎 조명: 감싸는 확산(잎 사이로 빛이 번진다) + 투과(역광에서 잎이 노랗게 비친다). 줄기는 보통 확산. */
const RE_DIRECT = /* glsl */ `
void RE_Direct_Tree( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  // 가로등 점광원은 차 주변 몇 개만 옮겨 다니므로, 먼 나무에서는 줄여 켜졌다 꺼지는 깜빡임을 숨긴다(해·달은 그대로).
  float sun = step( 0.9999, dot( directLight.direction, uTreeSunView ) );
  vec3 lightColor = directLight.color * max( sun, smoothstep( 60.0, 35.0, length( geometryPosition ) ) );
  float nl = dot( geometryNormal, directLight.direction );
  float wrap = uTreeWrap * tLeaf;
  vec3 irradiance = saturate( ( nl + wrap ) / ( 1.0 + wrap ) ) * lightColor;
  reflectedLight.directSpecular += saturate( nl ) * lightColor * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material ) * material.multiScatteringCompensation * ( 1.0 - 0.6 * tLeaf );
  reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution );
  float back = pow( saturate( dot( - geometryViewDir, directLight.direction ) ), 4.0 );
  float through = saturate( - nl ) * 0.3 + back;
  reflectedLight.directDiffuse += lightColor * BRDF_Lambert( material.diffuseContribution ) * vec3( 1.0, 1.1, 0.5 ) * through * tLeaf * uTreeTrans;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Tree
`;

/** 색·노멀 프레임 읽기 → 바탕색(잎은 나무마다 색 조금씩), 잎 여부, 차폐, 월드 노멀. */
const COLOR = /* glsl */ `
vec4 tC0 = texture2D( uTreeColor, vTreeUv0 );
vec4 tC1 = texture2D( uTreeColor, vTreeUv1 );
vec4 tN0 = texture2D( uTreeNormal, vTreeUv0 );
vec4 tN1 = texture2D( uTreeNormal, vTreeUv1 );
vec3 tAlbedo = mix( tC0.rgb, tC1.rgb, vTreeBlend );
// 잎은 초록(G > R), 줄기·가지는 갈색·회색.
tLeaf = smoothstep( 0.9, 1.06, tAlbedo.g / max( tAlbedo.r, 1e-3 ) );
float tAO = mix( uTreeAo.x, 1.0, pow( mix( tN0.b, tN1.b, vTreeBlend ), uTreeAo.y ) );
vec3 tNW = normalize( mix( frameToWorld( octDecode( tN0.rg * 2.0 - 1.0 ), vTreeAz.xy ), frameToWorld( octDecode( tN1.rg * 2.0 - 1.0 ), vTreeAz.zw ), vTreeBlend ) );
vec3 tTint = vec3( 0.86 + 0.26 * fract( vTreeSeed * 7.31 ), 0.93 + 0.12 * fract( vTreeSeed * 3.17 ), 0.82 + 0.26 * fract( vTreeSeed * 5.13 ) );
diffuseColor.rgb *= tAlbedo * mix( vec3( 1.0 ), tTint, tLeaf );
diffuseColor.a = treeAlpha( tC0.a, tC1.a );
`;

const ROUGHNESS = /* glsl */ `
roughnessFactor = mix( 0.9, 0.7, tLeaf );
roughnessFactor = mix( roughnessFactor, 0.3, uWetness * 0.7 );
`;

/** 노멀 교체 + 눈(위를 보는 잎·가지에 쌓인다) + 젖음. */
const NORMAL = /* glsl */ `
normal = normalize( ( viewMatrix * vec4( tNW, 0.0 ) ).xyz );
// 판 그림에서는 시선 반대쪽 면이 보일 수 없다: 스치는 각의 흰 반사(프레넬)가 생기지 않게 시선 쪽으로 당긴다.
vec3 tV = normalize( vViewPosition );
normal = normalize( normal + tV * max( 0.0, 0.3 - dot( normal, tV ) ) );
float tSnow = uSnow * smoothstep( 0.1, 0.7, tNW.y ) * mix( 0.3, 1.0, tAO ) * smoothstep( 0.15, 0.75, dot( tAlbedo, vec3( 5.5 ) ) ) * 0.72;
diffuseColor.rgb = mix( diffuseColor.rgb * ( 1.0 - uWetness * 0.2 ), vec3( 0.78, 0.81, 0.86 ), tSnow * 0.8 );
`;

/** 잎덩이 차폐: 수관 속이 깊을수록 하늘빛·반사를 덜 받고, 직사광도 일부 줄인다(자기 그림자 근사). */
const OCCLUSION = /* glsl */ `
reflectedLight.indirectDiffuse *= tAO;
reflectedLight.indirectSpecular *= tAO * tAO;
reflectedLight.directDiffuse *= mix( 1.0, tAO, uTreeAo.z );
reflectedLight.directSpecular *= tAO;
`;


export function firMaterials(color, normal, atlas) {
  const shared = { uTreeGrid: { value: new Vector4(atlas.cols, atlas.rows, atlas.views, 0) }, uTreeColor: { value: color }, uTreeNormal: { value: normal }, uTreeAtlasPx: { value: new Vector2(atlas.cols * atlas.fw, atlas.rows * atlas.frame) } };
  const mat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0, alphaTest: 0.5, alphaToCoverage: true });
  // 그림자 패스에서는 해를 향한 판을 그린다(앞면 = 해 쪽).
  mat.shadowSide = DoubleSide;
  const tune = {
    uTreeTrans: { value: 0.28 },
    // x 최소 차폐, y 곡선, z 직사광에 적용하는 비율
    uTreeAo: { value: new Vector4(0.38, 0.8, 0.45, 0) },
    uTreeWrap: { value: 0.25 },
  };
  patchMaterial(mat, {
    key: 'alp-tree',
    uniforms: { ...shared, ...tune, uTreeSunView: GLOBAL_UNIFORMS.uFogSunDirView },
    vertexHeader: VERTEX_HEADER + 'uniform vec3 uTreeSunView;',
    fragmentHeader: FRAGMENT_HEADER,
    vertexAfter: [
      ['#include <beginnormal_vertex>', 'vec3 tTo;\nvec3 tRight;\ntreeFacing(tTo, tRight);\nobjectNormal = tTo;'],
      ['#include <begin_vertex>', 'transformed = treeVertex(tTo, tRight);\ntreeFrames(tTo);'],
      // 받는 그림자: 해 쪽으로 판 크기의 0.35만큼 당겨 조회 → 자기 그림자 판에 반쪽이 가려지는 줄무늬가 안 생긴다.
      [
        '#include <worldpos_vertex>',
        '#if defined( USE_SHADOWMAP )\nworldPosition.xyz += normalize( uTreeSunView * mat3( viewMatrix ) ) * length( instanceMatrix[0].xyz ) * 0.35;\n#endif',
      ],
    ],
    fragmentAfter: [
      ['#include <lights_physical_pars_fragment>', RE_DIRECT],
      ['#include <color_fragment>', COLOR],
      ['#include <roughnessmap_fragment>', ROUGHNESS],
      ['#include <normal_fragment_maps>', NORMAL],
      ['#include <aomap_fragment>', OCCLUSION],
    ],
  });
  const depth = patchMaterial(new MeshDepthMaterial(), {
    key: 'alp-tree-depth',
    uniforms: shared,
    vertexHeader: VERTEX_HEADER,
    fragmentHeader: FRAGMENT_COMMON,
    vertexAfter: [['#include <begin_vertex>', 'vec3 tTo;\nvec3 tRight;\ntreeFacing(tTo, tRight);\ntransformed = treeVertex(tTo, tRight);\ntreeFrames(tTo);']],
    fragmentAfter: [['#include <map_fragment>', 'diffuseColor.a = treeAlpha( texture2D( uTreeColor, vTreeUv0 ).a, texture2D( uTreeColor, vTreeUv1 ).a );']],
  });

  return { mat, depth, tune };
}
