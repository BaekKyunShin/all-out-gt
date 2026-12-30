import { Color, ShaderChunk, Vector3, type Material, type WebGLProgramParametersWithUniforms } from 'three';

/**
 * 모든 자체 재질이 공유하는 전역 유니폼(같은 객체를 참조하므로 한 번 바꾸면 전체에 반영).
 * - 태양 쪽으로 물드는 안개(노을에 해 쪽 하늘이 주황빛)
 * - 시간·젖음·눈 덮임 같은 날씨 값
 */
export const GLOBAL_UNIFORMS = {
  uTime: { value: 0 },
  uFogSunColor: { value: new Color(1, 1, 1) },
  /** 뷰 공간의 태양 방향(카메라가 돌 때마다 갱신). */
  uFogSunDirView: { value: new Vector3(0, 1, 0) },
  uWetness: { value: 0 },
  uSnow: { value: 0 },
  /** 0~1: 건물 창문 불빛(밤 1). */
  uWindowLights: { value: 0 },
  /** 0~1: 가로등 세기(밤 1). */
  uStreetLights: { value: 0 },
  /** 뒤 램프의 빛: 전조등을 켠 미등 · 브레이크등(Conditions.tailLight). 차마다 불을 켤 때 읽는다(lampLevels). */
  uTailLight: { value: [0.42, 11] as readonly [number, number] },
};

const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  // APEX_FOG_SCALE: 안개 거리 배수(먼 스카이라인처럼 형체가 남아야 하는 먼 물체만 1보다 작게).
  #ifdef APEX_FOG_SCALE
    float apexFogDepth = vFogDepth * APEX_FOG_SCALE;
  #else
    float apexFogDepth = vFogDepth;
  #endif
  #ifdef FOG_EXP2
    // 음수 밀도 = 지수 안개(공기층, TrackLook.hazeM): 몇 km 밖 산이 서서히 옅어진다.
    // 얇은 삼각형에 걸친 픽셀은 MSAA가 거리를 큰 음수로 튀게 한다 → 0에서 막지 않으면 exp가 무한대가 되어 번짐이 화면을 검게 덮는다.
    float fogFactor = 1.0 - exp( fogDensity < 0.0 ? fogDensity * max( apexFogDepth, 0.0 ) : - fogDensity * fogDensity * apexFogDepth * apexFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, apexFogDepth );
  #endif
  #ifdef APEX_FOG_SUN
    float apexSun = pow( max( dot( normalize( - vViewPosition ), uFogSunDirView ), 0.0 ), 6.0 );
    vec3 apexFogColor = mix( fogColor, uFogSunColor, apexSun );
  #else
    vec3 apexFogColor = fogColor;
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, apexFogColor, fogFactor );
#endif
`;

const FOG_PARS = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  #ifdef APEX_FOG_SUN
    uniform vec3 uFogSunColor;
    uniform vec3 uFogSunDirView;
  #endif
#endif
`;

let installed = false;

/** three 기본 안개 조각을 태양 방향 안개로 바꾼다(앱 시작 시 한 번). */
export function installFogChunks(): void {
  if (installed) return;
  installed = true;
  ShaderChunk.fog_fragment = FOG_FRAGMENT;
  ShaderChunk.fog_pars_fragment = FOG_PARS;
}

export interface PatchOptions {
  /** 추가 유니폼(재질 전용). */
  uniforms?: Record<string, { value: unknown }>;
  /** 프래그먼트 셰이더 main 앞에 넣을 코드(함수·varying 선언). */
  fragmentHeader?: string;
  vertexHeader?: string;
  /** [찾을 조각, 바꿀 코드] — 찾을 조각 바로 뒤에 넣는다. */
  fragmentAfter?: [string, string][];
  vertexAfter?: [string, string][];
  /** [찾을 조각, 대신할 코드] — 조각을 통째로 바꾼다(미리 구운 빛을 쓰는 재질이 조명 계산을 건너뛸 때). */
  fragmentReplace?: [string, string][];
  /** 셰이더 캐시 구분용 이름(같은 이름은 같은 프로그램 공유). */
  key: string;
}

/**
 * 표준·물리 재질에 전역 유니폼과 추가 셰이더 코드를 넣는다.
 * vViewPosition이 있는 조명 재질에만 태양 방향 안개를 켠다.
 */
export function patchMaterial<M extends Material>(material: M, opts: PatchOptions): M {
  installFogChunks();
  const lit = 'isMeshStandardMaterial' in material;
  material.defines = { ...(material.defines ?? {}), ...(lit ? { APEX_FOG_SUN: '' } : {}) };
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, GLOBAL_UNIFORMS, opts.uniforms ?? {});
    const globals = 'uniform float uTime;\nuniform float uWetness;\nuniform float uSnow;\nuniform float uWindowLights;\nuniform float uStreetLights;\n';
    shader.vertexShader = globals + (opts.vertexHeader ?? '') + '\n' + shader.vertexShader;
    shader.fragmentShader = globals + (opts.fragmentHeader ?? '') + '\n' + shader.fragmentShader;
    for (const [find, code] of opts.vertexAfter ?? []) {
      if (!shader.vertexShader.includes(find)) throw new Error(`patchMaterial(${opts.key}): vertex에 ${find} 없음`);
      shader.vertexShader = shader.vertexShader.replace(find, `${find}\n${code}`);
    }
    for (const [find, code] of opts.fragmentAfter ?? []) {
      if (!shader.fragmentShader.includes(find)) throw new Error(`patchMaterial(${opts.key}): fragment에 ${find} 없음`);
      shader.fragmentShader = shader.fragmentShader.replace(find, `${find}\n${code}`);
    }
    for (const [find, code] of opts.fragmentReplace ?? []) {
      if (!shader.fragmentShader.includes(find)) throw new Error(`patchMaterial(${opts.key}): fragment에 ${find} 없음`);
      shader.fragmentShader = shader.fragmentShader.replace(find, code);
    }
  };
  material.customProgramCacheKey = () => opts.key;
  return material;
}
