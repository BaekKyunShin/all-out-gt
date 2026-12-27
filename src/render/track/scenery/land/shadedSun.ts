import { ShaderChunk } from 'three';

/** 해(방향광)에만 곱하는 그늘을 끼운 three 조명 조각: 전조등·투광등은 산 그늘 속에서도 그대로다. */
export function shadedSunBegin(shade: string): string {
  const call = 'getDirectionalLightInfo( directionalLight, directLight );';
  const chunk = ShaderChunk.lights_fragment_begin;
  if (!chunk.includes(call)) throw new Error('shadedSunBegin: 방향광 계산을 찾지 못함');
  return chunk.replace(call, `${call}\n\t\tdirectLight.color *= ${shade};`);
}
