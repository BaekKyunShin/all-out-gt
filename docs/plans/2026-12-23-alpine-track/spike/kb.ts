import { readFileSync } from 'node:fs';
import { buildTrack } from '<저장소>/src/sim/track/track';
import { CARS } from '<저장소>/src/data/cars';
import { keyboardDriver } from '<저장소>/src/sim/ai/keyboardDriver';
import { soloStartOn } from '<저장소>/src/sim/race/soloStart';
import { SoloRun } from '<저장소>/src/sim/race/soloRun';
import { Vehicle } from '<저장소>/src/sim/vehicle/vehicle';
import { SURFACE_GRIP } from '<저장소>/src/data/challenge';
import { emptyInput } from '<저장소>/src/sim/vehicle/types';
export function run() { const f = JSON.parse(readFileSync(import.meta.dirname + '/final.json', 'utf8')); const track = buildTrack({ points: f.points, defaultWidth: 14, defaultRunoff: 6, defaultRunoffSurface: 'grass' });
  for (const id of ['porsche-911-gt3-rs', 'mazda-rx7', 'bugatti-chiron-super-sport']) for (const sf of ['dry', 'wet', 'snow'] as const) { const st = soloStartOn({ track, startS: f.startS }, CARS.find((c) => c.id === id)!, sf, 0 as never); const v = new Vehicle(st.params); v.placeAt(track, st.grid.s, st.grid.lateral); v.nitro = st.nitro; const run = new SoloRun(v, st.env), kd = keyboardDriver(track, v, SURFACE_GRIP[sf]), inp = emptyInput(); let wall = 0, air = 0; for (let k = 0; k < 120 * 240 && !run.finished; k++) { kd(k, inp); const r = run.tick(inp); if (r.wall > 0) wall++; if (v.airborne) air++; } console.log(id, sf, run.lapMs, '벽', wall, '뜬틱', air); } }
