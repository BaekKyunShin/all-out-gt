import { BoxGeometry, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import type { Track } from '../../../../sim/track/track';
import { patchMaterial } from '../../../core/materialPatch';
import { floodlit, type FloodUniforms } from './floodlights';

/** W형 가드레일(아연 철판 + 기둥). 벽 충돌선 바로 바깥에 선다. */
export const RAIL = { top: 0.75, bottom: 0.44, wave: 0.06, postGap: 4, post: [0.11, 0.95, 0.14] } as const;

/** 단면: [벽에서 바깥으로(m), 높이(m)] — 물결 두 번. */
const PROFILE: readonly (readonly [number, number])[] = [
  [RAIL.wave, 0.44], [0.01, 0.475], [0.01, 0.525], [RAIL.wave, 0.565], [RAIL.wave, 0.625], [0.01, 0.665], [0.01, 0.715], [RAIL.wave, 0.75],
];

export interface Guardrail {
  /** 철판과 기둥(한 번에 그린다). */
  rail: BufferGeometry;
  /** 앞쪽 꼭짓점 몇 개가 철판인가(나머지는 기둥). */
  beam: number;
  /** 기둥 수. */
  posts: number;
}

/** 한 토막의 길이(m): 화면 밖 토막은 그리지 않는다. */
const PIECE = 150;

export function buildGuardrail(track: Track): Guardrail[] {
  const count = Math.round(track.length / PIECE);
  const every = Math.max(1, Math.round(2 / track.spacing));
  const at = (k: number): number => Math.round((k * track.count) / count / every) * every;
  return Array.from({ length: count }, (_, k) => piece(track, every, at(k), k === count - 1 ? track.count : at(k + 1)));
}

function piece(track: Track, every: number, from: number, to: number): Guardrail {
  const n = track.count;
  const pos: number[] = [];
  const nor: number[] = [];
  const index: number[] = [];
  const posts: [number, number, number, number][] = [];
  const point = (i: number, side: number, out: number): [number, number, number] => {
    const l = Math.hypot(track.lx[i]!, track.lz[i]!);
    const wall = side > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
    const d = side * (wall + out);
    // 노면 높이: 도로 폭 밖은 가장자리 높이로 평평하다(roadMesh의 surfaceY).
    const y = track.py[i]! + (side * track.halfWidth[i]! * track.ly[i]!) / l;
    return [track.px[i]! + (track.lx[i]! / l) * d, y, track.pz[i]! + (track.lz[i]! / l) * d];
  };
  const rows = Math.ceil((to - from) / every);
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    // 면마다 노멀이 다르게(꺾인 철판) 줄마다 꼭짓점을 따로 둔다.
    for (let r = 0; r <= rows; r++) {
      const row = Math.min(to, from + r * every) % n;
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
    for (let i = Math.ceil(from / gap) * gap; i < to; i += gap) {
      const p = point(i, side, 0.17);
      posts.push([p[0], p[1], p[2], Math.atan2(track.lx[i]!, track.lz[i]!)]);
    }
  }
  const beam = pos.length / 3;
  const box = new BoxGeometry(...RAIL.post).translate(0, RAIL.post[1] / 2 - 0.25, 0);
  const bp = box.getAttribute('position');
  const bn = box.getAttribute('normal');
  for (const [x, y, z, yaw] of posts) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const base = pos.length / 3;
    for (let k = 0; k < bp.count; k++) {
      pos.push(x + bp.getX(k) * c + bp.getZ(k) * s, y + bp.getY(k), z - bp.getX(k) * s + bp.getZ(k) * c);
      nor.push(bn.getX(k) * c + bn.getZ(k) * s, bn.getY(k), -bn.getX(k) * s + bn.getZ(k) * c);
    }
    for (const q of box.index!.array) index.push(base + q);
  }
  const rail = new BufferGeometry();
  rail.setAttribute('position', new Float32BufferAttribute(pos, 3));
  rail.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  rail.setIndex(index);
  rail.computeBoundingSphere();
  return { rail, beam, posts: posts.length };
}

