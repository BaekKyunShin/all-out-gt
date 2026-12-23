import { BoxGeometry, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial } from 'three';
import type { Track } from '../../../../sim/track/track';
import { patchMaterial } from '../../../core/materialPatch';

/** W형 가드레일(아연 철판 + 기둥). 벽 충돌선 바로 바깥에 선다. */
export const RAIL = { top: 0.75, bottom: 0.44, wave: 0.06, postGap: 4, post: [0.11, 0.95, 0.14] } as const;

/** 단면: [벽에서 바깥으로(m), 높이(m)] — 물결 두 번. */
const PROFILE: readonly (readonly [number, number])[] = [
  [RAIL.wave, 0.44], [0.01, 0.475], [0.01, 0.525], [RAIL.wave, 0.565], [RAIL.wave, 0.625], [0.01, 0.665], [0.01, 0.715], [RAIL.wave, 0.75],
];

export interface Guardrail {
  rail: BufferGeometry;
  /** 기둥 발(노면 높이)의 x·y·z·방향(라디안). */
  posts: [number, number, number, number][];
}

export function buildGuardrail(track: Track): Guardrail {
  const n = track.count;
  const every = Math.max(1, Math.round(2 / track.spacing));
  const pos: number[] = [];
  const nor: number[] = [];
  const index: number[] = [];
  const posts: Guardrail['posts'] = [];
  const point = (i: number, side: number, out: number): [number, number, number] => {
    const l = Math.hypot(track.lx[i]!, track.lz[i]!);
    const wall = side > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
    const d = side * (wall + out);
    // 노면 높이: 도로 폭 밖은 가장자리 높이로 평평하다(roadMesh의 surfaceY).
    const y = track.py[i]! + (side * track.halfWidth[i]! * track.ly[i]!) / l;
    return [track.px[i]! + (track.lx[i]! / l) * d, y, track.pz[i]! + (track.lz[i]! / l) * d];
  };
  const rows = Math.ceil(n / every);
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    // 면마다 노멀이 다르게(꺾인 철판) 줄마다 꼭짓점을 따로 둔다.
    for (let r = 0; r <= rows; r++) {
      const i = (r * every) % n;
      const row = r === rows ? 0 : i;
      const lx = (track.lx[row]! / Math.hypot(track.lx[row]!, track.lz[row]!)) * side;
      const lz = (track.lz[row]! / Math.hypot(track.lx[row]!, track.lz[row]!)) * side;
      for (let q = 0; q < PROFILE.length - 1; q++) {
        const [o0, h0] = PROFILE[q]!;
        const [o1, h1] = PROFILE[q + 1]!;
        const len = Math.hypot(o1 - o0, h1 - h0);
        // 도로 쪽을 보는 면 방향.
        const out = -(h1 - h0) / len;
        const up = (o1 - o0) / len;
        for (const [o, h] of [[o0, h0], [o1, h1]] as const) {
          const p = point(row, side, o + 0.02);
          pos.push(p[0], p[1] + h, p[2]);
          nor.push(lx * out, up, lz * out);
        }
      }
    }
    const w = (PROFILE.length - 1) * 2;
    for (let r = 0; r < rows; r++) {
      for (let q = 0; q < w; q += 2) {
        const a = base + r * w + q;
        const c = a + w;
        if (side > 0) index.push(a, c, a + 1, a + 1, c, c + 1);
        else index.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }
    const gap = Math.round(RAIL.postGap / track.spacing);
    for (let i = 0; i < n; i += gap) {
      const p = point(i, side, 0.17);
      posts.push([p[0], p[1], p[2], Math.atan2(track.lx[i]!, track.lz[i]!)]);
    }
  }
  const rail = new BufferGeometry();
  rail.setAttribute('position', new Float32BufferAttribute(pos, 3));
  rail.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  rail.setIndex(index);
  rail.computeBoundingSphere();
  return { rail, posts };
}

/** 가드레일 메시. 반환한 dispose로 자원을 버린다. */
export function guardrailGroup(track: Track): { group: Group; dispose(): void } {
  const { rail, posts } = buildGuardrail(track);
  const metal = patchMaterial(new MeshStandardMaterial({ color: 0x9ea4a6, metalness: 0.7, roughness: 0.52, side: DoubleSide }), {
    key: 'alps-rail',
    fragmentAfter: [['#include <color_fragment>', 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.85, 0.9), uSnow * 0.35);']],
  });
  const group = new Group();
  const beam = new Mesh(rail, metal);
  const box = new BoxGeometry(...RAIL.post).translate(0, RAIL.post[1] / 2 - 0.25, 0);
  const pole = new InstancedMesh(box, metal, posts.length);
  const m = new Matrix4();
  posts.forEach(([x, y, z, yaw], k) => pole.setMatrixAt(k, m.makeRotationY(yaw).setPosition(x, y, z)));
  pole.computeBoundingSphere();
  for (const o of [beam, pole]) {
    o.castShadow = true;
    o.receiveShadow = true;
    group.add(o);
  }
  beam.userData['probeWorthy'] = true;
  pole.userData['probeWorthy'] = false;
  return {
    group,
    dispose() {
      rail.dispose();
      box.dispose();
      pole.dispose();
      metal.dispose();
    },
  };
}
