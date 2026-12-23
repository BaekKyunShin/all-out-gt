// @ts-nocheck  버리는 시험 코드: 알프스 지형을 실제 게임 렌더러에 올려 본다
import * as T from 'three';
import { patchMaterial, GLOBAL_UNIFORMS } from '../core/materialPatch';
const Q = new URLSearchParams(location.search), num = (k, d) => (Q.has(k) ? Number(Q.get(k)) : d);
export const ALP = Q.get('track') === 'alpine';
const N = __NR__ + '/nr/', SP = __NR__ + '/spike/';
let D = null;
async function load() {
  const F = async (u) => new Float32Array(await (await fetch(u)).arrayBuffer()), L = new T.TextureLoader();
  const tex = async (u, srgb, rep = true) => { const t = await L.loadAsync(u); if (srgb) t.colorSpace = T.SRGBColorSpace; if (rep) t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; return t; };
  const [m, nh, fh, tr] = await Promise.all([fetch(N + 'm.json').then((r) => r.json()), F(N + 'near.f32'), F(N + 'far.f32'), F(N + 'trees.f32')]);
  const [fo, no, sp, ...ts] = await Promise.all([tex(N + 'far.jpg', 1, false), tex(N + 'near.jpg', 1, false), tex(N + 'splat.png', 0, false), ...[0, 1, 2, 3].map((i) => tex(SP + `t${i}.png`, 1, false))]);
  for (const q of [nh, fh]) for (let i = 0; i < q.length; i++) q[i] -= 1240;
  const names = ['leafy_grass', 'aerial_grass_rock', 'forest_ground_04', 'rock_face_03'], d = {};
  await Promise.all(names.flatMap((n) => ['c', 'n'].map(async (c) => (d[n + c] = await tex(`${N}tex/${n}_${c}.jpg`, c === 'c')))));
  return { m, nh, fh, tr, fo, no, sp, ts, d };
}
if (ALP) D = await load();
const smp = (a, w, h, u, v) => { u = Math.max(0, Math.min(w - 1.001, u)); v = Math.max(0, Math.min(h - 1.001, v)); const i = u | 0, j = v | 0, f = u - i, g = v - j; return (a[j * w + i] * (1 - f) + a[j * w + i + 1] * f) * (1 - g) + (a[(j + 1) * w + i] * (1 - f) + a[(j + 1) * w + i + 1] * f) * g; };
const HAZE = `{float hz=1.-exp(-vFogDepth/uHaze);vec3 hc=fogColor;
#ifdef APEX_FOG_SUN
float hs=pow(max(dot(normalize(-vViewPosition),uFogSunDirView),0.),6.);hc=mix(fogColor,uFogSunColor,hs*.6);
#endif
gl_FragColor.rgb=mix(gl_FragColor.rgb,hc,hz);}`;
export function buildAlps(track, quality) {
  const { m, nh, fh, tr, fo, no, sp, ts, d } = D, [X0, Z0, NX, NZ] = m.near, FN = 1187, group = new T.Group(); group.name = 'alps';
  const inN = (x, z) => x > X0 + 1 && x < X0 + NX - 1 && z > Z0 + 1 && z < Z0 + NZ - 1, hF = (x, z) => smp(fh, FN, FN, (x - m.fx0) / 16 - 0.5, (z - m.fz0) / 16 - 0.5), hAt = (x, z) => (inN(x, z) ? smp(nh, NX, NZ, x - X0 - 0.5, z - Z0 - 0.5) : hF(x, z));
  const uHaze = { value: num('haze', 15000) }, uDeb = { value: 0 };
  const haze = (mat) => { const f = mat.onBeforeCompile; mat.onBeforeCompile = (q, r) => { f(q, r); q.uniforms.uHaze = uHaze; q.fragmentShader = 'uniform float uHaze;\n' + q.fragmentShader.replace('#include <fog_fragment>', HAZE); }; return mat; };
  const common = { rC: { value: d.rock_face_03c }, rN: { value: d.rock_face_03n } };
  const TRI = `varying vec3 vW;varying vec3 vNw;uniform sampler2D rC,rN;
vec3 tri(sampler2D t,vec3 p,vec3 w){return texture2D(t,p.zy).rgb*w.x+texture2D(t,p.xz).rgb*w.y+texture2D(t,p.xy).rgb*w.z;}
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
// 항공사진에 찍힌 햇빛·그늘을 눌러 반사율에 가깝게: 밝기 대비만 줄이고 색은 남긴다
vec3 delight(vec3 c,float k){float l=max(lum(c),.004);return c*pow(l/.16,-k);}`;
  const V = [['#include <begin_vertex>', 'vW=position;vNw=normal;']], VH = 'varying vec3 vW;varying vec3 vNw;';
  // 먼 산
  const far = (discard, key) => haze(patchMaterial(new T.MeshStandardMaterial({ map: fo, roughness: 1 }), { key, vertexHeader: VH, vertexAfter: V, uniforms: common, fragmentHeader: TRI + '\nvec3 fBump;float fR;',
    fragmentAfter: [['#include <map_fragment>', `${discard ? `if(vW.x>${X0 + 3}.&&vW.x<${X0 + NX - 3}.&&vW.z>${Z0 + 3}.&&vW.z<${Z0 + NZ - 3}.)discard;` : ''}
vec3 wn0=normalize(vNw);fR=smoothstep(.74,.5,wn0.y+(lum(texture2D(rC,vW.xz*.006).rgb)-.115)*1.1);vec3 w=pow(abs(wn0),vec3(4.));w/=w.x+w.y+w.z;
vec3 o=delight(diffuseColor.rgb,.25);float g=lum(o);
// 가파른 벽: 위에서 찍은 사진이 세로로 늘어지므로 바위 스캔의 결로 바꾼다
vec3 r1=tri(rC,vW*vec3(.0042),w),r2=tri(rC,vW*.017,w),r3=tri(rC,vW*.0011+.3,w);float ra=.115;
float det=pow(lum(r1)/ra,.8)*pow(lum(r2)/ra,.55)*pow(lum(r3)/ra,.6);
vec3 rock=mix(vec3(g),o,.4)*.85*vec3(1.03,1.,.96);rock=mix(rock,vec3(.175,.168,.162),.5)*clamp(det,.3,1.9);
vec3 veg=mix(vec3(g),o,1.15)*.82*mix(1.,clamp(pow(lum(r2)/ra,.35),.7,1.3),.6);
diffuseColor.rgb=mix(veg,rock,fR)*${num('farB', 0.95).toFixed(3)};
fBump=(tri(rN,vW*.0042,w)*2.-1.)*1.2+(tri(rN,vW*.017,w)*2.-1.)*.8;
diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.78,.82,.88),uSnow*smoothstep(.45,.8,wn0.y)*smoothstep(.02,.09,g));`],
    ['#include <normal_fragment_maps>', 'normal=normalize(mat3(viewMatrix)*normalize(vNw+vec3(fBump.x,0.,-fBump.y)*mix(.12,.55,fR)));']] }));
  const fm = far(true, 'proto-far'), fmAll = far(false, 'proto-far-all');
  // 가까운 땅
  const nm = haze(patchMaterial(new T.MeshStandardMaterial({ map: no, roughness: 1 }), { key: 'proto-near', vertexHeader: VH, vertexAfter: V, uniforms: { ...common, uS: { value: sp }, gC: { value: d.leafy_grassc }, gN: { value: d.leafy_grassn }, aC: { value: d.aerial_grass_rockc }, fC: { value: d.forest_ground_04c } },
    fragmentHeader: TRI + `uniform sampler2D uS,gC,gN,aC,fC;vec3 gBump;
vec3 det(sampler2D t,vec2 u){vec3 c=texture2D(t,u).rgb;vec3 a=textureLod(t,u,9.).rgb;return c/max(a,vec3(.02));}`,
    fragmentAfter: [['#include <map_fragment>', `vec4 S=texture2D(uS,vMapUv);float dist=length(vW-cameraPosition);
vec3 o=delight(texture2D(map,vMapUv).rgb,.4),om=delight(textureLod(map,vMapUv,4.5).rgb,.4);float nearK=smoothstep(140.,18.,dist);
vec3 base=mix(o,om,nearK*.85);vec3 meadow=vec3(.098,.128,.046);base=mix(base,meadow,clamp(S.a*1.2+S.b,0.,.85));base=mix(vec3(lum(base)),base,.86);
vec3 g1=det(gC,vW.xz*.45),g2=det(gC,vW.zx*.11+.3),g3=det(aC,vW.xz*.021);
vec3 grass=base*mix(vec3(1.),g1,.85*nearK)*mix(vec3(1.),g2,.55)*mix(vec3(1.),g3,.45);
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
  const FW = FN * 16; for (let z = 0; z < FN - 1; z += 64) for (let x = 0; x < FN - 1; x += 64) { const w = Math.min(64, FN - 1 - x), h = Math.min(64, FN - 1 - z), cx = m.fx0 + (x + w / 2) * 16, cz = m.fz0 + (z + h / 2) * 16, e = Math.hypot(cx - 450, cz), c = e < 5500 ? 1 : 2; if (e > 9500) continue; add(grid(Math.ceil(w / c) + 1, Math.ceil(h / c) + 1, 16 * c, m.fx0 + 8 + x * 16, m.fz0 + 8 + z * 16, (X, Z) => hF(X, Z) - (inN(X, Z) ? 6 : 0), m.fx0, m.fz0, FW, FW), fm, false, false); }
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
  const BB = 'vec4 iP=instanceMatrix*vec4(0.,0.,0.,1.);float iH=length(instanceMatrix[1].xyz),iW=length(instanceMatrix[0].xyz);vec3 rt=normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0]));';
  const tm = ts.map((t, i) => { const mt = haze(patchMaterial(new T.MeshStandardMaterial({ map: t, alphaTest: 0.42, alphaToCoverage: true, side: 2, roughness: 0.95, color: new T.Color(1.75, 1.8, 1.45) }), { key: 'proto-tree', vertexHeader: 'varying vec2 vQ;varying vec3 vRt;', vertexAfter: [], fragmentHeader: 'varying vec2 vQ;varying vec3 vRt;', fragmentAfter: [['#include <map_fragment>', `float tl=dot(diffuseColor.rgb,vec3(.33));diffuseColor.rgb=mix(vec3(tl),diffuseColor.rgb,.8)*mix(.55,1.08,smoothstep(.0,.75,vQ.y));diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.7,.74,.8),uSnow*smoothstep(.3,.9,vQ.y)*.6);`], ['#include <normal_fragment_maps>', 'vec3 tn=normalize(vRt*vQ.x*1.5+vec3(0.,.55+vQ.y*.5,0.)+cross(vRt,vec3(0.,1.,0.))*.55*(1.-abs(vQ.x)));normal=normalize(mat3(viewMatrix)*tn);']] }));
    const f = mt.onBeforeCompile; mt.onBeforeCompile = (q, r) => { f(q, r); q.vertexShader = q.vertexShader.replace('#include <project_vertex>', BB + 'vQ=vec2(position.x*2./ASP,position.y);vRt=rt;vec3 wp=iP.xyz+rt*position.x*iW+vec3(0.,position.y*iH,0.);vec4 mvPosition=viewMatrix*vec4(wp,1.);gl_Position=projectionMatrix*mvPosition;').replace('#include <worldpos_vertex>', 'vec4 worldPosition=vec4(wp,1.);'); q.vertexShader = '#define ASP ' + (t.image.width / t.image.height).toFixed(4) + '\n' + q.vertexShader; }; mt.customProgramCacheKey = () => 'proto-tree' + i;
    const dm = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: t, alphaTest: 0.42, side: 2 }); dm.onBeforeCompile = (q) => { q.vertexShader = q.vertexShader.replace('#include <project_vertex>', BB + 'vec3 wp=iP.xyz+rt*position.x*iW+vec3(0.,position.y*iH,0.);vec4 mvPosition=viewMatrix*vec4(wp,1.);gl_Position=projectionMatrix*mvPosition;'); };
    return { mt, dm, g: new T.PlaneGeometry(t.image.width / t.image.height, 1).translate(0, 0.485, 0) }; });
  const cells = new Map(), o3 = new T.Object3D(); let nt = 0;
  for (let i = 0; i < tr.length / 3; i++) { const x = tr[i * 3], z = tr[i * 3 + 1], h = tr[i * 3 + 2], e = Math.hypot(Math.max(0, Math.abs(x - 480) - 780), Math.max(0, Math.abs(z - 10) - 410)); if (e > num('td', 1100)) continue; const q = (i * 7919) % 10, ty = h < 9 ? (q < 5 ? 1 : 0) : q < 5 ? 0 : q < 9 ? 2 : 3, C = e > 0 ? 400 : 160, key = `${C}_${Math.floor(x / C)}_${Math.floor(z / C)}_${ty}`; let l = cells.get(key); if (!l) cells.set(key, (l = [])); l.push([x, z, Math.max(5, h * 1.06), i]); nt++; }
  for (const [key, l] of cells) { const ty = +key.split('_')[3], c = tm[ty], im = new T.InstancedMesh(c.g, c.mt, l.length); l.forEach(([x, z, h, i], u) => { o3.position.set(x, hAt(x, z) - 0.4, z); const w = 0.85 + ((i * 31) % 17) / 40; o3.scale.set(h * w, h, h); o3.rotation.set(0, 0, 0); o3.updateMatrix(); im.setMatrixAt(u, o3.matrix); const b = 0.75 + ((i * 53) % 29) / 58; im.setColorAt(u, new T.Color(b * (0.95 + ((i * 17) % 13) / 90), b, b)); }); im.castShadow = key.startsWith('160'); im.receiveShadow = false; im.customDepthMaterial = c.dm; im.computeBoundingSphere(); im.boundingSphere.radius += 30; im.userData.probeWorthy = false; group.add(im); }
  // 풀포기: 코스 100m 구간마다 한 묶음
  const gc = document.createElement('canvas'); gc.width = gc.height = 256; { const c = gc.getContext('2d'); let e = 5; const R = () => (e = (e * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 120; i++) { const x = 20 + R() * 216, h = 70 + R() * 175, b = (R() - 0.5) * 70; c.fillStyle = `hsl(${68 + R() * 30},${24 + R() * 20}%,${26 + R() * 24}%)`; c.beginPath(); c.moveTo(x - 3, 256); c.quadraticCurveTo(x + b * 0.2 - 2, 256 - h * 0.6, x + b, 256 - h); c.quadraticCurveTo(x + b * 0.2 + 3, 256 - h * 0.6, x + 4, 256); c.fill(); } }
  const gt = new T.CanvasTexture(gc); gt.colorSpace = T.SRGBColorSpace; const gmat = patchMaterial(new T.MeshStandardMaterial({ map: gt, alphaTest: 0.35, side: 2, roughness: 1, color: 0xb4b68c }), { key: 'proto-tuft', fragmentAfter: [['#include <normal_fragment_maps>', 'normal=normalize(mat3(viewMatrix)*vec3(0.,1.,0.));']] });
  const spc = (() => { const c = new OffscreenCanvas(NX, NZ).getContext('2d'); c.drawImage(sp.image, 0, 0); return c.getImageData(0, 0, NX, NZ).data; })(), tufts = [], seg = Math.round(60 / track.spacing); let e9 = 9; const R = () => (e9 = (e9 * 16807) % 2147483647) / 2147483647;
  for (let s = 0; s < n; s += seg) { const a = []; for (let q = 0; q < 16000; q++) { const i = (s + (R() * seg | 0)) % n, sd = R() < 0.5 ? 1 : -1, off = track.halfWidth[i] + 1.1 + R() ** 1.7 * 45, x = track.px[i] + track.lx[i] * off * sd + R() - 0.5, z = track.pz[i] + track.lz[i] * off * sd + R() - 0.5; if (!inN(x, z)) continue; const k = ((z - Z0) | 0) * NX + ((x - X0) | 0); if (spc[k * 4] > 90) continue; const w = near(x, z); if (w < 8.1) continue; a.push([x, z, w]); }
    const im = new T.InstancedMesh(new T.PlaneGeometry(0.55, 0.42).translate(0, 0.17, 0), gmat, a.length); a.forEach(([x, z, w], i) => { o3.position.set(x, hAt(x, z) - 0.02, z); o3.rotation.set(0, R() * 3.14, 0); const k = (w < 13.5 ? 0.42 : 0.85) * (0.7 + R() * 0.7); o3.scale.set(1 + R() * 0.6, k, 1); o3.updateMatrix(); im.setMatrixAt(i, o3.matrix); const b = 0.75 + R() * 0.5; im.setColorAt(i, new T.Color(b * (0.95 + R() * 0.25), b, b * 0.8)); }); im.receiveShadow = true; im.userData.probeWorthy = false; im.computeBoundingSphere(); group.add(im); tufts.push(im); }
  alpsUpdate = (cam) => { const c = cam.position; for (const t of tufts) { const b = t.boundingSphere; t.visible = b.center.distanceTo(c) - 45 < num('tuft', 55); } };
  console.info(`[alps] 지형 ${(tri / 1e6).toFixed(2)}M, 나무 ${nt}, 나무 묶음 ${cells.size}`);
  return { group, bake };
}
export let alpsUpdate = null;