/** 반사 표지: 기둥 두 개마다 레일 위에 세운 작은 판. 달려오는 차를 마주 본다. */
export function buildReflectors(track: Track): { geometry: BufferGeometry; count: number } {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const gap = Math.round((RAIL.postGap * 2) / track.spacing);
  const [w, h] = [0.06, 0.15];
  let count = 0;
  for (let i = 0; i + gap / 2 < track.count; i += gap) {
    const l = Math.hypot(track.lx[i]!, track.lz[i]!);
    const [lx, lz] = [track.lx[i]! / l, track.lz[i]! / l];
    for (const side of [1, -1]) {
      const d = side * ((side > 0 ? track.wallLeft[i]! : track.wallRight[i]!) + 0.1);
      const y = track.py[i]! + (side * track.halfWidth[i]! * track.ly[i]!) / l + RAIL.top - 0.02;
      const base = pos.length / 3;
      // 뒤에서 오는 차가 볼 때 왼쪽이 도로의 왼쪽이다.
      for (const [a, b] of [[1, 0], [-1, 0], [-1, 1], [1, 1]] as const) {
        pos.push(track.px[i]! + lx * (d + a * w), y + b * h, track.pz[i]! + lz * (d + a * w));
        // 앞 = 왼쪽을 위로 돌린 것(−lz, lx) → 마주 보는 쪽은 그 반대.
        nor.push(lz, 0, -lx);
        uv.push((a + 1) / 2, b);
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
      count++;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return { geometry, count };
}

/** 검은 판 가운데의 흰 반사 유리. 밤에는 전조등이 닿는 만큼(앞쪽 · 거리) 카메라로 되돌아온다. */
function reflectorMaterial(): MeshStandardMaterial {
  return patchMaterial(new MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0, side: DoubleSide }), {
    key: 'alps-reflector',
    vertexHeader: 'varying vec2 vPlate;',
    vertexAfter: [['#include <begin_vertex>', 'vPlate = uv;']],
    fragmentHeader: 'varying vec2 vPlate;',
    fragmentAfter: [
      ['#include <color_fragment>', 'float glass = step(0.2, vPlate.x) * step(vPlate.x, 0.8) * step(0.35, vPlate.y) * step(vPlate.y, 0.92);\ndiffuseColor.rgb = mix(vec3(0.03), vec3(0.72, 0.74, 0.76), glass);'],
      ['#include <emissivemap_fragment>', `
float beam = smoothstep(0.8, 0.98, normalize(vViewPosition).z) * exp(-length(vViewPosition) / 110.0);
totalEmissiveRadiance += vec3(1.0, 0.97, 0.9) * glass * beam * uStreetLights * 2.6 * step(0.0, dot(normal, normalize(vViewPosition)));`],
    ],
  });
}

/** 가드레일 메시. 반환한 dispose로 자원을 버린다. */
export function guardrailGroup(track: Track, floods?: FloodUniforms): { group: Group; dispose(): void } {
  const metal = patchMaterial(new MeshStandardMaterial({ color: 0x9ea4a6, metalness: 0.7, roughness: 0.52, side: DoubleSide }), {
    key: 'alps-rail',
    fragmentAfter: [['#include <color_fragment>', 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.85, 0.9), uSnow * 0.35);']],
  });
  if (floods) floodlit(metal, floods, true);
  const group = new Group();
  group.name = 'guardrail';
  const pieces = buildGuardrail(track);
  for (const { rail } of pieces) {
    const mesh = new Mesh(rail, metal);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData['probeWorthy'] = true;
    group.add(mesh);
  }
  const plates = new Mesh(buildReflectors(track).geometry, reflectorMaterial());
  plates.name = 'reflectors';
  plates.userData['probeWorthy'] = false;
  group.add(plates);
  return {
    group,
    dispose() {
      plates.geometry.dispose();
      plates.material.dispose();
      for (const p of pieces) p.rail.dispose();
      metal.dispose();
    },
  };
}
