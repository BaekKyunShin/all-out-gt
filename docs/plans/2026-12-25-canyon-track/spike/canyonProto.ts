// 버리는 시험 코드: 협곡 배경(설계의 근거 그림용).
import { BufferAttribute, BufferGeometry, Color, DataArrayTexture, DataTexture, FloatType, Group, HalfFloatType, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, MeshStandardMaterial, NoColorSpace, Quaternion, RedFormat, RepeatWrapping, RGBAFormat, SRGBColorSpace, TextureLoader, UnsignedByteType, Vector3, DoubleSide, type Object3D, type Texture, type WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Conditions } from '../../../../data/conditions';
import type { TrackDef } from '../../../../data/tracks/types';
import type { Track } from '../../../../sim/track/track';
import { patchMaterial } from '../../../core/materialPatch';
import type { QualitySettings } from '../../../core/quality';
import { sunDirection } from '../../../env/environment';
import { PROBE_LAYER } from '../../../env/reflectionProbe';
import { buildRunoffGeometry } from '../../roadMesh';
import { buildVenue, venueTitle } from '../venue';
import { buildFloodlights, floodlit, type Floodlights } from './floodlights';
import { shadedSunBegin } from './ground';
import { hillShade } from './hillShade';
import { alpineSite } from './site';
import { createVeil, veiled, veilOf } from './veil';

export interface AlpineScenery { group: Group; floods: Floodlights; bakeProps: Group; readonly ready: Promise<void>; readonly loaded: boolean; onChange?: () => void; warm?: (root: Object3D) => Promise<void>; applyConditions(c: Conditions): void; dispose(): void }
const U = '/assets/canyon/';
const BOX = [-700, -1000, 1800, 2000];
const LEAF = 0.026, TWIG = 0.026;
const LAYERS = ['wallA', 'wallB', 'wallC', 'fine', 'slab', 'ledge', 'soil', 'sand'];

const bin = async (f: string): Promise<ArrayBuffer> => (await fetch(U + f)).arrayBuffer();
async function geometry(f: string): Promise<BufferGeometry> {
  const b = await bin(f); const [n, m] = new Uint32Array(b, 0, 2) as unknown as [number, number]; let o = 8; const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(b, o, n * 3), 3)); o += n * 12;
  g.setAttribute('normal', new BufferAttribute(new Int8Array(b, o, n * 4), 4, true)); o += n * 4;
  g.setAttribute('aVis', new BufferAttribute(new Uint8Array(b, o, n * 4), 4, true)); o += n * 4;
  g.setIndex(new BufferAttribute(new Uint32Array(b, o, m), 1)); g.computeBoundingSphere(); return g;
}
async function layers(kind: 'c' | 'n', size = 1024): Promise<DataArrayTexture> {
  const out = new Uint8Array(size * size * 4 * LAYERS.length); const cv = new OffscreenCanvas(size, size), cx = cv.getContext('2d', { willReadFrequently: true })!;
  await Promise.all(LAYERS.map(async (l, i) => { const im = await createImageBitmap(await (await fetch(`${U}${l}_${kind}.png`)).blob(), { resizeWidth: size, resizeHeight: size, resizeQuality: 'high', colorSpaceConversion: 'none' }); cx.drawImage(im, 0, 0); out.set(cx.getImageData(0, 0, size, size).data, i * size * size * 4); }));
  const t = new DataArrayTexture(out, size, size, LAYERS.length); t.format = RGBAFormat; t.type = UnsignedByteType; t.colorSpace = kind === 'c' ? SRGBColorSpace : NoColorSpace; t.wrapS = t.wrapT = RepeatWrapping; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}
