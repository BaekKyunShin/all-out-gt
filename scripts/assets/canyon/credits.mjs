// 붉은 협곡에 쓴 자료의 출처를 public/assets/credits.json에 적는다(게임 안 크레딧 화면이 그대로 읽는다).
import { addCredit, polyHavenAuthors } from '../lib.mjs';
import { SOURCES } from './photos.mjs';

const PUBLIC = 'Public domain (U.S. Government work)';
const TERRAIN = [
  { key: 'terrain-canyon-lidar', title: '3DEP Lidar · 1 m DEM (Grand County, Utah)', authors: ['U.S. Geological Survey'], source: 'https://www.usgs.gov/3d-elevation-program', license: PUBLIC },
  { key: 'terrain-canyon-imagery', title: 'National Agriculture Imagery Program (Grand County, Utah)', authors: ['USDA Farm Production and Conservation'], source: 'https://www.usgs.gov/centers/eros/science/usgs-eros-archive-aerial-photography-national-agriculture-imagery-program-naip', license: PUBLIC },
];
const SCANS = ['cliff_side', 'red_laterite_soil_stones', 'red_sand'];

export async function credits() {
  for (const e of TERRAIN) addCredit(e);
  for (const [id, { title, author, license, page }] of Object.entries(SOURCES)) if (page) addCredit({ key: `texture-canyon-${id}`, title: title.replace(/\.jpg$/, ''), authors: [author], source: page, license });
  for (const id of SCANS) addCredit({ key: `texture-canyon-${id}`, title: id, authors: await polyHavenAuthors(id), source: `https://polyhaven.com/a/${id}`, license: 'CC0' });
  console.log(`출처 ${TERRAIN.length + Object.values(SOURCES).filter((s) => s.page).length + SCANS.length}건`);
}
