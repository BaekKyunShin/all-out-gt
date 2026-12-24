import { ShaderChunk, type Material } from 'three';

/**
 * 코앞의 차가 내 전조등에 하얗게 타지 않게 한다.
 * 게임의 전조등은 수십 m 앞 어두운 노면이 보이게 맞춘 세기라, 거리 감쇠(d^-1.6)를 그대로 쓰면 2m 앞 차는 25m 앞보다 57배 밝다.
 * 차 재질만 from(m) 안쪽의 거리를 늘려 잡아 비춘다(가까울수록 조금 더 밝은 것은 남는다). 도로·벽은 원래 감쇠 그대로다.
 * 스포트라이트에만 듣고(게임의 스포트라이트는 내 전조등뿐이다), 재질을 만들 때 정의로 고정한다(주행 중 셰이더 재컴파일 없음).
 */
export const NEAR_LIGHT = {
  /** 이 거리(m)부터는 실제 거리 그대로 비춘다. */
  from: 25,
  /** 안쪽에서 가까워질 때 밝아지는 정도(1 = 실제 감쇠, 0 = 더 밝아지지 않는다). */
  slope: 0.15,
  /** 이보다 가까우면(m) 더 밝아지지 않는다: 두 차가 맞닿아 램프가 앞차 면에 붙어도 유한하게. */
  floor: 0.1,
} as const;

/** 거리 d(m)에 있는 차를 비출 때 쓰는 거리(m). 셰이더의 같은 식과 맞춘다. */
export function headlightReach(d: number): number {
  const { from, slope, floor } = NEAR_LIGHT;
  return d < from ? from * (Math.max(d, floor) / from) ** slope : d;
}

/** 재질에 다는 정의 이름. 다른 스포트라이트로 차를 비추는 곳(차 썸네일 굽기)은 이 정의를 뗀다. */
export const NEAR_LIGHT_FLAG = 'APEX_NEAR_LIGHT';
const ATTENUATION = 'light.color *= getDistanceAttenuation( lightDistance, spotLight.distance, spotLight.decay );';
const num = (v: number): string => v.toFixed(4);
const REACH = /* glsl */ `
#ifdef ${NEAR_LIGHT_FLAG}
  if ( lightDistance < ${num(NEAR_LIGHT.from)} ) lightDistance = ${num(NEAR_LIGHT.from)} * pow( max( lightDistance, ${num(NEAR_LIGHT.floor)} ) / ${num(NEAR_LIGHT.from)}, ${num(NEAR_LIGHT.slope)} );
#endif
`;

/** three의 스포트라이트 조각에 한 번 끼워 넣는다. 표시가 없는 재질의 셰이더는 그대로다. */
function install(): void {
  const chunk = ShaderChunk.lights_pars_begin;
  if (chunk.includes(NEAR_LIGHT_FLAG)) return;
  if (!chunk.includes(ATTENUATION)) throw new Error('nearLight: three의 스포트라이트 감쇠 조각이 바뀌었다');
  ShaderChunk.lights_pars_begin = chunk.replace(ATTENUATION, `${REACH}${ATTENUATION}`);
}

/** 이 재질은 코앞에서 전조등을 받아도 타지 않는다. 처음 그리기 전에 부른다. 빛을 받지 않는 재질은 그대로 돌려준다. */
export function softenHeadlight<M extends Material>(m: M): M {
  if (!('isMeshStandardMaterial' in m)) return m;
  install();
  m.defines = { ...m.defines, [NEAR_LIGHT_FLAG]: '' };
  return m;
}

export function isHeadlightSoft(m: Material): boolean {
  return m.defines !== undefined && NEAR_LIGHT_FLAG in m.defines;
}
