// 브라우저에서 실행되는 나무 임포스터 굽기(scripts/assets/trees.mjs가 띄운 페이지에서 불린다).
// 고해상 나무 모델을 수평 링의 여러 방향에서 정사영으로 그려 프레임마다
//  - 색: 바탕색(빛 없음), 알파 = 덮임 정도
//  - 노멀: 카메라 공간 노멀(잎은 수관 타원체 노멀 쪽으로 휘게, 팔면체 2채널) + 하늘 보임 정도(잎덩이 차폐)
// 를 만든다. 초고해상으로 그린 뒤 줄여서(초표본화) 가장자리를 부드럽게 한다.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
renderer.setPixelRatio(1);
renderer.setSize(64, 64);
renderer.toneMapping = THREE.NoToneMapping;
document.body.appendChild(renderer.domElement);

const srgb = (c) => {
  const v = Math.min(1, Math.max(0, c));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
};

/** 단위 벡터 → 팔면체 좌표([-1, 1]²). 셰이더의 octDecode와 짝. */
function octEncode(x, y, z) {
  const l1 = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l1;
  let v = y / l1;
  if (z < 0) {
    const ou = u;
    u = (1 - Math.abs(v)) * (ou >= 0 ? 1 : -1);
    v = (1 - Math.abs(ou)) * (v >= 0 ? 1 : -1);
  }
  return [u, v];
}

/** 위쪽 반구(+ 지평선 살짝 아래)를 고르게 덮는 방향들(피보나치 나선). */
function skyDirections(n, minY) {
  const dirs = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i + 0.5) / n * (1 - minY);
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * golden;
    dirs.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  return dirs;
}

function toBase64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}

/**
 * 잎덩이 차폐: 삼각형 면적을 격자에 쌓아 잎 면적 밀도를 만들고, 칸마다 하늘 쪽 여러 방향으로
 * 밀도를 적분해(비어-람베르트) 하늘이 보이는 정도를 구한다. 정점은 격자를 삼선형 보간해 읽는다.
 */
