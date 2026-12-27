import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, DataTexture, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, NoColorSpace, RGFormat, ShaderChunk, UnsignedByteType, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '../../../../sim/track/track';
import { patchMaterial } from '../../../core/materialPatch';
import type { LampHead } from '../../lampLights';
import { sideStrip } from '../venueLayout';
import type { LandSite } from './site';

/**
 * 밤의 투광등: 출발 직선(관중석 지붕 · 피트 차양)과 헤어핀 바깥쪽 등주.
 * 노면·땅·난간은 미리 셈한 그림 한 장(floodMap)으로 밝히고, 차에는 가장 가까운 등 몇 개를 점광원(LampLights)으로 켠다.
 * 밝기의 단위는 「색 × 밝기 = 화면에 나가는 빛」.
 */
export const FLOOD = {
  /** 이보다 멀면 닿지 않는다(m). */
  reach: 62,
  /** 그림 한 칸이 담는 가장 밝은 값. */
  max: 4,
  /** 등주: 높이 · 가드레일 바깥으로 · 간격(m). */
  mast: { height: 11.5, out: 1.5, every: 32 },
  color: [1, 0.95, 0.86],
} as const;

/** 등 하나가 비추는 것: 머리 자리 · 겨눈 곳 · 세기. */
export interface FloodHead {
  x: number;
  y: number;
  z: number;
  ax: number;
  ay: number;
  az: number;
  power: number;
}

export interface FloodMast {
  index: number;
  side: 1 | -1;
  x: number;
  y: number;
  z: number;
  /** 도로를 보는 방향(라디안, y축 둘레). */
  yaw: number;
}

export interface FloodPlan {
  heads: FloodHead[];
  masts: FloodMast[];
  spots: LampHead[];
}

/** 굽은 곳: 반지름이 이보다 작고 이보다 길게 이어지면 헤어핀이다. */
const HAIRPIN = { radius: 62, length: 30, bridge: 25 } as const;

/** 헤어핀 구간 [시작, 끝] 샘플 번호와 굽는 쪽(왼쪽 +). */
function hairpins(track: Track): { from: number; to: number; turn: 1 | -1 }[] {
  const out: { from: number; to: number; turn: 1 | -1 }[] = [];
  for (let i = 0; i < track.count; i++) {
    const c = track.curvature[i]!;
    if (Math.abs(c) < 1 / HAIRPIN.radius) continue;
    const turn = c > 0 ? 1 : -1;
    const last = out[out.length - 1];
    if (last && last.turn === turn && (i - last.to) * track.spacing < HAIRPIN.bridge) last.to = i;
    else out.push({ from: i, to: i, turn });
  }
  return out.filter((h) => (h.to - h.from) * track.spacing > HAIRPIN.length);
}

/** 노면 가운데에서 옆으로 d(왼쪽 +)·위로 h. */
function beside(track: Track, i: number, d: number, h: number): [number, number, number] {
  const l = Math.hypot(track.lx[i]!, track.lz[i]!);
  return [track.px[i]! + (track.lx[i]! / l) * d, track.py[i]! + h, track.pz[i]! + (track.lz[i]! / l) * d];
}

