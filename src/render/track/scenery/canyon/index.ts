import { Group } from 'three';
import type { TrackDef } from '../../../../data/tracks/types';
import type { Track } from '../../../../sim/track/track';
import { buildVenue, venueTitle } from '../venue';
import { buildFloodlights } from '../land/floodlights';
import { LateLoads } from '../land/loading';
import type { LandScenery } from '../land/scenery';
import { spareMeshes } from '../land/spareLand';
import { canyonSite } from './site';

/** 코스를 감싸는 네모(투광등 그림·땅 그림이 같이 쓴다). */
const BOX = { x0: -1024, z0: -1024, size: 2048 } as const;
/** 구운 땅을 받지 못했을 때의 흙 색. */
const SOIL = 0xa8694a;

/** 붉은 협곡 배경. */
export function buildCanyonScenery(track: Track, def: Pick<TrackDef, 'name' | 'startS'>, seed: number): LandScenery {
  const group = new Group();
  group.name = 'canyon';
  const bakeProps = new Group();
  bakeProps.userData['keep'] = true;
  bakeProps.userData['eye'] = [track.px[0]!, track.py[0]! + 2, track.pz[0]!];
  const site = canyonSite(track, def.startS);
  const floods = buildFloodlights(track, site, BOX);
  const venue = buildVenue(track, { startS: def.startS, title: venueTitle(def), aprons: site.aprons, openEnds: true }, site, seed);
  for (const m of venue.meshes) {
    m.matrixAutoUpdate = false;
    m.renderOrder = 0.4;
  }
  const spare = spareMeshes(track, SOIL);
  group.add(floods.group, ...venue.meshes, ...spare.meshes);
  const loads = new LateLoads('협곡');
  loads.hold(Promise.resolve());
  return {
    group,
    floods,
    bakeProps,
    get ready() {
      return loads.ready;
    },
    get loaded() {
      return loads.loaded;
    },
    applyConditions() {},
    dispose() {
      loads.stop();
      for (const m of venue.meshes) m.geometry.dispose();
      for (const m of venue.materials) m.dispose();
      venue.dispose();
      spare.dispose();
      floods.dispose();
    },
  };
}
