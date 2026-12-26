import { CompressedArrayTexture, DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBA_S3TC_DXT5_Format, RGBAFormat, SRGBColorSpace, UnsignedByteType, type CompressedPixelFormat, type WebGLRenderer } from 'three';
import type { AtlasPool } from './atlasPool';

/**
 * 여러 방향에서 미리 그려 둔 식물(알프스의 숲 · 협곡의 덤불)을 판 한 장으로 그리는 재질 조각. 판은 카메라 쪽으로 서고, 보는 방위의 그림을 고른다.
 * 꼭짓점 셰이더가 채워 줄 것: vTreeAt(그림 자리 · 층) · vTreeAz(그 시점의 방위 cos·sin, 다음 시점의 cos·sin) · vTreeSun(해가 닿는 정도 · 무작위 · 높이) · vTreeNext(다음 시점의 자리 · 섞는 몫, FOREST_NEAR만).
 * 유니폼 uTreeTune = 가장 깊은 곳의 하늘 · 그 곡선 · 비치는 잎 · 얹힌 눈의 양.
 */
export const impostorColor = (width: number, height: number): string => /* glsl */ `
uniform sampler2DArray uTreeColor;
varying vec3 vTreeAt;
varying vec4 vTreeAz;
varying vec3 vTreeSun;
#ifdef FOREST_NEAR
varying vec4 vTreeNext;
#endif
/** 덮임(알파): 멀어져 밉맵이 작아질수록 키워 잎이 성겨지지 않게 한다. */
float treeCover(float a) {
  vec2 dx = dFdx(vTreeAt.xy) * vec2(${width.toFixed(1)}, ${height.toFixed(1)});
  vec2 dy = dFdy(vTreeAt.xy) * vec2(${width.toFixed(1)}, ${height.toFixed(1)});
  return a * (1.0 + max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy)))) * 0.22);
}
vec4 treeColor() {
  vec4 c = texture(uTreeColor, vTreeAt);
  #ifdef FOREST_NEAR
    vec4 d = texture(uTreeColor, vec3(vTreeNext.xy, vTreeAt.z));
    // 색은 덮인 만큼만 섞는다(한쪽에만 있는 가지가 빈자리 색에 물들지 않게).
    float w0 = c.a * (1.0 - vTreeNext.z);
    float w1 = d.a * vTreeNext.z;
    c = vec4((c.rgb * w0 + d.rgb * w1) / max(w0 + w1, 1e-3), w0 + w1);
  #endif
  c.a = treeCover(c.a);
  return c;
}
`;

