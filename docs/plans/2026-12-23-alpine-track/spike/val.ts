import { readFileSync } from 'node:fs';
import { buildTrack } from '<저장소>/src/sim/track/track';
import { buildRacingLine } from '<저장소>/src/sim/ai/racingLine';
import { testLap } from '<저장소>/src/sim/ai/testDriver';
import { CARS } from '<저장소>/src/data/cars';
import { aiLap } from './core';
import { keyboardDriver } from '<저장소>/src/sim/ai/keyboardDriver';
import { soloStartOn } from '<저장소>/src/sim/race/soloStart';
import { SoloRun } from '<저장소>/src/sim/race/soloRun';
export function run(a: string[]) {
  const f = JSON.parse(readFileSync(import.meta.dirname + '/' + (a[2] ?? 'final.json'), 'utf8'));
  const t = buildTrack({ points: f.points, defaultWidth: 14, defaultRunoff: 6, defaultRunoffSurface: 'grass' });
  const l = buildRacingLine(t, { margin: 1.5, lateralAccel: 10, brakeAccel: 9, topSpeed: 90 });
  const g = Number(a[1] ?? 1);
  CARS.forEach((c, i) => { if (i % 4 !== Number(a[0])) return; const r = testLap(t, f.startS, c.id, g), q = aiLap(t, c.id, f.startS, l, g);
    console.log(g, c.id.padEnd(28), `시험 ${r.time.toFixed(1)} 벽${r.wallHits} | AI ${q.time.toFixed(1)} 벽${q.hits} 뜬틱${q.air} @${q.at.join(',')}`); });
}
