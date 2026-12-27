import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial } from 'three';
import type { Track } from '../../../../sim/track/track';
import { patchMaterial } from '../../../core/materialPatch';
import { buildRunoffGeometry } from '../../roadMesh';

/** 코스 둘레의 칸(m)과, 그 바깥에서 칸이 넓어지는 비율 · 닿는 거리(m). */
const CELL = 9;
const GROW = 1.35;
const REACH = 5000;
/** 길가의 둑(가파름 · 그 폭 m) 뒤로 완만히 오르는 비탈과 그 끝 높이(m) · 노면보다 이만큼(m) 낮게. */
const BANK = { slope: 1, width: 14 } as const;
const SLOPE = 0.3;
const RISE = 90;
const UNDER = 0.3;

/** 가운데는 고른 칸, 바깥은 점점 넓은 칸. */
function rows(lo: number, hi: number): Float32Array {
  const at: number[] = [];
  for (let v = lo; v < hi + CELL; v += CELL) at.push(v);
  for (let step = CELL * GROW, out = 0; out < REACH; step *= GROW) {
    out += step;
    at.unshift(lo - out);
    at.push(at[at.length - 1]! + step);
  }
  return Float32Array.from(at);
}

/**
 * 구운 땅을 받지 못했을 때 대신 까는 땅: 길을 따라가는 낮은 골짜기. 길 둘레에서는 노면 바로 아래, 멀어질수록 완만히 오른다.
 * 높이 = 모든 길 자리에서 오르는 비탈 가운데 가장 낮은 것 → 어느 길도 덮지 않는다.
 */
export function spareLand(track: Track): { geometry: BufferGeometry; height(x: number, z: number): number } {
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  const spots: number[] = [];
  const every = Math.max(1, Math.round(6 / track.spacing));
  for (let i = 0; i < track.count; i++) {
    const [x, z] = [track.px[i]!, track.pz[i]!];
    lo[0] = Math.min(lo[0]!, x);
    lo[1] = Math.min(lo[1]!, z);
    hi[0] = Math.max(hi[0]!, x);
    hi[1] = Math.max(hi[1]!, z);
    // 기울어진 노면은 낮은 쪽 가장자리까지 친다.
    if (i % every === 0) spots.push(x, track.py[i]!, z, Math.max(track.wallLeft[i]!, track.wallRight[i]!) + CELL * Math.SQRT2 + 3);
  }
  const xs = rows(lo[0]! - 60, hi[0]! + 60);
  const zs = rows(lo[1]! - 60, hi[1]! + 60);
  const nx = xs.length;
  const position = new Float32Array(nx * zs.length * 3);
  for (let k = 0, at = 0; k < zs.length; k++) {
    for (let j = 0; j < nx; j++, at += 3) {
      let h = Infinity;
      for (let s = 0; s < spots.length; s += 4) {
        const y = spots[s + 1]!;
        if (y >= h) continue;
        const dx = xs[j]! - spots[s]!;
        const dz = zs[k]! - spots[s + 2]!;
        const away = Math.max(0, Math.sqrt(dx * dx + dz * dz) - spots[s + 3]!);
        const up = SLOPE * away;
        h = Math.min(h, y + BANK.slope * Math.min(away, BANK.width) + (RISE * up) / (RISE + up));
      }
      position[at] = xs[j]!;
      position[at + 1] = h - UNDER;
      position[at + 2] = zs[k]!;
    }
  }
  const index: number[] = [];
  for (let k = 0; k + 1 < zs.length; k++) {
    for (let j = 0; j + 1 < nx; j++) {
      const a = k * nx + j;
      index.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const cell = (v: Float32Array, x: number): number => {
    let k = 0;
    while (k < v.length - 2 && v[k + 1]! <= x) k++;
    return k;
  };
  return {
    geometry,
    height(x, z) {
      const j = cell(xs, x);
      const k = cell(zs, z);
      const u = (x - xs[j]!) / (xs[j + 1]! - xs[j]!);
      const v = (z - zs[k]!) / (zs[k + 1]! - zs[k]!);
      const y = (dj: number, dk: number): number => position[((k + dk) * nx + j + dj) * 3 + 1]!;
      // 세모 둘(a, a+nx, a+1)·(a+1, a+nx, a+nx+1)
      return u + v <= 1 ? y(0, 0) + (y(1, 0) - y(0, 0)) * u + (y(0, 1) - y(0, 0)) * v : y(1, 1) + (y(0, 1) - y(1, 1)) * (1 - u) + (y(1, 0) - y(1, 1)) * (1 - v);
    },
  };
}

/** 대신 까는 땅의 메시: 갓길 띠와 골짜기. 그 서킷 땅의 색 하나(눈이 오면 희다). */
export function spareMeshes(track: Track, color: number): { meshes: Mesh[]; dispose(): void } {
  const material = patchMaterial(new MeshStandardMaterial({ color, roughness: 1 }), {
    key: 'alps-spare',
    fragmentAfter: [['#include <color_fragment>', 'diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.3 * uWetness), vec3(0.80, 0.83, 0.88), uSnow * 0.9);']],
  });
  const geometries = [buildRunoffGeometry(track), spareLand(track).geometry];
  const meshes = geometries.map((g) => {
    const m = new Mesh(g, material);
    m.name = 'spare';
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.renderOrder = 1;
    m.userData['probeWorthy'] = false;
    return m;
  });
  return {
    meshes,
    dispose() {
      for (const g of geometries) g.dispose();
      material.dispose();
    },
  };
}