const HEAD = /* glsl */ `
uniform sampler2D cGround; uniform sampler2D cFar; uniform sampler2D cShade; uniform sampler2DArray tC; uniform sampler2DArray tN; uniform vec4 cBox; uniform float cShadeOn;
varying vec3 vAt; varying vec3 vWn; varying vec2 vVis;
vec3 cN; float cSun; float cRough;
float h1(float n){return fract(sin(n*127.1)*43758.5453);} float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){return n2(p)*.55+n2(p*2.13+7.)*.29+n2(p*4.7+3.)*.16;}
struct S{vec3 c;vec2 n;};
S tap(vec2 uv,float l,vec2 dx,vec2 dy){S s;s.c=textureGrad(tC,vec3(uv,l),dx,dy).rgb*2.5;s.n=textureGrad(tN,vec3(uv,l),dx,dy).xy*2.-1.;return s;}
// 되풀이가 보이지 않게: 잡음으로 고른 두 자리를 섞는다
S free(vec2 uv,float l,float k){vec2 dx=dFdx(uv),dy=dFdy(uv);float q=k*7.;float i=floor(q),f=fract(q);vec2 a=vec2(h1(i),h1(i+37.)),b=vec2(h1(i+1.),h1(i+38.));S s=tap(uv+a,l,dx,dy),t=tap(uv+b,l,dx,dy);float w=smoothstep(.25,.75,f+.25*(dot(t.c-s.c,vec3(.33))));s.c=mix(s.c,t.c,w);s.n=mix(s.n,t.n,w);return s;}
S mixS(S a,S b,float w){a.c=mix(a.c,b.c,w);a.n=mix(a.n,b.n,w);return a;}
S mulS(S a,S b,float w,float k){a.c*=mix(vec3(1.),b.c,w);a.n+=b.n*w*k;return a;}
S wall(float u,float y,float d,float foot,vec2 at){
  float z=fb(vec2(u/90.,y/160.)+at.x*.001);float dip=y+u*.012;
  S a=free(vec2(u/62.,-dip/58.),0.,fb(vec2(u/130.,y/220.)+3.));
  S b=free(vec2(u/46.,-dip/26.),1.,fb(vec2(u/90.,y/100.)+9.));
  S c=free(vec2(u/27.,-dip/50.),2.,fb(vec2(u/70.,y/150.)+5.));
  S s=mixS(a,c,smoothstep(.64,.72,z));s=mixS(s,b,smoothstep(.36,.29,z));
  s.n*=.75;s.c=mix(vec3(1.),s.c,1.05);
  float near=1.-smoothstep(30.,150.,d);
  if(near>.01){S f=free(vec2(u/13.,-dip/4.6),3.,fb(vec2(u/17.,y/9.)+1.));s=mulS(s,f,near*.75,1.1);}
  vec3 tone=mix(vec3(.43,.176,.098),vec3(.32,.120,.068),smoothstep(.35,.7,fb(vec2(u/55.,y/34.)+17.)));
  tone=mix(tone,vec3(.52,.25,.152),smoothstep(.58,.8,fb(vec2(u/40.,y/12.)+31.))*.5);
  // 얇은 가로 층(켜)
  tone*=.93+.14*n2(vec2(u*.01,dip*1.3))*n2(vec2(u*.02+4.,dip*.31))*2.;
  s.c=mix(vec3(dot(s.c,vec3(.3,.5,.2))),s.c,.55)*tone;
  float led=1.-smoothstep(-1.2,1.2,foot+(fb(vec2(u/16.,1.))-.5)*5.);
  if(led>.01){S l=free(vec2(u/7.,-dip/5.2),5.,fb(vec2(u/19.,y/40.)+2.));l.c=l.c*vec3(.30,.100,.055);l.n*=1.3;s=mixS(s,l,led);}
  return s;
}
`;
const BODY = /* glsl */ `
vec3 gN=normalize(vWn);float gD=length(vViewPosition);vec2 gUv=(vAt.xz-cBox.xy)/cBox.zw;
bool inBox=all(greaterThan(gUv,vec2(.001)))&&all(lessThan(gUv,vec2(.999)));
vec3 soil=inBox?texture2D(cGround,vec2(gUv.x,1.-gUv.y)).rgb:vec3(0.);
if(!inBox){vec3 f=texture2D(cFar,vec2((vAt.x+4350.)/8000.,1.-(vAt.z+4900.)/8000.)).rgb;f=pow(max(f,vec3(.02))/vec3(.41,.31,.22),vec3(1.05,1.2,1.35))*vec3(.40,.215,.135);soil=clamp(f,vec3(.03),vec3(.75));}
float foot=vVis.y*127.5-64.;float bandy=smoothstep(-24.,-13.,foot)*(1.-smoothstep(-1.,2.,foot));
soil*=vec3(.97,.80,.67);
{float mid=(1.-smoothstep(260.,900.,gD))*smoothstep(12.,45.,gD);S g1=free(vAt.xz/21.,6.,fb(vAt.xz/60.)),g2=free(vAt.zx/47.,7.,fb(vAt.xz/90.+2.));float l1=dot(g1.c,vec3(.33)),l2=dot(g2.c,vec3(.33));soil*=mix(1.,pow(l1,1.5)*pow(l2,1.2),mid*.85);
float red=smoothstep(.42,.66,fb(vAt.xz*.035)+.25*(fb(vAt.xz*.31)-.5));soil=mix(soil,soil*vec3(.90,.64,.50),red*.75);}
float wl=smoothstep(mix(.80,.94,bandy),mix(.60,.76,bandy),gN.y+(fb(vAt.xz*.21)-.5)*.12);soil=mix(soil,soil*vec3(.88,.70,.60),bandy*.8*smoothstep(.985,.93,gN.y));
vec3 flatC=soil;vec3 bump=vec3(0.);
float nr=1.-smoothstep(25.,120.,gD);
if(nr>.01&&wl<.99){S a=free(vAt.xz/2.6,6.,fb(vAt.xz/9.)),b=free(vAt.zx/3.4,7.,fb(vAt.xz/13.+5.));float k=smoothstep(.4,.6,fb(vAt.xz/11.+40.));S s=mixS(a,b,k);flatC*=mix(vec3(1.),pow(vec3(dot(s.c,vec3(.33)))*.4+s.c*.6,vec3(1.35)),nr);bump=vec3(s.n.x,0.,-s.n.y)*nr*1.4;}
vec3 col=flatC;vec3 nn=normalize(gN+bump);
if(wl>.01){
  vec2 w=pow(abs(gN.xz),vec2(6.));w/=max(w.x+w.y,1e-5);vec3 wc=vec3(0.),wn=vec3(0.);
  float sx=gN.x>0.?-1.:1.,sz=gN.z>0.?1.:-1.;
  if(w.x>.02){S s=wall(vAt.z*sx,vAt.y,gD,foot,vAt.xz);wc+=s.c*w.x;wn+=vec3(0.,s.n.y,s.n.x*sx)*w.x;}
  if(w.y>.02){S s=wall(vAt.x*sz+311.,vAt.y,gD,foot,vAt.xz);wc+=s.c*w.y;wn+=vec3(s.n.x*sz,s.n.y,0.)*w.y;}
  col=mix(flatC,wc,wl);nn=normalize(mix(nn,gN+wn*.9,wl));
}
cN=nn;
{float h=texture2D(cShade,gUv).r;cSun=inBox?smoothstep(-.9,.9,vAt.y-h+.35):1.;}
diffuseColor.rgb=col;
`;
const LITE = /* glsl */ `
vec3 gN=normalize(vWn);vec2 gUv=(vAt.xz-cBox.xy)/cBox.zw;bool inBox=all(greaterThan(gUv,vec2(.001)))&&all(lessThan(gUv,vec2(.999)));
vec2 wv=abs(gN.x)>abs(gN.z)?vec2(vAt.z,-vAt.y):vec2(vAt.x,-vAt.y);vec2 dx=dFdx(wv)/62.,dy=dFdy(wv)/62.,gx=dFdx(vAt.xz),gy=dFdy(vAt.xz);float gD=length(vViewPosition);
vec3 col;vec3 nn=gN;
if(gN.y<.7){col=textureGrad(tC,vec3(wv/62.,0.),dx,dy).rgb*2.5*vec3(.40,.16,.09);vec2 t=textureGrad(tN,vec3(wv/62.,0.),dx,dy).xy*2.-1.;nn=normalize(gN+vec3(t.x,t.y,t.x)*.6);if(gD<120.){col*=textureGrad(tC,vec3(wv/13.,3.),dx*4.8,dy*4.8).rgb*2.5;}}
else{col=inBox?texture2D(cGround,vec2(gUv.x,1.-gUv.y)).rgb:texture2D(cFar,vec2((vAt.x+4350.)/8000.,1.-(vAt.z+4900.)/8000.)).rgb;if(gD<120.){col*=textureGrad(tC,vec3(vAt.xz/2.6,6.),gx/2.6,gy/2.6).rgb*2.5;vec2 t=textureGrad(tN,vec3(vAt.xz/2.6,6.),gx/2.6,gy/2.6).xy*2.-1.;nn=normalize(gN+vec3(t.x,0.,-t.y));}}
cN=nn;{float h=texture2D(cShade,gUv).r;cSun=inBox?smoothstep(-.9,.9,vAt.y-h+.35):1.;}
diffuseColor.rgb=col;
`;
function dress(m: MeshStandardMaterial, u: Record<string, { value: unknown }>, key: string, inst = false): MeshStandardMaterial {
  return patchMaterial(m, { key, uniforms: u, vertexHeader: 'attribute vec4 aVis;varying vec3 vAt;varying vec3 vWn;varying vec2 vVis;', vertexAfter: [['#include <begin_vertex>', `vec4 at4=vec4(transformed,1.);${inst ? '\n#ifdef USE_INSTANCING\nat4=instanceMatrix*at4;\n#endif\n' : ''}vAt=(modelMatrix*at4).xyz;vWn=normalize(mat3(modelMatrix)*objectNormal);vVis=${inst ? 'vec2(.85,0.)' : 'aVis.xy'};`]], fragmentHeader: HEAD,
    fragmentAfter: [['#include <map_fragment>', inst ? 'cSun=1.;{vec2 q=(vAt.xz-cBox.xy)/cBox.zw;float h=texture2D(cShade,q).r;cSun=smoothstep(-.9,.9,vAt.y-h+.5);}' : location.search.includes('lite') ? LITE : BODY], ...(inst ? [] : [['#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(cN,0.)).xyz);'] as [string, string]]),
      ['#include <aomap_fragment>', `{float o=clamp(vVis.x*2.05,0.,1.);reflectedLight.indirectDiffuse*=mix(.12,1.,o);reflectedLight.indirectSpecular*=o;reflectedLight.indirectDiffuse+=diffuseColor.rgb*cBounce*(1.-o)*${inst ? '.6' : '1.'};}`]],
    fragmentReplace: [['#include <lights_fragment_begin>', shadedSunBegin('cSun')], ['#include <common>', '#include <common>\nuniform vec3 cBounce;']] });
}
export function buildAlpineScenery(track: Track, def: Pick<TrackDef, 'name' | 'startS'>, renderer: WebGLRenderer, quality: Pick<QualitySettings, 'level' | 'sceneryDensity'>, seed: number): AlpineScenery {
  void renderer; void quality; const group = new Group(); group.name = 'alpine'; const bakeProps = new Group(); bakeProps.userData['keep'] = true; bakeProps.userData['eye'] = [track.px[0]!, track.py[0]! + 2, track.pz[0]!];
  const veil = createVeil(); const floods = buildFloodlights(track, def.startS, { x0: -1024, z0: -1024, size: 2048 }); const site = alpineSite(track, def.startS);
  const venue = buildVenue(track, { startS: def.startS, title: venueTitle(def), aprons: site.aprons, openEnds: true }, site, seed); if (!location.search.includes('novenue')) for (const m of venue.meshes) { m.matrixAutoUpdate = false; m.renderOrder = 0.4; group.add(m); }
  const blank = new DataTexture(new Float32Array([-1e3]), 1, 1, RedFormat, FloatType); blank.needsUpdate = true;
  const u = { cGround: { value: null as Texture | null }, cFar: { value: null as Texture | null }, cShade: { value: blank as Texture }, tC: { value: null as unknown }, tN: { value: null as unknown }, cBox: { value: BOX }, cShadeOn: { value: 1 }, cBounce: { value: new Color(0.3, 0.12, 0.07) } };
  const shades: Record<string, DataTexture> = {}; const raw: Record<string, Uint16Array> = {}; let loaded = false, cond: Conditions | undefined, hill: ReturnType<typeof hillShade> | undefined;
  const half = (h: number): number => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; return e === 0 ? s * f * 2 ** -24 : s * (1 + f / 1024) * 2 ** (e - 15); };
  const relight = (): void => { const c = cond; if (!c || !loaded) return; const k = c.time === 'day' ? 'day' : 'sunset'; const clear = c.weather === 'clear' && c.time !== 'night'; u.cShade.value = clear ? shades[k]! : blank;
    const b = c.sunIntensity * (clear ? 1 : 0.15); u.cBounce.value.setRGB(b * 0.40 * c.sunColor[0], b * 0.165 * c.sunColor[1], b * 0.095 * c.sunColor[2]);
    if (hill) { if (clear) sunDirection(c.sunElevationDeg, c.sunAzimuthDeg, hill.sun); else hill.sun.set(0, 0, 0); }
    if (clear) { const w = k === 'day' ? 1800 : 900, st = 1800 / w, a = raw[k]!; const n = Math.sqrt((floods.uniforms.floodMap.value.image.data as Uint8Array).length / 2), cell = 2048 / n; floods.shade((i) => { const x = -1024 + ((i % n) + 0.5) * cell, z = -1024 + (Math.floor(i / n) + 0.5) * cell; const ii = Math.floor((x + 700) / st), jj = Math.floor((z + 1000) / st); if (ii < 0 || jj < 0 || ii >= w || jj >= 2000 / st) return 255; let y = 0; { const near = gy(x, z); y = near; } return half(a[jj * w + ii]!) > y + 0.6 ? 0 : 255; }, n * n); } };
  let ground: Float32Array | undefined; const gy = (x: number, z: number): number => { const i = Math.round((x + 700) / 2), j = Math.round((z + 1000) / 2); return ground ? ground[Math.min(999, Math.max(0, j)) * 900 + Math.min(899, Math.max(0, i))]! : 0; };
  const scenery: AlpineScenery = { group, floods, bakeProps, ready: Promise.resolve(), get loaded() { return loaded; }, applyConditions(c) { cond = c; veil.set(veilOf(c)); relight(); }, dispose() { /* 시험 */ } } as AlpineScenery;
  (scenery as { ready: Promise<void> }).ready = (async () => {
    const tl = new TextureLoader(), col = async (f: string): Promise<Texture> => { const t = await tl.loadAsync(U + f); t.colorSpace = SRGBColorSpace; t.anisotropy = 8; return t; };
    const gl = new GLTFLoader();
    const [near, thin, far, tC, tN, g, f, sd, ss, gb, bushes, rb, sl, ...rocks] = await Promise.all([geometry('near.bin'), geometry('near_low.bin'), geometry('far_low.bin').then((g) => { const a = g.getAttribute('aVis').array as Uint8Array; for (let i = 1; i < a.length; i += 4) a[i] = 255; return g; }), layers('c'), layers('n'), col('ground.jpg'), col('far.jpg'), bin('shade_day.bin'), bin('shade_sunset.bin'), bin('gy.bin'), bin('bushes.bin'), gl.loadAsync(U + 'wild_rooibos_bush.glb'), gl.loadAsync(U + 'searsia_lucida.glb'), ...[2, 3, 4, 5].map((i) => gl.loadAsync(`${U}namaqualand_boulder_0${i}.glb`))]);
    ground = new Float32Array(gb); for (const [k, b, w, h] of [['day', sd, 1800, 2000], ['sunset', ss, 900, 1000]] as const) { raw[k] = new Uint16Array(b); const t = new DataTexture(raw[k]!, w, h, RedFormat, HalfFloatType); t.minFilter = t.magFilter = LinearFilter; t.needsUpdate = true; shades[k] = t; }
    u.cGround.value = g; u.cFar.value = f; u.tC.value = tC; u.tN.value = tN;
    const mat = veiled(floodlit(dress(new MeshStandardMaterial({ roughness: 0.94, metalness: 0 }), u, 'canyon'), floods.uniforms), veil.uniforms);
    const add = (geo: BufferGeometry, name: string, recv: boolean): Mesh => { const m = new Mesh(geo, mat); m.name = name; m.receiveShadow = recv; m.renderOrder = name === 'far' ? 2 : 1; m.userData['probeWorthy'] = false; group.add(m); return m; };
    add(location.search.includes('lite') ? thin : near, 'near', true); add(far, 'far', false);
    const verge = buildRunoffGeometry(track); const nv = verge.getAttribute('position').count; verge.setAttribute('aVis', new BufferAttribute(new Uint8Array(nv * 4).fill(125), 4, true)); add(verge, 'verge', true);
    for (const geo of [thin, far]) { bakeProps.add(new Mesh(geo, mat)); const m = new Mesh(geo, mat); m.name = 'low'; m.layers.set(PROBE_LAYER); m.userData['probeWorthy'] = true; group.add(m); }
    hill = hillShade(thin, floods.uniforms); group.add(hill.mesh);
    // 덤불·바위
    const R = (() => { let s = 12345; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })(); const near2 = (x: number, z: number): number => { let b = 1e9; for (let i = 0; i < track.count; i += 6) b = Math.min(b, (track.px[i]! - x) ** 2 + (track.pz[i]! - z) ** 2); return Math.sqrt(b); };
    const plants: { p: Vector3; r: number; d: number }[] = []; const B = new Float32Array(bushes); for (let i = 0; i < B.length; i += 4) { const x = B[i]!, z = B[i + 2]!; const d = near2(x, z); if (d < 230) plants.push({ p: new Vector3(x, gy(x, z), z), r: B[i + 3]!, d }); }
    const Q = location.search; const inst = (root: Object3D, name: RegExp, list: { p: Vector3; s: number; c: Color }[], key: string, rock = false): void => { if (Q.includes('bare')) return; const parts: Mesh[] = []; root.updateMatrixWorld(true); root.traverse((o) => { if ((o as Mesh).isMesh && (name.test(o.name) || name.test(o.parent?.name ?? ''))) parts.push(o as Mesh); }); const sum = new Vector3(), mn = new Vector3(1e9, 1e9, 1e9), mx = new Vector3(-1e9, -1e9, -1e9); for (const m of parts) { m.geometry.computeBoundingBox(); mn.min(m.geometry.boundingBox!.min); mx.max(m.geometry.boundingBox!.max); } sum.addVectors(mn, mx).multiplyScalar(0.5); const wide = Math.max(mx.x - mn.x, mx.z - mn.z);
      for (const part of parts) { const src = part.material as MeshStandardMaterial; const m = src.clone(); m.transparent = false; m.depthWrite = true; if (!rock) { m.alphaTest = 0.35; m.side = DoubleSide; } m.envMapIntensity = 0.8; if (rock) { m.metalness = 0; m.metalnessMap = null; }
        dress(m, u, `canyon-${rock ? 'rock' : 'plant'}`, true); if (!rock) { const before = m.onBeforeCompile; const mean = /leaves/.test(src.name) ? LEAF : TWIG; m.onBeforeCompile = (s, r) => { before.call(m, s, r); s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `{float l=dot(diffuseColor.rgb,vec3(.3,.5,.2));diffuseColor.rgb=vec3(clamp(l/${mean.toFixed(4)},.25,2.2));}\n#include <color_fragment>`); }; m.customProgramCacheKey = () => `canyon-plant-${mean}`; } if (rock) { const before = m.onBeforeCompile; m.onBeforeCompile = (s, r) => { before.call(m, s, r); s.fragmentShader = s.fragmentShader.replace('cSun=1.;', 'cSun=1.;{float l=dot(diffuseColor.rgb,vec3(.3,.5,.2));diffuseColor.rgb=pow(clamp(l/.17,0.,2.4),.9)*vec3(.40,.178,.108);}'); }; }
        const geo = part.geometry.clone().translate(-sum.x, -mn.y, -sum.z).scale(1 / wide, 1 / wide, 1 / wide); const im = new InstancedMesh(geo, m, list.length); const M = new Matrix4(), q = new Quaternion(), sc = new Vector3(), up = new Vector3(0, 1, 0);
        list.forEach((l, i) => { q.setFromAxisAngle(up, h(i) * 6.283); if (rock) q.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0.3).normalize(), h(i + 9) * 0.9)); const k = rock ? 0.75 + 0.5 * h(i + 5) : 1; sc.set(l.s, l.s * k, l.s); M.compose(l.p.clone().setY(l.p.y - l.s * (rock ? 0.18 : 0.04)), q, sc); im.setMatrixAt(i, M); im.setColorAt(i, l.c); }); im.castShadow = im.receiveShadow = true; im.frustumCulled = false; im.userData['probeWorthy'] = false; im.renderOrder = 0.6; group.add(im); } };
    const h = (i: number): number => { const v = Math.sin(i * 78.233 + 3.1) * 43758.5453; return v - Math.floor(v); };
    const tint = (i: number, big: boolean): Color => (big ? (h(i + 2) < 0.7 ? new Color(0.13, 0.155, 0.07) : new Color(0.2, 0.2, 0.13)) : h(i + 2) < 0.55 ? new Color(0.40, 0.385, 0.29) : h(i + 3) < 0.6 ? new Color(0.5, 0.39, 0.22) : new Color(0.24, 0.24, 0.14)).multiplyScalar(0.75 + 0.5 * h(i));
    const kinds: { p: Vector3; s: number; c: Color }[][] = [[], [], [], [], []]; plants.forEach((b, i) => { const big = b.r > 1.45; const s = Math.max(0.55, Math.min(4.6, b.r * (big ? 1.9 : 1.5))) * (0.85 + 0.3 * h(i + 7)); const it = { p: b.p, s, c: tint(i, big) }; if (big && b.d < 75) kinds[3 + (i % 3 ? 1 : 0)]!.push(it); else if (b.d < 34) kinds[i % 3 === 0 ? 1 : 0]!.push(it); else kinds[2]!.push(it); });
    inst(rb.scene, /_bush_c/, kinds[0]!, 'c'); inst(rb.scene, /_bush_d/, kinds[1]!, 'd'); inst(rb.scene, /_bush_e/, kinds[2]!, 'e'); inst(rb.scene, /_bush_b/, kinds[3]!, 'f'); inst(rb.scene, /_bush_c/, kinds[4]!, 'g');
    const stones: { p: Vector3; s: number; c: Color }[][] = [[], [], [], []]; let tries = 0, got = 0; while (got < 14000 && tries++ < 700000) { const x = -420 + R() * 1250, z = -760 + R() * 1560; const d = near2(x, z); if (d < 17 || d > 210) continue; const y = gy(x, z), s1 = Math.hypot(gy(x + 4, z) - gy(x - 4, z), gy(x, z + 4) - gy(x, z - 4)) / 8; const wallNear = Math.max(gy(x + 16, z), gy(x - 16, z), gy(x, z + 16), gy(x, z - 16)) - y; const w = s1 > 1.0 ? 0 : wallNear > 14 ? 0.8 : wallNear > 6 ? 0.5 : s1 > 0.2 ? 0.42 : 0.07; if (R() > w) continue; got++; stones[got & 3]!.push({ p: new Vector3(x, y, z), s: Math.min(7, 0.34 * Math.exp(R() * R() * R() * (wallNear > 14 ? 3.1 : 2.2))), c: new Color(1, 1, 1).multiplyScalar(0.8 + 0.4 * R()) }); }
    rocks.forEach((r, i) => inst(r.scene, /./, stones[i]!, 'r', true));
    console.info('[canyon]', plants.length, '덤불', kinds.map((k) => k.length).join('/'), '바위', got);
    loaded = true; relight(); await scenery.warm?.(group); scenery.onChange?.();
  })().catch((e) => { console.error('[canyon]', e); loaded = true; });
  return scenery;
}
export function farLightOf(): string { return 'day'; }