/** 노멀 그림을 읽는 데 쓰는 것(impostorColor 뒤에 잇는다). */
export const IMPOSTOR_PARS = /* glsl */ `
uniform sampler2DArray uTreeNormal;
uniform vec3 uTreeSunView;
float tLeaf;
float tOpen;
vec3 tNW;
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

/** #include <normal_fragment_maps> 뒤. tNW = 세계 노멀. */
export const IMPOSTOR_NORMAL = /* glsl */ `
normal = normalize((viewMatrix * vec4(tNW, 0.0)).xyz);
{
  // 판 그림에서는 시선 반대쪽 면이 보일 수 없다: 스치는 각의 흰 반사가 생기지 않게 시선 쪽으로 당긴다.
  vec3 v = normalize(vViewPosition);
  normal = normalize(normal + v * max(0.0, 0.3 - dot(normal, v)));
}
`;

/**
 * 가까운 나무의 빛: 감싸는 확산 + 역광에서 비치는 잎. 해에는 산 그림자를 곱하고, 전조등·투광등은 덜 받는다(갓을 씌운 등은 아래를 비춰 가지 위쪽까지 닿지 않는다).
 * lampOpen = 등이 잎 사이로 드는 정도(셰이더 식). 카메라 곁에서 비추는 전조등은 그늘을 만들지 않아, 낮게 앉은 덤불은 이것이 없으면 납작한 얼룩이 된다.
 */
export const impostorDirect = (lampOpen = 'mix( 1.0, tOpen, 0.55 )'): string => /* glsl */ `
void RE_Direct_Tree( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  float sun = step( 0.9999, dot( directLight.direction, uTreeSunView ) );
  vec3 lightColor = directLight.color * mix( 0.45 * smoothstep( 60.0, 35.0, length( geometryPosition ) ), vTreeSun.x, sun );
  float nl = dot( geometryNormal, directLight.direction );
  float wrap = 0.25 * tLeaf;
  float back = pow( saturate( dot( - geometryViewDir, directLight.direction ) ), 4.0 );
  float through = ( saturate( - nl ) * 0.3 + back ) * tLeaf * uTreeTune.z;
  reflectedLight.directDiffuse += lightColor * BRDF_Lambert( material.diffuseContribution ) * ( sun > 0.5 ? mix( 1.0, tOpen, 0.55 ) : ${lampOpen} ) * ( saturate( ( nl + wrap ) / ( 1.0 + wrap ) ) + vec3( 1.0, 1.1, 0.5 ) * through );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Tree
`;

/** 먼 나무의 빛: 해 + 하늘만(산 재질과 같은 셈). */
export const IMPOSTOR_FAR_LIGHT = /* glsl */ `
{
  vec3 albedo = BRDF_Lambert(diffuseColor.rgb);
  vec3 sky = ambientLightColor;
  #if NUM_HEMI_LIGHTS > 0
    sky += getHemisphereLightIrradiance(hemisphereLights[0], normal);
  #endif
  #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_CUBE_UV)
    sky += getIBLIrradiance(normal);
  #endif
  vec3 sun = vec3(0.0);
  #if NUM_DIR_LIGHTS > 0
    vec3 to = directionalLights[0].direction;
    float nl = dot(normal, to);
    float wrap = 0.25 * tLeaf;
    float back = pow(saturate(dot(-normalize(vViewPosition), to)), 4.0);
    float through = (saturate(-nl) * 0.3 + back) * tLeaf * uTreeTune.z;
    sun = directionalLights[0].color * vTreeSun.x * mix(1.0, tOpen, 0.55) * (saturate((nl + wrap) / (1.0 + wrap)) + vec3(1.0, 1.1, 0.5) * through);
  #endif
  reflectedLight.directDiffuse = sun * albedo;
  reflectedLight.indirectDiffuse = sky * albedo;
}
`;

export const IMPOSTOR_OCCLUSION = /* glsl */ `
reflectedLight.indirectDiffuse *= tOpen;
reflectedLight.indirectSpecular *= tOpen * tOpen * 0.5;
reflectedLight.directSpecular *= 0.0;
`;

/** 그림 파일들(같은 크기) → 층마다 한 장인 배열 텍스처. 색은 알파째 압축하고, 노멀은 화소 그대로 둔다. */
export async function impostorAtlas(renderer: WebGLRenderer, pool: AtlasPool, what: 'color' | 'normal', urls: readonly string[], w: number, h: number): Promise<CompressedArrayTexture | DataArrayTexture> {
  const ext = renderer.extensions;
  const blocks = what === 'color' && ext.has('WEBGL_compressed_texture_s3tc') && ext.has('WEBGL_compressed_texture_s3tc_srgb');
  const layers = (await Promise.all(urls.map((url) => pool.run({ kind: what === 'color' ? 'cutout' : 'plain', url: new URL(url, location.href).href, side: 0, count: 1, compress: blocks })))).flat();
  return impostorTexture(what, layers, blocks, w, h);
}

/** 푼 그림(층마다 밉) → 텍스처. blocks = 블록 압축한 것인가. */
export function impostorTexture(what: 'color' | 'normal', layers: readonly Uint8Array[][], blocks: boolean, w: number, h: number): CompressedArrayTexture | DataArrayTexture {
  const levels = layers[0]!.map((first, m) => {
    const data = new Uint8Array(first.length * layers.length);
    layers.forEach((mips, l) => data.set(mips[m]!, l * first.length));
    return { data, width: w >> m, height: h >> m };
  });
  let t: CompressedArrayTexture | DataArrayTexture;
  if (blocks) t = new CompressedArrayTexture(levels, w, h, layers.length, RGBA_S3TC_DXT5_Format as CompressedPixelFormat, UnsignedByteType);
  else {
    t = new DataArrayTexture(levels[0]!.data, w, h, layers.length);
    t.format = RGBAFormat;
    t.generateMipmaps = true;
  }
  t.colorSpace = what === 'color' ? SRGBColorSpace : NoColorSpace;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = 2;
  t.needsUpdate = true;
  return t;
}
