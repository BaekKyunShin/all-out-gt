// @ts-nocheck  버리는 시험 코드: 알프스 지형을 실제 게임 렌더러에 올려 본다
import * as T from 'three';
import { patchMaterial, GLOBAL_UNIFORMS } from '../core/materialPatch';
import { firMaterials } from './alpTrees';
const Q = new URLSearchParams(location.search), num = (k, d) => (Q.has(k) ? Number(Q.get(k)) : d);
export const ALP = Q.get('track') === 'alpine';
const N = __NR__ + '/nr/', SP = __NR__ + '/spike/';
let D = null;
async function load() {
  const F = async (u) => new Float32Array(await (await fetch(u)).arrayBuffer()), L = new T.TextureLoader();
  const tex = async (u, srgb, rep = true) => { const t = await L.loadAsync(u); if (srgb) t.colorSpace = T.SRGBColorSpace; if (rep) t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; return t; };
  const [m, nh, fh, tr] = await Promise.all([fetch(N + 'm.json').then((r) => r.json()), F(N + 'near.f32'), F(N + 'far.f32'), F(N + 'trees.f32')]);
  const [fo, no, sp, ...ts] = await Promise.all([tex(N + 'far.jpg', 1, false), tex(N + 'near.jpg', 1, false), tex(N + 'splat.png', 0, false), ...[0, 1, 2, 3].map((i) => tex(SP + `t${i}.png`, 1, false))]);
  const hi = await fetch(N + 'hi/m.json').then((r) => r.json()), h8 = await F(N + 'hi/hero8.f32');
  const [Hc, Hn, Hs, Wc, Wn, Ws, gr] = await Promise.all([tex(N + 'hi/hero_c.jpg', 1, false), tex(N + 'hi/hero_n.png', 0, false), tex(N + 'hi/hero_s.png', 0, false), tex(N + 'hi/far_c.jpg', 1, false), tex(N + 'hi/far_n.png', 0, false), tex(N + 'hi/far_s.png', 0, false), tex(N + 'hi/grass.png', 1)]);
  const bm = new T.ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const [fc, fn] = await Promise.all([['trees_color.webp', 1], ['trees_normal.jpg', 0]].map(async ([f, s]) => { const x = new T.Texture(await bm.loadAsync(N + 'trees2/' + f)); x.flipY = false; x.colorSpace = s ? T.SRGBColorSpace : T.NoColorSpace; x.anisotropy = 4; x.needsUpdate = true; return x; }));
  const fmeta = await fetch(N + 'trees2/meta.json').then((r) => r.json());
  for (const q of [nh, fh, h8]) for (let i = 0; i < q.length; i++) q[i] -= 1240;
  const names = ['leafy_grass', 'aerial_grass_rock', 'forest_ground_04', 'rock_face_03'], d = {};
  await Promise.all(names.flatMap((n) => ['c', 'n'].map(async (c) => (d[n + c] = await tex(`${N}tex/${n}_${c}.jpg`, c === 'c')))));
  d.g4c = await tex(N + 'amb/Grass004/Grass004_1K-JPG_Color.jpg', 1); d.g4n = await tex(N + 'amb/Grass004/Grass004_1K-JPG_NormalGL.jpg', 0);
  return { m, nh, fh, tr, fo, no, sp, ts, d, hi, h8, Hc, Hn, Hs, Wc, Wn, Ws, gr, fc, fn, fmeta };
}
if (ALP) D = await load();
const smp = (a, w, h, u, v) => { u = Math.max(0, Math.min(w - 1.001, u)); v = Math.max(0, Math.min(h - 1.001, v)); const i = u | 0, j = v | 0, f = u - i, g = v - j; return (a[j * w + i] * (1 - f) + a[j * w + i + 1] * f) * (1 - g) + (a[(j + 1) * w + i] * (1 - f) + a[(j + 1) * w + i + 1] * f) * g; };
const HAZE = `{float hz=1.-exp(-vFogDepth/uHaze);vec3 hc=fogColor;
#ifdef APEX_FOG_SUN
float hs=pow(max(dot(normalize(-vViewPosition),uFogSunDirView),0.),6.);hc=mix(fogColor,uFogSunColor,hs*.6);
#endif
gl_FragColor.rgb=mix(gl_FragColor.rgb,hc,hz);}`;
export function buildAlps(track, quality) {
  const { m, nh, fh, tr, fo, no, sp, ts, d, hi, h8, Hc, Hn, Hs, Wc, Wn, Ws, gr, fc, fn, fmeta } = D, [X0, Z0, NX, NZ] = m.near, FN = 1187, group = new T.Group(); group.name = 'alps';
  const inN = (x, z) => x > X0 + 1 && x < X0 + NX - 1 && z > Z0 + 1 && z < Z0 + NZ - 1, hF = (x, z) => smp(fh, FN, FN, (x - m.fx0) / 16 - 0.5, (z - m.fz0) / 16 - 0.5), hAt = (x, z) => (inN(x, z) ? smp(nh, NX, NZ, x - X0 - 0.5, z - Z0 - 0.5) : hF(x, z));
  const uHaze = { value: num('haze', 12500) }, uDeb = { value: 0 };
  const haze = (mat) => { const f = mat.onBeforeCompile; mat.onBeforeCompile = (q, r) => { f(q, r); q.uniforms.uHaze = uHaze; q.fragmentShader = 'uniform float uHaze;\n' + q.fragmentShader.replace('#include <fog_fragment>', HAZE); }; return mat; };
  const common = { rC: { value: d.rock_face_03c }, rN: { value: d.rock_face_03n } };
  const TRI = `varying vec3 vW;varying vec3 vNw;uniform sampler2D rC,rN;
vec3 tri(sampler2D t,vec3 p,vec3 w){return texture2D(t,p.zy).rgb*w.x+texture2D(t,p.xz).rgb*w.y+texture2D(t,p.xy).rgb*w.z;}
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
// 항공사진에 찍힌 햇빛·그늘을 눌러 반사율에 가깝게: 밝기 대비만 줄이고 색은 남긴다
vec3 delight(vec3 c,float k){float l=max(lum(c),.004);return c*pow(l/.16,-k);}`;
  const V = [['#include <begin_vertex>', 'vW=position;vNw=normal;']], VH = 'varying vec3 vW;varying vec3 vNw;';
  // 먼 산
  const far = (discard, key, C, NM, SM, hole) => haze(patchMaterial(new T.MeshStandardMaterial({ map: C, roughness: 1 }), { key, vertexHeader: VH, vertexAfter: V, uniforms: { ...common, mN: { value: NM }, mS: { value: SM } }, fragmentHeader: TRI + '\nuniform sampler2D mN,mS;vec3 fN;float fAO,fSun;',
    fragmentAfter: [['#include <map_fragment>', `${discard ? `if(vW.x>${X0 + 3}.&&vW.x<${X0 + NX - 3}.&&vW.z>${Z0 + 3}.&&vW.z<${Z0 + NZ - 3}.)discard;` : ''}${hole ? `if(vW.x>${hole[0]}.&&vW.x<${hole[1]}.&&vW.z>${hole[2]}.&&vW.z<${hole[3]}.)discard;` : ''}
vec3 q=texture2D(mN,vMapUv).rgb;fN=vec3(q.x*2.-1.,0.,q.y*2.-1.);fN.y=sqrt(max(.01,1.-dot(fN.xz,fN.xz)));fAO=q.z;
vec2 sh=texture2D(mS,vMapUv).rg;fSun=${Q.get('tod') === 'sunset' ? 'sh.g' : Q.get('tod') === 'night' ? 'texture2D(mS,vMapUv).b' : 'sh.r'};
vec3 w=pow(abs(fN),vec3(4.));w/=w.x+w.y+w.z;float st=smoothstep(.8,.55,fN.y);
float ra=.115,det=mix(1.,clamp(pow(lum(tri(rC,vW*vec3(.009),w))/ra,.6)*pow(lum(tri(rC,vW*.04,w))/ra,.45),.45,1.7),st*${num('rk', 1.0).toFixed(2)});
vec3 o=diffuseColor.rgb;float g=lum(o);o=mix(o,vec3(g)*vec3(1.01,1.,.98),smoothstep(.0,.12,(o.b-o.r)/max(g,.02))*.85);o=mix(vec3(g),o,${num('sat', 1.12).toFixed(2)})*${num('farB', 0.92).toFixed(3)}*det;
diffuseColor.rgb=mix(o,vec3(.78,.82,.88),uSnow*smoothstep(.5,.78,fN.y)*smoothstep(.015,.06,g));`],
    ['#include <normal_fragment_maps>', 'normal=normalize(mat3(viewMatrix)*fN);'],
    ['#include <aomap_fragment>', 'reflectedLight.directDiffuse*=fSun;reflectedLight.directSpecular*=0.;reflectedLight.indirectDiffuse*=mix(.42,1.,fAO);reflectedLight.indirectSpecular*=0.;']] }));
  const HX = hi.hero[0], HZ = hi.hero[1], HW = hi.hero[2]; const fm = far(false, 'proto-far', Wc, Wn, Ws, [HX + 40, HX + HW - 40, HZ + 40, HZ + HW - 40].map(Math.round)), hm = far(true, 'proto-hero', Hc, Hn, Hs), fmAll = far(false, 'proto-far-all', Wc, Wn, Ws);
  // 가까운 땅. 초원 바탕색은 땅과 풀포기가 같은 함수로 읽는다(색이 어긋나 경계가 보이지 않게)
  const GB = `uniform sampler2D uS;vec3 gclean(vec3 o){o=delight(o,.4);o.b=min(o.b,o.g*.62);return o*min(1.,.17/max(lum(o),.001));}
vec3 gmead(vec3 b,vec4 S){float mf=(1.-S.r)*(1.-S.g);float gr=1.-smoothstep(.02,.2,(b.g-max(b.r,b.b))/max(b.g,.01));b=mix(b,vec3(.098,.17,.042),clamp(S.a*1.2+S.b,0.,.85));b=mix(b,vec3(.108,.165,.05)*clamp(lum(b)/.13,.7,1.35),clamp(.5+gr*.4,0.,.9)*mf);return mix(vec3(lum(b)),b,1.06)*${num('gb', 1.12).toFixed(2)};}`;
  const nm = haze(patchMaterial(new T.MeshStandardMaterial({ map: no, roughness: 1 }), { key: 'proto-near', vertexHeader: VH, vertexAfter: V, uniforms: { ...common, uS: { value: sp }, gC: { value: d.g4c }, gN: { value: d.g4n }, aC: { value: d.aerial_grass_rockc }, fC: { value: d.forest_ground_04c } },
    fragmentHeader: TRI + GB + `uniform sampler2D gC,gN,aC,fC;vec3 gBump;
vec3 det(sampler2D t,vec2 u){vec3 c=texture2D(t,u).rgb;vec3 a=textureLod(t,u,9.).rgb;return c/max(a,vec3(.02));}`,
    fragmentAfter: [['#include <map_fragment>', `vec4 S=texture2D(uS,vMapUv);float dist=length(vW-cameraPosition);
float nearK=smoothstep(140.,18.,dist);vec3 o=gclean(texture2D(map,vMapUv).rgb),om=gclean(textureLod(map,vMapUv,4.5).rgb);
vec3 base=gmead(mix(o,om,nearK*.85),S);
vec3 g1=det(gC,vW.xz*.45),g2=det(gC,vW.zx*.11+.3),g3=det(aC,vW.xz*.021),g4=det(aC,vW.zx*.067+.4);
vec3 grass=base*mix(vec3(1.),g1,.9*nearK)*mix(vec3(1.),g2,.7)*mix(vec3(1.),vec3(lum(g3)),.75)*mix(vec3(1.),vec3(lum(g4)),.7);
vec3 fl=texture2D(fC,vW.xz*.3).rgb*.75;grass=mix(grass,fl,S.g*.85*step(S.b,.4));
vec3 w=pow(abs(vNw),vec3(4.));w/=w.x+w.y+w.z;vec3 rk=tri(rC,vW*.12,w)*mix(vec3(1.),tri(rC,vW*.031,w)/.115,.6);rk=mix(rk,vec3(lum(rk))*vec3(1.02,1.,.96),.86)*1.5;
float rn=texture2D(rC,vW.xz*.05).r;float rw=smoothstep(.25,.6,S.r+(rn-.2)*.5)*step(.08,S.r);
rw*=1.-smoothstep(.55,.8,vNw.y+(texture2D(aC,vW.xz*.09).g-.2)*.6);diffuseColor.rgb=mix(grass,rk,rw);
{float sn=uSnow*smoothstep(.5,.78,vNw.y+(g2.g-1.)*.12);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.78,.82,.88)*mix(1.,g1.g,.12*nearK),sn*.93);}
gBump=mix((texture2D(gN,vW.xz*.45).xyz*2.-1.)*nearK*1.2,(tri(rN,vW*.12,w)*2.-1.)*1.6,rw);`],
    ['#include <normal_fragment_maps>', 'normal=normalize(mat3(viewMatrix)*normalize(vNw+vec3(gBump.x,0.,-gBump.y)*.6));']] }));
  const grid = (nx, nz, st, x0, z0, fn, UX, UZ, UW, UH) => { const g = new T.BufferGeometry(), p = new Float32Array(nx * nz * 3), nn = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2); let o = 0, q = 0, e = Math.max(1, st * 0.5); for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const x = x0 + i * st, z = z0 + j * st; const a = (fn(x - e, z) - fn(x + e, z)) / (2 * e), c = (fn(x, z - e) - fn(x, z + e)) / (2 * e), l = Math.hypot(a, 1, c); nn[o] = a / l; p[o++] = x; nn[o] = 1 / l; p[o++] = fn(x, z); nn[o] = c / l; p[o++] = z; uv[q++] = (x - UX) / UW; uv[q++] = 1 - (z - UZ) / UH; } const ix = new Uint32Array((nx - 1) * (nz - 1) * 6); o = 0; for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, dd = c + 1; ix.set([a, c, b, b, c, dd], o); o += 6; } g.setAttribute('position', new T.BufferAttribute(p, 3)); g.setAttribute('normal', new T.BufferAttribute(nn, 3)); g.setAttribute('uv', new T.BufferAttribute(uv, 2)); g.setIndex(new T.BufferAttribute(ix, 1)); return g; };
  const nF = (X, Z) => smp(nh, NX, NZ, X - X0 - 0.5, Z - Z0 - 0.5), n = track.count;
  let tri = 0; const add = (g, mat, rec, cast) => { const a = new T.Mesh(g, mat); tri += g.index.count / 3; a.receiveShadow = rec; a.castShadow = cast; a.userData.probeWorthy = false; group.add(a); return a; };
  for (let z = 0; z < NZ - 1; z += 80) for (let x = 0; x < NX - 1; x += 80) { const w = Math.min(80, NX - 1 - x), h = Math.min(80, NZ - 1 - z), cx = X0 + x + w / 2, cz = Z0 + z + h / 2; let e = 1e9; for (let i = 0; i < n; i += 8) e = Math.min(e, Math.hypot(Math.max(0, Math.abs(track.px[i] - cx) - w / 2), Math.max(0, Math.abs(track.pz[i] - cz) - h / 2))); const f = e < 14, st = f ? 1 : e < 120 ? 4 : 8; add(grid(Math.ceil(w / st) + 1, Math.ceil(h / st) + 1, st, X0 + x + 0.5, Z0 + z + 0.5, (X, Z) => nF(X, Z) - (st > 1 ? 0.05 : 0), X0 + 0.5, Z0 + 0.5, NX - 1, NZ - 1), nm, true, f); }
  const FW = FN * 16; for (let z = 0; z < FN - 1; z += 64) for (let x = 0; x < FN - 1; x += 64) { const w = Math.min(64, FN - 1 - x), h = Math.min(64, FN - 1 - z), x0 = m.fx0 + 8 + x * 16, z0 = m.fz0 + 8 + z * 16, e = Math.hypot(x0 + w * 8 - 450, z0 + h * 8); if (e > 9800) continue; if (x0 > HX + 40 && x0 + w * 16 < HX + HW - 40 && z0 > HZ + 40 && z0 + h * 16 < HZ + HW - 40) continue; const c = 2; add(grid(Math.ceil(w / c) + 1, Math.ceil(h / c) + 1, 16 * c, x0, z0, hF, m.fx0, m.fz0, FW, FW), fm, false, false); }
  const h8f = (X, Z) => smp(h8, 1000, 1000, (X - HX) / 8 - 0.5, (Z - HZ) / 8 - 0.5) - (inN(X, Z) ? 6 : 0);
  for (let z = 0; z < 8; z++) for (let x = 0; x < 8; x++) { const x0 = HX + x * 1000, z0 = HZ + z * 1000, e = Math.hypot(Math.max(0, Math.abs(x0 + 500 - 480) - 1280), Math.max(0, Math.abs(z0 + 500 - 10) - 910)), st = e < 2600 ? num('hs', 16) : 25, k = Math.round(1000 / st); add(grid(k + 1, k + 1, 1000 / k, x0, z0, h8f, HX, HZ, HW, HW), hm, false, false); }
  // 반사맵·프로브용 성긴 지형
  const mid = 120, bake = new T.Group(); bake.userData.keep = true; bake.userData.eye = [track.px[mid], track.py[mid] + 1.2, track.pz[mid]];
  const bg = grid(297, 297, 64, m.fx0 + 8, m.fz0 + 8, (X, Z) => hF(X, Z) - (inN(X, Z) ? 25 : 0), m.fx0, m.fz0, FW, FW), bn = grid(196, 103, 8, X0 + 0.5, Z0 + 0.5, (X, Z) => nF(X, Z) - 0.35, m.fx0, m.fz0, FW, FW);
  bake.add(new T.Mesh(bg, fmAll), new T.Mesh(bn, fmAll));
  for (const g of [bg, bn]) { const a = new T.Mesh(g, fmAll); a.layers.set(7); a.userData.probeWorthy = true; group.add(a); }
  // 노견 + 가드레일
  const P = (i, l, y = 0) => { i = ((i % n) + n) % n; return [track.px[i] + track.lx[i] * l, track.py[i] + y, track.pz[i] + track.lz[i] * l]; };
  const strip = (prof, step) => { const p = [], uv = [], ix = []; const c = prof(0).length; let row = 0; for (let i = 0; i <= n; i += step, row++) { prof(i % n).forEach(([l, y]) => { p.push(...P(i, l, y)); uv.push(l, i * track.spacing); }); if (row) for (let q = 0; q < c - 1; q++) { const a = (row - 1) * c + q, b = a + 1, dd = row * c + q, e = dd + 1; ix.push(a, dd, b, b, dd, e); } } const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals(); return g; };
  const sh = new T.TextureLoader().load('/assets/textures/asphalt_color.jpg'); sh.colorSpace = T.SRGBColorSpace; sh.wrapS = sh.wrapT = T.RepeatWrapping; sh.repeat.set(0.5, 0.5); sh.anisotropy = 8;
  const shm = patchMaterial(new T.MeshStandardMaterial({ map: sh, roughness: 1, color: 0xb9b0a0, side: 2 }), { key: 'proto-sh' });
  const gm = patchMaterial(new T.MeshStandardMaterial({ color: 0x9da3a6, metalness: 0.75, roughness: 0.5, side: 2 }), { key: 'proto-rail' });
  const W3 = [[0, 0.44], [0.05, 0.47], [0.05, 0.53], [0, 0.575], [0, 0.615], [0.05, 0.66], [0.05, 0.72], [0, 0.75]], posts = [];
  for (const a of [-1, 1]) { const s = new T.Mesh(strip((i) => [[a * (track.halfWidth[i] - 0.05), 0.0], [a * (track.halfWidth[i] + 0.55), -0.05], [a * (track.halfWidth[i] + 1.0), -0.2]], 2), shm); s.receiveShadow = true; s.userData.probeWorthy = false; group.add(s);
    const wd = (i) => (a > 0 ? track.wallLeft[i] : track.wallRight[i]) - 0.1; const g = new T.Mesh(strip((i) => W3.map(([q, y]) => [a * (wd(i) - q), y + 0.05]), 3), gm); g.castShadow = g.receiveShadow = true; g.userData.probeWorthy = true; group.add(g); for (let i = 0; i < n; i += Math.round(4 / track.spacing)) posts.push(P(i, a * (wd(i) + 0.12), 0.25)); }
  { const im = new T.InstancedMesh(new T.BoxGeometry(0.12, 0.95, 0.12), gm, posts.length), o = new T.Matrix4(); posts.forEach((q, i) => im.setMatrixAt(i, o.makeTranslation(...q))); im.castShadow = im.receiveShadow = true; im.userData.probeWorthy = false; group.add(im); }
  // 나무: 카메라를 보는 판 + 둥근 노멀로 게임 조명을 받는다
  const near = (x, z) => { let b = 1e9; for (let i = 0; i < n; i += 6) { const e = (track.px[i] - x) ** 2 + (track.pz[i] - z) ** 2; if (e < b) b = e; } return Math.sqrt(b); };
  const fir = firMaterials(fc, fn, fmeta); fir.mat.color.setRGB(0.5, 0.74, 0.6).multiplyScalar(num('firB', 1.18)); haze(fir.mat); const card = () => { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], 3)); g.setAttribute('normal', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); g.setIndex([0, 1, 2, 2, 1, 3]); g.boundingSphere = new T.Sphere(new T.Vector3(0, 0.5, 0), 0.75); return g; };
  const cells = new Map(), o3 = new T.Object3D(); let nt = 0;
  for (let i = 0; i < tr.length / 3; i++) { const x = tr[i * 3], z = tr[i * 3 + 1], h = tr[i * 3 + 2], e = Math.hypot(Math.max(0, Math.abs(x - 480) - 780), Math.max(0, Math.abs(z - 10) - 410)); if (e > num('td', 1100)) continue; const C = e > 0 ? 400 : 160, key = `${C}_${Math.floor(x / C)}_${Math.floor(z / C)}`; let l = cells.get(key); if (!l) cells.set(key, (l = [])); l.push([x, z, Math.max(5, h * 1.06), i]); nt++; }
  for (const [key, l] of cells) { const g = card(), im = new T.InstancedMesh(g, fir.mat, l.length), a = new Float32Array(l.length * 4), M = new T.Matrix4(); l.forEach(([x, z, h, i], u) => { const q = (i * 7919) % 20, ty = q < 14 ? 0 : 1, sp = fmeta.species[ty], sink = [0.2, 0.24][ty], k = (h / (sp.height * (1 - sink))) * sp.size; M.makeScale(k * (fmeta.fw / fmeta.frame) * (0.8 + ((i * 31) % 17) / 60), k, k * (fmeta.fw / fmeta.frame) * (0.8 + ((i * 31) % 17) / 60)).setPosition(x, hAt(x, z) - 0.4 - k * (sp.height / sp.size) * sink, z); im.setMatrixAt(u, M); a.set([((i * 97) % 628) / 100, sp.row, sp.bottom / sp.size, ((i * 53) % 101) / 101], u * 4); }); g.setAttribute('aTree', new T.InstancedBufferAttribute(a, 4)); im.castShadow = key.startsWith('160'); im.receiveShadow = false; im.customDepthMaterial = fir.depth; im.computeBoundingSphere(); im.userData.probeWorthy = false; group.add(im); }
  // 풀포기: 코스 100m 구간마다 한 묶음
  const gmat = haze(patchMaterial(new T.MeshStandardMaterial({ map: gr, alphaTest: 0.35, side: 2, roughness: 1 }), { key: 'proto-tuft', uniforms: { ...common, uS: { value: sp }, uPh: { value: no } }, vertexHeader: 'attribute vec3 aN;varying vec3 vTN;varying vec2 vGu;varying float vDs;', vertexAfter: [['#include <begin_vertex>', `vec3 iP=instanceMatrix[3].xyz;vTN=aN;vGu=vec2((iP.x-(${(X0 + 0.5).toFixed(1)}))/${(NX - 1).toFixed(1)},1.-(iP.z-(${(Z0 + 0.5).toFixed(1)}))/${(NZ - 1).toFixed(1)});
vDs=distance(iP,cameraPosition);float hs=fract(sin(dot(iP.xz,vec2(12.98,78.23)))*43758.5);float ks=smoothstep(${num('tuft', 80).toFixed(1)},${(num('tuft', 80) - 34).toFixed(1)},vDs+hs*14.);transformed.y*=ks*(1.-uSnow*.3);transformed.x*=1.-uSnow*.45;if(hs>1.-uSnow*.93)transformed*=0.;`]],
    fragmentHeader: TRI + GB + 'uniform sampler2D uPh;varying vec3 vTN;varying vec2 vGu;varying float vDs;', fragmentAfter: [['#include <color_fragment>', `vec3 cd=texture2D(map,vMapUv).rgb/vec3(.062,.079,.025);vec4 S=texture2D(uS,vGu);vec3 gb=gmead(gclean(textureLod(uPh,vGu,4.5).rgb),S);
diffuseColor.rgb=gb*mix(vec3(lum(cd)),cd,.35)*mix(.62,1.22,smoothstep(.0,.5,vMapUv.y))*${num('tb', 1.0).toFixed(2)};diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.72,.75,.78),uSnow*smoothstep(.75,.1,vMapUv.y)*.9);`], ['#include <normal_fragment_maps>', 'normal=normalize(mat3(viewMatrix)*vTN);']] }));
  const tuftGeo = () => { const g = new T.PlaneGeometry(1.3, 0.49, 1, 1).translate(0, 0.225, 0); return g; };
  const spc = (() => { const c = new OffscreenCanvas(NX, NZ).getContext('2d'); c.drawImage(sp.image, 0, 0); return c.getImageData(0, 0, NX, NZ).data; })(), tufts = [], seg = Math.round(60 / track.spacing); let e9 = 9; const R = () => (e9 = (e9 * 16807) % 2147483647) / 2147483647;
  for (let s = 0; s < n; s += seg) { const a = []; for (let q = 0; q < 16000; q++) { const i = (s + (R() * seg | 0)) % n, sd = R() < 0.5 ? 1 : -1, off = track.halfWidth[i] + 1.1 + R() ** 1.7 * 45, x = track.px[i] + track.lx[i] * off * sd + R() - 0.5, z = track.pz[i] + track.lz[i] * off * sd + R() - 0.5; if (!inN(x, z)) continue; const k = ((z - Z0) | 0) * NX + ((x - X0) | 0); if (spc[k * 4] > 90) continue; const w = near(x, z); if (w < 8.1) continue; a.push([x, z, w]); }
    const im = new T.InstancedMesh(tuftGeo(), gmat, a.length), aN = new Float32Array(a.length * 3); a.forEach(([x, z, w], i) => { o3.position.set(x, hAt(x, z) - 0.02, z); o3.rotation.set(0, R() * 3.14, 0); const k = (w < 11 ? 0.34 : w < 14 ? 0.55 : 0.85) * (0.7 + R() * 0.7); o3.scale.set((R() < 0.5 ? -1 : 1) * (0.75 + R() * 0.5), k, 1); o3.updateMatrix(); im.setMatrixAt(i, o3.matrix); const b = 0.75 + R() * 0.5; im.setColorAt(i, new T.Color(b * (0.95 + R() * 0.25), b, b * 0.8)); const e = 1.5, u = hAt(x - e, z) - hAt(x + e, z), v = hAt(x, z - e) - hAt(x, z + e), l = Math.hypot(u, 2 * e, v); aN.set([u / l, (2 * e) / l, v / l], i * 3); }); im.geometry.setAttribute('aN', new T.InstancedBufferAttribute(aN, 3)); im.receiveShadow = true; im.userData.probeWorthy = false; im.computeBoundingSphere(); group.add(im); tufts.push(im); }
  alpsUpdate = (cam) => { const c = cam.position; for (const t of tufts) { const b = t.boundingSphere; t.visible = b.center.distanceTo(c) - 45 < num('tuft', 80); } };
  console.info(`[alps] 지형 ${(tri / 1e6).toFixed(2)}M, 나무 ${nt}, 나무 묶음 ${cells.size}`);
  return { group, bake };
}
export let alpsUpdate = null;
