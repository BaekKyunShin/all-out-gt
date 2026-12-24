// 바위 자리: 깎은 벽 밑과 길가 풀밭 → public/assets/alps/boulders.bin. 모델은 해안 방파석과 같은 스캔(public/assets/props/rock_*.glb).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findBoulders, packBoulders } from '../../../src/render/track/scenery/alpine/bake/boulders.ts';
import { OUT } from '../lib.mjs';
import { loadRaster } from './store.mjs';

export async function boulders() {
  const list = findBoulders({ height: loadRaster('near1'), cut: loadRaster('cut1'), away: loadRaster('away1') });
  writeFileSync(join(OUT, 'alps', 'boulders.bin'), packBoulders(list));
  console.log(`바위 ${list.length} · 1m 넘는 것 ${list.filter((b) => b.size > 1).length}`);
}
