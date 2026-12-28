import { Group, Mesh, type MeshStandardMaterial } from 'three';
import type { Track } from '../../../../sim/track/track';
import { STYLES, boardGeometry, ribbonGeometry, type SignKind } from './geometry';
import { loadSignTextures, signFaceMaterial, signMetalMaterial } from './material';
import { planBoards, planRibbon, sharpCorners } from './plan';

export type { SignKind } from './geometry';

/** 급한 코너 바깥쪽의 방향 표지판. lit: 실제 지형의 투광등·산그늘을 입히는 재질 덧씌우기. 한 서킷에 그리기 두 번. */
export function buildCornerSigns(track: Track, kind: SignKind, lit: <M extends MeshStandardMaterial>(m: M) => M = (m) => m): { group: Group; dispose(): void } {
  const corners = sharpCorners(track);
  const style = STYLES[kind];
  const { face, metal } = style.posts.length > 0
    ? boardGeometry(corners.flatMap((c) => planBoards(track, c)), style)
    : ribbonGeometry(corners.map((c) => ({ points: planRibbon(track, c), turn: c.turn })), style);
  const tex = loadSignTextures();
  const faceMat = lit(signFaceMaterial(kind, tex));
  const metalMat = lit(signMetalMaterial(kind));
  const group = new Group();
  group.name = 'cornerSigns';
  const add = (mesh: Mesh, name: string, cast: boolean): void => {
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.userData['probeWorthy'] = false;
    group.add(mesh);
  };
  add(new Mesh(face, faceMat), 'signFaces', false);
  add(new Mesh(metal, metalMat), 'signMetal', true);
  return {
    group,
    dispose() {
      face.dispose();
      metal.dispose();
      faceMat.dispose();
      metalMat.dispose();
      tex.sheet.dispose();
      tex.grime.dispose();
    },
  };
}