export function planFloods(track: Track, site: Pick<LandSite, 'grandstands' | 'aprons' | 'pit'>): FloodPlan {
  const heads: FloodHead[] = [];
  const masts: FloodMast[] = [];
  const spots: LampHead[] = [];
  const head = (p: readonly [number, number, number], a: readonly [number, number, number], power: number): void => void heads.push({ x: p[0], y: p[1], z: p[2], ax: a[0], ay: a[1], az: a[2], power });

  // 관중석 지붕 끝의 투광등(venue.ts buildStand와 같은 자리)이 도로 건너편을 겨눈다.
  for (const s of site.grandstands) {
    const f = sideStrip(track, s.index0, s.index1, s.side);
    const n = Math.max(2, Math.round(f.length / 11));
    const y = Math.max(f.y0, f.y1) - 0.06 + 13.3;
    const at = (x: number, z: number, h: number): [number, number, number] => [f.ox + f.ux * x + f.vx * z, h, f.oz + f.uz * x + f.vz * z];
    for (let k = 1; k < n; k++) {
      const x = (k * f.length) / n;
      const ground = f.y0 + ((f.y1 - f.y0) * x) / f.length;
      head(at(x, 1.1, y), at(x, -23, ground), 400);
      if (k % 3 === 2) {
        const [hx, hy, hz] = at(x, 1.1, y);
        spots.push({ headX: hx, headY: hy, headZ: hz, cd: 1500 });
      }
    }
  }
  // 피트 차양 밑 등: 차고 앞과 그쪽 도로 가장자리.
  const stands = new Set(site.grandstands.map((s) => s.side));
  for (const a of site.aprons.filter((p) => !stands.has(p.side))) {
    const f = sideStrip(track, a.index0, a.index1, a.side);
    for (let x = 4.6; x < f.length - 2; x += 9.2) {
      const y = f.y0 + ((f.y1 - f.y0) * x) / f.length;
      const at = (z: number, h: number): [number, number, number] => [f.ox + f.ux * x + f.vx * z, y + h, f.oz + f.uz * x + f.vz * z];
      head(at(2, 4.6), at(-3, 0), 24);
    }
  }
  // 헤어핀 등주: 바깥쪽 가드레일 뒤에서 도로 가운데를 겨눈다.
  for (const h of hairpins(track)) {
    const side = -h.turn as 1 | -1;
    const span = (h.to - h.from) * track.spacing;
    const n = Math.max(2, Math.round(span / FLOOD.mast.every) + 1);
    for (let k = 0; k < n; k++) {
      const i = Math.round(h.from + ((h.to - h.from) * k) / (n - 1)) % track.count;
      const wall = side > 0 ? track.wallLeft[i]! : track.wallRight[i]!;
      const foot = beside(track, i, side * (wall + FLOOD.mast.out), 0);
      const lens = beside(track, i, side * (wall + FLOOD.mast.out - 0.5), FLOOD.mast.height);
      const aim = beside(track, i, -side * 3, 0);
      masts.push({ index: i, side, x: foot[0], y: foot[1], z: foot[2], yaw: Math.atan2(aim[0] - foot[0], aim[2] - foot[2]) });
      head(lens, aim, 700);
      spots.push({ headX: lens[0], headY: lens[1], headZ: lens[2], cd: 1500 });
    }
  }
  return { heads, masts, spots };
}

/** 겨눈 쪽에서 벗어날수록 어두워지는 정도. */
const BEAM = 1.6;

function one(l: FloodHead, x: number, y: number, z: number): number {
  const [dx, dy, dz] = [x - l.x, y - l.y, z - l.z];
  const d2 = dx * dx + dy * dy + dz * dz;
  const r2 = FLOOD.reach * FLOOD.reach;
  if (dy >= -0.5 || d2 >= r2) return 0;
  const [ax, ay, az] = [l.ax - l.x, l.ay - l.y, l.az - l.z];
  const d = Math.sqrt(d2);
  const c = (dx * ax + dy * ay + dz * az) / (d * Math.sqrt(ax * ax + ay * ay + az * az));
  if (c <= 0) return 0;
  // 닿는 끝에서 부드럽게 0으로.
  const edge = (1 - (d2 / r2) ** 2) ** 2;
  return (l.power * c ** BEAM * -dy * edge) / (d2 * d);
}

/** 수평면이 받는 투광등 밝기. */
export function floodAt(heads: readonly FloodHead[], x: number, y: number, z: number): number {
  let sum = 0;
  for (const l of heads) sum += one(l, x, y, z);
  return sum;
}

/** 위에서 내려다본 빛 그림(한 변 n칸, 값 = √(밝기 ÷ FLOOD.max)). 높이는 가장 가까운 노면을 따른다. */
export function bakeFloods(plan: FloodPlan, track: Track, box: { x0: number; z0: number; size: number }, n: number): Uint8Array {
  const cell = box.size / n;
  const sum = new Float32Array(n * n);
  const R = FLOOD.reach;
  for (const l of plan.heads) {
    // 등 둘레 노면의 기울기: 겨눈 곳에서 가장 가까운 도로 샘플을 지나는 평면.
    let near = 0;
    let best = Infinity;
    for (let i = 0; i < track.count; i += 2) {
      const d = (track.px[i]! - l.ax) ** 2 + (track.pz[i]! - l.az) ** 2;
      if (d < best) [best, near] = [d, i];
    }
    const h = Math.hypot(track.tx[near]!, track.tz[near]!);
    const [gx, gz] = [(track.ty[near]! * track.tx[near]!) / (h * h), (track.ty[near]! * track.tz[near]!) / (h * h)];
    const [px, py, pz] = [track.px[near]!, track.py[near]!, track.pz[near]!];
    const [i0, i1] = [Math.max(0, Math.floor((l.x - R - box.x0) / cell)), Math.min(n - 1, Math.ceil((l.x + R - box.x0) / cell))];
    const [j0, j1] = [Math.max(0, Math.floor((l.z - R - box.z0) / cell)), Math.min(n - 1, Math.ceil((l.z + R - box.z0) / cell))];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = box.x0 + (i + 0.5) * cell;
      const z = box.z0 + (j + 0.5) * cell;
      sum[j * n + i]! += one(l, x, py + (x - px) * gx + (z - pz) * gz, z);
    }
  }
  const out = new Uint8Array(n * n);
  for (let k = 0; k < sum.length; k++) if (sum[k]! > 0) out[k] = Math.min(255, Math.round(255 * Math.sqrt(sum[k]! / FLOOD.max)));
  return out;
}