function volumeVisibility(items, opt) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const it of items) {
    const p = it.pos;
    for (let i = 0; i < p.length; i += 3) {
      for (let c = 0; c < 3; c++) {
        if (p[i + c] < min[c]) min[c] = p[i + c];
        if (p[i + c] > max[c]) max[c] = p[i + c];
      }
    }
  }
  const cell = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / opt.cells;
  const o = [min[0] - cell * 2, min[1] - cell * 2, min[2] - cell * 2];
  const n = [0, 1, 2].map((c) => Math.ceil((max[c] - min[c]) / cell) + 4);
  const N = n[0] * n[1] * n[2];
  const at = (x, y, z) => (z * n[1] + y) * n[0] + x;
  const area = new Float32Array(N);
  for (const it of items) {
    const p = it.pos;
    const idx = it.index;
    const tris = idx ? idx.length / 3 : p.length / 9;
    for (let t = 0; t < tris; t++) {
      const a = (idx ? idx[t * 3] : t * 3) * 3;
      const b = (idx ? idx[t * 3 + 1] : t * 3 + 1) * 3;
      const c = (idx ? idx[t * 3 + 2] : t * 3 + 2) * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      const A = 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
      const gx = Math.floor(((p[a] + p[b] + p[c]) / 3 - o[0]) / cell);
      const gy = Math.floor(((p[a + 1] + p[b + 1] + p[c + 1]) / 3 - o[1]) / cell);
      const gz = Math.floor(((p[a + 2] + p[b + 2] + p[c + 2]) / 3 - o[2]) / cell);
      area[at(gx, gy, gz)] += A;
    }
  }
  // 밀도(소광 계수) = 투영 계수 × 면적 / 부피. 3×3×3 상자 평균으로 매끄럽게.
  const sigma = new Float32Array(N);
  const k = opt.density / (cell * cell * cell * 27);
  for (let z = 1; z < n[2] - 1; z++) {
    for (let y = 1; y < n[1] - 1; y++) {
      for (let x = 1; x < n[0] - 1; x++) {
        let s = 0;
        for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += area[at(x + dx, y + dy, z + dz)];
        sigma[at(x, y, z)] = s * k;
      }
    }
  }
  // 칸마다 하늘 보임 정도(기하가 있는 칸 주변만 계산).
  const dirs = skyDirections(opt.dirs, -0.2);
  const weights = dirs.map((d) => 0.35 + 0.65 * Math.max(0, d[1]));
  const wsum = weights.reduce((s, w) => s + w, 0);
  const vis = new Float32Array(N).fill(1);
  for (let z = 1; z < n[2] - 1; z++) {
    for (let y = 1; y < n[1] - 1; y++) {
      for (let x = 1; x < n[0] - 1; x++) {
        if (sigma[at(x, y, z)] <= 0) continue;
        let v = 0;
        for (let d = 0; d < dirs.length; d++) {
          const [dx, dy, dz] = dirs[d];
          let tau = 0;
          let px = x + 0.5 + dx;
          let py = y + 0.5 + dy;
          let pz = z + 0.5 + dz;
          while (px >= 0 && py >= 0 && pz >= 0 && px < n[0] && py < n[1] && pz < n[2] && tau < 8) {
            tau += sigma[at(px | 0, py | 0, pz | 0)] * cell;
            px += dx;
            py += dy;
            pz += dz;
          }
          v += weights[d] * Math.exp(-tau);
        }
        vis[at(x, y, z)] = v / wsum;
      }
    }
  }
  const sample = (x, y, z) => {
    const fx = (x - o[0]) / cell - 0.5;
    const fy = (y - o[1]) / cell - 0.5;
    const fz = (z - o[2]) / cell - 0.5;
    const x0 = Math.max(0, Math.min(n[0] - 2, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(n[1] - 2, Math.floor(fy)));
    const z0 = Math.max(0, Math.min(n[2] - 2, Math.floor(fz)));
    const tx = Math.min(1, Math.max(0, fx - x0));
    const ty = Math.min(1, Math.max(0, fy - y0));
    const tz = Math.min(1, Math.max(0, fz - z0));
    let s = 0;
    for (let c = 0; c < 8; c++) {
      const ix = c & 1, iy = (c >> 1) & 1, iz = (c >> 2) & 1;
      const w = (ix ? tx : 1 - tx) * (iy ? ty : 1 - ty) * (iz ? tz : 1 - tz);
      s += w * vis[at(x0 + ix, y0 + iy, z0 + iz)];
    }
    return s;
  };
  return items.map((it) => {
    const p = it.pos;
    const out = new Float32Array(p.length / 3);
    for (let i = 0; i < out.length; i++) out[i] = sample(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    return out;
  });
}

/** 바탕색(빛·차폐 없이). */
function albedoMaterial(std) {
  const m = new THREE.MeshBasicMaterial({ map: std.map ?? null, color: std.color?.clone() ?? new THREE.Color(1, 1, 1), side: THREE.DoubleSide });
  // 잎을 알파로 오려 낸 모델: 오린 뒤 남은 곳은 모두 덮인 것으로 친다.
  if (std.cut) m.alphaTest = std.cut;
  const at = std.cut ? '#include <alphatest_fragment>' : '#include <color_fragment>';
  m.onBeforeCompile = (s) => {
    s.fragmentShader = replaceOnce(s.fragmentShader, at, `${at}\ndiffuseColor.a = 1.0;`);
  };
  return m;
}

/**
 * 카메라 공간 노멀 × 표식(잎 1, 줄기 2) + 알파 = 0.001 + 차폐(덮인 곳 표시를 겸한다).
 * 잎은 수관 타원체 노멀 쪽으로 휜다(잎 하나하나보다 덩어리로 빛을 받게).
 */
function normalMaterial(std, leaf, crown, cfg) {
  const m = new THREE.MeshNormalMaterial({ normalMap: std.normalMap ?? null, side: THREE.DoubleSide });
  if (std.normalScale) m.normalScale.copy(std.normalScale);
  m.onBeforeCompile = (s) => {
    s.uniforms.uCrownC = { value: crown.center };
    s.uniforms.uCrownR = { value: crown.radii };
    s.uniforms.uBend = { value: leaf ? cfg.bend : 0 };
    s.uniforms.uTag = { value: leaf ? 1 : 2 };
    s.uniforms.uAoMin = { value: cfg.aoMin };
    s.uniforms.uAoGamma = { value: cfg.aoGamma };
    if (std.cut) {
      s.uniforms.uCut = { value: std.map };
      s.vertexShader = 'varying vec2 vCutUv;\n' + replaceOnce(s.vertexShader, '#include <uv_vertex>', '#include <uv_vertex>\nvCutUv = (vec3(uv, 1.0)).xy;');
      s.fragmentShader = `uniform sampler2D uCut;\nvarying vec2 vCutUv;\n${replaceOnce(s.fragmentShader, '#include <clipping_planes_fragment>', `if (texture2D(uCut, vCutUv).a < ${std.cut.toFixed(2)}) discard;\n#include <clipping_planes_fragment>`)}`;
    }
    s.vertexShader =
      'uniform vec3 uCrownC;\nuniform vec3 uCrownR;\nvarying vec3 vCrownN;\nattribute float aAO;\nvarying float vAO;\n' +
      replaceOnce(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvCrownN = normalMatrix * ((position - uCrownC) / (uCrownR * uCrownR));\nvAO = aAO;');
    // main 끝에서 출력을 덮어쓴다(기본 출력은 0.5n+0.5 · 불투명이면 알파 1).
    s.fragmentShader =
      'uniform float uBend;\nuniform float uTag;\nuniform float uAoMin;\nuniform float uAoGamma;\nvarying vec3 vCrownN;\nvarying float vAO;\n' +
      replaceOnce(
        s.fragmentShader,
        /}\s*$/,
        'gl_FragColor = vec4( normalize( mix( normalize( normal ), normalize( vCrownN ), uBend ) ) * uTag, 0.001 + mix( uAoMin, 1.0, pow( clamp( vAO, 0.0, 1.0 ), uAoGamma ) ) );\n}',
      );
  };
  return m;
}

function replaceOnce(src, find, code) {
  const out = src.replace(find, code);
  if (out === src) throw new Error(`셰이더 치환 실패: ${find}`);
  return out;
}

window.bakeTree = async function bakeTree(cfg) {
  const t0 = performance.now();
  const gltf = await new GLTFLoader().loadAsync(cfg.url);
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse((o) => {
    if (o.isMesh) meshes.push(o);
  });
  const scene = new THREE.Scene();
  const items = [];
  let trunkMinY = Infinity;
  for (const mesh of meshes) {
    const g = mesh.geometry.clone();
    g.applyMatrix4(mesh.matrixWorld);
    const p = g.getAttribute('position');
    const pos = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      pos[i * 3] = p.getX(i);
      pos[i * 3 + 1] = p.getY(i);
      pos[i * 3 + 2] = p.getZ(i);
    }
    const std = mesh.material;
    const leaf = new RegExp(cfg.leaf ?? 'lea(f|ves)', 'i').test(std.name);
    const trunk = new RegExp(cfg.trunk ?? 'trunk', 'i').test(std.name);
    std.cut = std.transparent || std.alphaTest > 0 ? cfg.cut ?? 0.4 : 0;
    items.push({ mesh, g, pos, index: g.index ? g.index.array : null, std, leaf, trunk });
    if (trunk) for (let i = 1; i < pos.length; i += 3) trunkMinY = Math.min(trunkMinY, pos[i]);
  }
  // 줄기 밑동 중심(회전축)
  let px = 0, pz = 0, pc = 0;
  for (const it of items) {
    if (!it.trunk) continue;
    for (let i = 0; i < it.pos.length; i += 3) {
      if (it.pos[i + 1] > trunkMinY + cfg.baseBand) continue;
      px += it.pos[i];
      pz += it.pos[i + 2];
      pc++;
    }
  }
  if (pc > 0) {
    px /= pc;
    pz /= pc;
  } else {
    // 줄기가 없는 풀: 가운데를 축으로.
    const box = new THREE.Box3().setFromObject(root, true);
    px = (box.min.x + box.max.x) / 2;
    pz = (box.min.z + box.max.z) / 2;
  }
  // 높이·반경, 수관 타원체
  let H = 0, R = 0;
  const lmin = [Infinity, Infinity, Infinity];
  const lmax = [-Infinity, -Infinity, -Infinity];
  for (const it of items) {
    const p = it.pos;
    for (let i = 0; i < p.length; i += 3) {
      H = Math.max(H, p[i + 1]);
      R = Math.max(R, Math.hypot(p[i] - px, p[i + 2] - pz));
      if (!it.leaf) continue;
      for (let c = 0; c < 3; c++) {
        lmin[c] = Math.min(lmin[c], p[i + c]);
        lmax[c] = Math.max(lmax[c], p[i + c]);
      }
    }
  }
  const crown = {
    center: new THREE.Vector3((lmin[0] + lmax[0]) / 2, (lmin[1] + lmax[1]) / 2, (lmin[2] + lmax[2]) / 2),
    radii: new THREE.Vector3((lmax[0] - lmin[0]) / 2, (lmax[1] - lmin[1]) / 2, (lmax[2] - lmin[2]) / 2),
  };
  // 프레임: 정사각으로 그리고(가로는 cfg.aspect만큼만 잘라 쓴다) 회전축이 가운데, 밑동이 아래 여백 위.
  const S = Math.max((2 * R) / (cfg.aspect ?? 1), H) * (1 + cfg.margin * 2);
  const bottom = -S * cfg.margin;
  const t1 = performance.now();
  const ao = volumeVisibility(items, cfg.ao);
  const t2 = performance.now();
  const albedo = [];
  const normals = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    it.g.setAttribute('aAO', new THREE.BufferAttribute(ao[i], 1));
    const mesh = new THREE.Mesh(it.g, null);
    mesh.frustumCulled = false;
    scene.add(mesh);
    albedo.push([mesh, albedoMaterial(it.std)]);
    normals.push([mesh, normalMaterial(it.std, it.leaf, crown, cfg)]);
  }
  const F = cfg.frame;
  const N = F * cfg.ss;
  const rt = new THREE.WebGLRenderTarget(N, N, { type: THREE.FloatType, depthBuffer: true });
  const buf = new Float32Array(N * N * 4);
  const cam = new THREE.OrthographicCamera(-S / 2, S / 2, bottom + S, bottom, 0.05, 2 * R + 40);
  renderer.setClearColor(0x000000, 0);
  const ss = cfg.ss;
  const draw = (set) => {
    for (const [mesh, mat] of set) mesh.material = mat;
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, N, N, buf);
  };
  for (let k = 0; k < cfg.views; k++) {
    const th = (k / cfg.views) * Math.PI * 2;
    cam.position.set(px + Math.sin(th) * (R + 20), 0, pz + Math.cos(th) * (R + 20));
    cam.lookAt(px, 0, pz);
    cam.updateMatrixWorld(true);
    // 색(프리멀티플라이 평균) → sRGB 8비트
    draw(albedo);
    const color = new Uint8Array(F * F * 4);
    for (let y = 0; y < F; y++) {
      for (let x = 0; x < F; x++) {
        let a = 0, r = 0, g = 0, b = 0;
        for (let dy = 0; dy < ss; dy++) {
          const row = N - 1 - (y * ss + dy);
          for (let dx = 0; dx < ss; dx++) {
            const i = (row * N + x * ss + dx) * 4;
            const sa = buf[i + 3];
            a += sa;
            r += buf[i] * sa;
            g += buf[i + 1] * sa;
            b += buf[i + 2] * sa;
          }
        }
        const o = (y * F + x) * 4;
        if (a > 0) {
          color[o] = Math.round(srgb(r / a) * 255);
          color[o + 1] = Math.round(srgb(g / a) * 255);
          color[o + 2] = Math.round(srgb(b / a) * 255);
        }
        color[o + 3] = Math.round(Math.min(1, a / (ss * ss)) * 255);
      }
    }
    // 노멀: 덮인 표본의 단위 노멀 평균 → 팔면체 2채널 + 차폐
    draw(normals);
    const normal = new Uint8Array(F * F * 3);
    for (let y = 0; y < F; y++) {
      for (let x = 0; x < F; x++) {
        let nx = 0, ny = 0, nz = 0, occ = 0, c = 0;
        for (let dy = 0; dy < ss; dy++) {
          const row = N - 1 - (y * ss + dy);
          for (let dx = 0; dx < ss; dx++) {
            const i = (row * N + x * ss + dx) * 4;
            if (buf[i + 3] <= 0) continue;
            const len = Math.hypot(buf[i], buf[i + 1], buf[i + 2]);
            if (len <= 0) continue;
            nx += buf[i] / len;
            ny += buf[i + 1] / len;
            nz += buf[i + 2] / len;
            occ += buf[i + 3] - 0.001;
            c++;
          }
        }
        const o = (y * F + x) * 3;
        if (c === 0) {
          normal[o] = 128;
          normal[o + 1] = 128;
          normal[o + 2] = 255;
          continue;
        }
        const l = Math.hypot(nx, ny, nz) || 1;
        const [u, v] = octEncode(nx / l, ny / l, nz / l);
        normal[o] = Math.round((u * 0.5 + 0.5) * 255);
        normal[o + 1] = Math.round((v * 0.5 + 0.5) * 255);
        normal[o + 2] = Math.round(Math.min(1, occ / c) * 255);
      }
    }
    await window.saveFrame(cfg.key, k, toBase64(color), toBase64(normal));
  }
  rt.dispose();
  return {
    pivot: [px, pz],
    height: H,
    radius: R,
    size: S,
    bottom,
    crown: { center: crown.center.toArray(), radii: crown.radii.toArray() },
    triangles: items.reduce((s, it) => s + (it.index ? it.index.length / 3 : it.pos.length / 9), 0),
    seconds: { load: (t1 - t0) / 1000, ao: (t2 - t1) / 1000, render: (performance.now() - t2) / 1000 },
  };
};
window.bakeReady = true;