/** floodMap: R = 투광등 밝기의 제곱근, G = 해가 닿는 정도(산 그늘 0). */
export interface FloodUniforms {
  floodMap: { value: DataTexture };
  floodBox: { value: Vector3 };
}

const POINT_LOOP = '#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )';

const SUN_CALL = 'getDirectionalLightInfo( directionalLight, directLight );';

/**
 * 투광등 빛 그림을 읽는 재질로 덧씌운다. shade를 켜면 산 그늘도 같은 그림에서 읽어 해를 가린다(땅은 제 그림이 있어 끈다). 이 재질은 점광원을 돌지 않는다(그림에 이미 들어 있다 — 두 번 비추지 않고 더 싸다).
 * 선 면은 비스듬히 받으므로 덜 밝고, 젖은 면은 빛을 튕겨 보내 어둡다.
 */
export function floodlit<M extends MeshStandardMaterial>(material: M, u: FloodUniforms, shade = false): M {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, u);
    const f = shader.fragmentShader.replace('#include <lights_fragment_begin>', ShaderChunk.lights_fragment_begin);
    if (!f.includes(POINT_LOOP) || !f.includes(SUN_CALL) || !f.includes('#include <lights_fragment_end>')) throw new Error(`floodlit(${key}): 조명 조각을 찾지 못함`);
    const lit = f
      .replace('#include <lights_fragment_begin>', '')
      .replace(POINT_LOOP, '#if 0')
      .replace(SUN_CALL, shade ? `${SUN_CALL}\n\t\tdirectLight.color *= floodAt.g;` : SUN_CALL)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${READ}`)
      .replace('#include <lights_fragment_end>', LIT);
    shader.fragmentShader = `uniform sampler2D floodMap;\nuniform vec3 floodBox;\n${lit}`;
  };
  material.customProgramCacheKey = () => `${key}-flood${shade ? '-shade' : ''}`;
  return material;
}

const READ = 'vec2 floodAt = texture2D(floodMap, ((cameraPosition - vViewPosition * mat3(viewMatrix)).xz - floodBox.xy) / floodBox.z).rg;';

const LIT = /* glsl */ `#include <lights_fragment_end>
{
  float flood = floodAt.r * floodAt.r * uStreetLights;
  if (flood > 0.0) {
    float floodUp = max((normal * mat3(viewMatrix)).y, 0.0);
    reflectedLight.directDiffuse += material.diffuseColor * vec3(${FLOOD.color.map((c) => c.toFixed(3)).join(', ')}) * (flood * ${FLOOD.max.toFixed(1)} * (1.0 - 0.45 * uWetness * (1.0 - uSnow)) * (0.3 + 0.7 * floodUp));
  }
}
`;

export function floodUniforms(plan: FloodPlan, track: Track, box: { x0: number; z0: number; size: number }, n = 1024): FloodUniforms {
  const light = bakeFloods(plan, track, box, n);
  const data = new Uint8Array(n * n * 2).fill(255);
  for (let k = 0; k < light.length; k++) data[k * 2] = light[k]!;
  const t = new DataTexture(data, n, n, RGFormat, UnsignedByteType);
  t.colorSpace = NoColorSpace;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return { floodMap: { value: t }, floodBox: { value: new Vector3(box.x0, box.z0, box.size) } };
}

/** 등주 한 벌: 강철 기둥 · 가로대 · 등 셋(빛나는 면은 도로를 내려다본다). +z가 도로 쪽. aGlow = 빛나는 면. */
export function mastGeometry(): BufferGeometry {
  const H = FLOOD.mast.height;
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, glow: number): void => {
    const n = g.getAttribute('position').count;
    g.deleteAttribute('uv');
    g.setAttribute('aGlow', new BufferAttribute(new Float32Array(n).fill(glow), 1));
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  // 비탈에서 발이 뜨지 않게 땅속까지 내린다.
  add(new CylinderGeometry(0.07, 0.14, H + 2, 10, 1).translate(0, H / 2 - 1, 0), 0);
  add(new BoxGeometry(2.6, 0.12, 0.12).translate(0, H, 0.06), 0);
  for (const x of [-0.95, 0, 0.95]) {
    // 빛나는 아랫면이 도로 쪽을 내려다보게 든다.
    const tilt = -0.75;
    const place = (g: BufferGeometry): BufferGeometry => g.rotateX(tilt).translate(x, H + 0.02, 0.34);
    add(place(new BoxGeometry(0.62, 0.16, 0.44)), 0);
    add(place(new BoxGeometry(0.54, 0.02, 0.36).translate(0, -0.09, 0)), 1);
  }
  return mergeGeometries(parts);
}

export interface Floodlights {
  group: Group;
  uniforms: FloodUniforms;
  spots: readonly LampHead[];
  /** 이 자리의 바닥이 받는 불빛(등을 다 켰을 때, 빛 그림에서 가장 가까운 칸). 그림 밖은 0. */
  at(x: number, z: number): number;
  /** 이 자리에 해가 닿는 정도(0~1, shade로 담은 산 그늘). 그림 밖은 볕. */
  sunAt(x: number, z: number): number;
  /** 이 시간대의 산 그늘(칸마다 0~255, 빛 그림과 같은 상자·같은 칸 수)을 옮겨 담는다. */
  shade(lit: (cell: number) => number, cells: number): void;
  dispose(): void;
}

export function buildFloodlights(track: Track, site: LandSite, box: { x0: number; z0: number; size: number }): Floodlights {
  const plan = planFloods(track, site);
  const uniforms = floodUniforms(plan, track, box);
  const one = mastGeometry();
  const geometry = mergeGeometries(plan.masts.map((m) => one.clone().rotateY(m.yaw).translate(m.x, m.y, m.z)));
  one.dispose();
  const material = patchMaterial(new MeshStandardMaterial({ color: 0x8d9294, metalness: 0.6, roughness: 0.5 }), {
    key: 'alps-mast',
    vertexHeader: 'attribute float aGlow;\nvarying float vGlow;',
    vertexAfter: [['#include <begin_vertex>', 'vGlow = aGlow;']],
    fragmentHeader: 'varying float vGlow;',
    fragmentAfter: [['#include <emissivemap_fragment>', 'totalEmissiveRadiance += vec3(24.0, 22.8, 20.6) * vGlow * uStreetLights;']],
  });
  floodlit(material, uniforms, true);
  const mesh = new Mesh(geometry, material);
  mesh.name = 'floodMasts';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData['probeWorthy'] = false;
  /** 이 자리가 든 칸의 두 값 가운데 c번째(0~1). 그림 밖이면 out. */
  const read = (x: number, z: number, c: 0 | 1, out: number): number => {
    const { data, width } = uniforms.floodMap.value.image;
    const i = Math.floor(((x - box.x0) / box.size) * width);
    const j = Math.floor(((z - box.z0) / box.size) * width);
    return i < 0 || j < 0 || i >= width || j >= width ? out : (data as Uint8Array)[(j * width + i) * 2 + c]! / 255;
  };
  const group = new Group();
  group.name = 'floodlights';
  group.add(mesh);
  return {
    group,
    uniforms,
    spots: plan.spots,
    at: (x, z) => read(x, z, 0, 0) ** 2 * FLOOD.max,
    sunAt: (x, z) => read(x, z, 1, 1),
    shade(lit, cells) {
      const t = uniforms.floodMap.value;
      const data = t.image.data as Uint8Array;
      if (cells * 2 !== data.length) throw new Error(`투광등: 산 그늘 그림의 칸 수가 다르다(${cells})`);
      for (let k = 0; k < cells; k++) data[k * 2 + 1] = lit(k);
      t.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      uniforms.floodMap.value.dispose();
    },
  };
}
