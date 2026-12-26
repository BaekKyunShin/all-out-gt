import { AmbientLight, DirectionalLight, FloatType, Mesh, PerspectiveCamera, Scene, WebGLRenderer, WebGLRenderTarget } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveConditions, type TimeOfDay, type Weather } from '../../../../data/conditions';
import { CANYON_CIRCUIT } from '../../../../data/tracks/canyon';
import { buildTrack } from '../../../../sim/track/track';
import { GLOBAL_UNIFORMS } from '../../../core/materialPatch';
import type { LandScenery } from '../land/scenery';
import { buildCanyonScenery } from '.';
import { CanyonFiles } from './files';
import { CANYON_META } from './meta';

const W = 96;
const H = 54;
const errors: string[] = [];
let r: WebGLRenderer;
let target: WebGLRenderTarget;
const track = buildTrack(CANYON_CIRCUIT.layout);
const at = (time: TimeOfDay, weather: Weather = 'clear') => resolveConditions(time, weather, CANYON_CIRCUIT.look);

beforeAll(() => {
  r = new WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false });
  r.debug.onShaderError = (gl, program, vs, fs) => errors.push(`${gl.getShaderInfoLog(vs) ?? ''}${gl.getShaderInfoLog(fs) ?? ''}${gl.getProgramInfoLog(program) ?? ''}`);
  target = new WebGLRenderTarget(W, H, { type: FloatType });
});
afterAll(() => {
  GLOBAL_UNIFORMS.uSnow.value = 0;
  target.dispose();
  r.dispose();
});

function shoot(scene: Scene, cam: PerspectiveCamera): Float32Array {
  r.setRenderTarget(target);
  r.render(scene, cam);
  r.setRenderTarget(null);
  const px = new Float32Array(W * H * 4);
  r.readRenderTargetPixels(target, 0, 0, W, H, px);
  return px;
}
const names = (a: LandScenery): string[] => a.group.children.filter((o) => o.visible).map((o) => o.name);
const mean = (px: Float32Array, c: number): number => {
  let v = 0;
  for (let k = c; k < px.length; k += 4) v += px[k]!;
  return v / (W * H);
};

describe('붉은 협곡의 땅과 절벽', () => {
  let canyon: LandScenery;
  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 3);
  const cam = new PerspectiveCamera(55, W / H, 0.2, 9000);

  beforeAll(async () => {
    canyon = buildCanyonScenery(track, CANYON_CIRCUIT, r, { level: 'high', sceneryDensity: 1 }, 7);
    canyon.applyConditions(at('day'));
    await canyon.ready;
    sun.position.set(-50, 70, 60);
    scene.add(canyon.group, new AmbientLight(0xffffff, 0.4), sun, sun.target);
    // 협곡 S자에서 앞을 본다: 오른쪽에 큰 절벽이 선다.
    const k = Math.round(960 / track.spacing);
    cam.position.set(track.px[k]!, track.py[k]! + 2, track.pz[k]!);
    cam.lookAt(track.px[k + 60]!, track.py[k + 60]! + 22, track.pz[k + 60]!);
    cam.updateMatrixWorld();
  }, 60_000);

  it('셰이더가 오류 없이 돌고, 화면이 붉은 바위로 찬다', () => {
    const px = shoot(scene, cam);
    expect(errors).toEqual([]);
    for (const v of px) expect(Number.isFinite(v)).toBe(true);
    let red = 0;
    for (let k = 0; k < W * H; k++) if (px[k * 4]! > 0.02 && px[k * 4]! > px[k * 4 + 2]! * 1.6) red++;
    expect(red / (W * H)).toBeGreaterThan(0.45);
  });

  it('차에 비치는 풍경과 차에 드리우는 그늘은 코스 네 귀퉁이까지 한 벌이다', () => {
    const low = canyon.group.children.filter((o) => o.name === 'low') as Mesh[];
    expect(low).toHaveLength(1);
    const { center, radius } = low[0]!.geometry.boundingSphere!.clone().applyMatrix4(low[0]!.matrixWorld);
    for (let k = 0; k < track.px.length; k += 200) expect(Math.hypot(track.px[k]! - center.x, track.pz[k]! - center.z)).toBeLessThan(radius);
  });

  it('덤불이 서고, 그림을 읽는 재질 둘과 그림자 재질 하나로 끝난다', () => {
    const brush = canyon.group.getObjectByName('brush')!;
    const bushes = brush.children as Mesh[];
    expect(bushes.length).toBeGreaterThan(10);
    expect(bushes.length).toBeLessThanOrEqual(56);
    expect(new Set(bushes.map((m) => m.material)).size).toBe(2);
    // 그림자는 길 가까운 것만.
    for (const m of bushes) expect(m.castShadow).toBe(m.receiveShadow);
    expect(bushes.some((m) => m.castShadow)).toBe(true);
    expect(bushes.some((m) => !m.castShadow)).toBe(true);
    brush.visible = false;
    const without = shoot(scene, cam);
    brush.visible = true;
    const withBrush = shoot(scene, cam);
    let changed = 0;
    for (let k = 0; k < W * H; k++) if (Math.abs(withBrush[k * 4]! - without[k * 4]!) > 0.01) changed++;
    expect(changed).toBeGreaterThan(20);
    expect(errors).toEqual([]);
  });

  it('바위와 먼 산도 서고, 하늘이 비칠 틈을 받치는 겹이 가까이와 멀리 모두 있다', () => {
    expect(names(canyon)).toEqual(expect.arrayContaining(['rocks', 'skyline', 'backing', 'farFloor']));
    // 가장 높은 봉우리 쪽(방위 73°)을 보면 하늘 끝에 산이 걸린다.
    const look = cam.clone();
    look.position.set(200, 400, -50);
    look.lookAt(200 + Math.sin(1.28) * 100, 404, -50 + Math.cos(1.28) * 100);
    look.fov = 14;
    look.updateProjectionMatrix();
    look.updateMatrixWorld();
    const peaks = canyon.group.getObjectByName('skyline')!;
    const seen = shoot(scene, look);
    peaks.visible = false;
    const without = shoot(scene, look);
    peaks.visible = true;
    let changed = 0;
    for (let k = 0; k < W * H; k++) if (Math.abs(seen[k * 4 + 2]! - without[k * 4 + 2]!) > 0.02) changed++;
    expect(changed).toBeGreaterThan(W * 3);
    expect(errors).toEqual([]);
  });

  it('절벽 하나가 색·요철·그늘·결 네 장만 읽는다(결은 가까울 때 한 번, 디딤에서 한 번)', () => {
    const wall = canyon.group.getObjectByName('cliff') as Mesh;
    const programs = r.info.programs!.filter((p) => p.cacheKey.includes('canyon-wall'));
    expect(programs.length).toBeGreaterThan(0);
    const source = r.getContext().getShaderSource(programs[0]!.fragmentShader as unknown as WebGLShader)!;
    const own = source.slice(source.indexOf('vec3 wAt ='), source.indexOf('wFace = normalize'));
    expect(own.match(/texture(Grad|2D)?\(/g)!.length + own.match(/grain\(/g)!.length + own.match(/canyonSun\(/g)!.length).toBeLessThanOrEqual(6);
    expect(wall.castShadow).toBe(false);
  });

  it('시간대·날씨가 바뀌어도 프로그램과 텍스처 수가 그대로다(재컴파일·누수 없음)', () => {
    // 빈 그늘 그림(해가 없는 날)까지 한 번 올려 둔 뒤에 센다.
    for (const c of [at('day', 'rain'), at('day')]) {
      canyon.applyConditions(c);
      shoot(scene, cam);
    }
    const programs = r.info.programs!.length;
    const { textures } = r.info.memory;
    for (const c of [at('sunset'), at('night'), at('day', 'rain'), at('day', 'snow'), at('sunset', 'fog'), at('day'), at('sunset'), at('day')]) {
      GLOBAL_UNIFORMS.uSnow.value = c.weather === 'snow' ? 1 : 0;
      canyon.applyConditions(c);
      expect(canyon.loaded).toBe(true);
      shoot(scene, cam);
      expect(r.info.programs!.length).toBe(programs);
      expect(r.info.memory.textures).toBe(textures);
    }
    expect(errors).toEqual([]);
  });

  it('낮은 해에는 협곡 바닥이 절벽의 그늘에 잠긴다', () => {
    canyon.applyConditions(at('day'));
    const day = shoot(scene, cam);
    canyon.applyConditions(at('sunset'));
    const dusk = shoot(scene, cam);
    canyon.applyConditions(at('day'));
    // 같은 해(시험 장면의 빛)로 견주므로 어두워진 만큼이 그늘이다.
    expect(mean(dusk, 0)).toBeLessThan(mean(day, 0) * 0.85);
  });

  it('다른 시간대의 그늘은 워커에서 미리 셈해 두고, 끼우면 그 자리에서 셈한 것과 같다', async () => {
    const lit = (): number[] => Array.from({ length: 400 }, (_, k) => canyon.sunAt!((k % 20) * 40 - 380, Math.floor(k / 20) * 40 - 380));
    const day = lit();
    canyon.applyConditions(at('sunset'));
    const dusk = lit();
    expect(dusk).not.toEqual(day);
    canyon.applyConditions(at('day'));
    await canyon.prepare!(at('sunset'));
    expect(lit(), '끼우지는 않는다').toEqual(day);
    canyon.applyConditions(at('sunset'));
    expect(lit()).toEqual(dusk);
    canyon.applyConditions(at('day'));
    canyon.release!();
  });

  it('눈은 평평한 곳과 턱에만 얹히고 절벽은 붉은 채로 남는다', () => {
    const bare = shoot(scene, cam);
    GLOBAL_UNIFORMS.uSnow.value = 1;
    const snow = shoot(scene, cam);
    GLOBAL_UNIFORMS.uSnow.value = 0;
    expect(mean(snow, 2)).toBeGreaterThan(mean(bare, 2) * 1.2);
    let red = 0;
    for (let k = 0; k < W * H; k++) if (snow[k * 4]! > 0.02 && snow[k * 4]! > snow[k * 4 + 2]! * 1.6) red++;
    expect(red / (W * H)).toBeGreaterThan(0.2);
  });

  it('버리면 텍스처와 지오메트리가 모두 풀리고, 받는 도중에 버려도 늦게 붙지 않는다', async () => {
    scene.remove(canyon.group);
    canyon.dispose();
    const { textures, geometries } = r.info.memory;
    const late = buildCanyonScenery(track, CANYON_CIRCUIT, r, { level: 'high', sceneryDensity: 1 }, 7);
    const start = late.group.children.length;
    late.applyConditions(at('day'));
    late.dispose();
    await late.ready;
    expect(late.group.children).toHaveLength(start);
    expect(r.info.memory.textures).toBe(textures);
    expect(r.info.memory.geometries).toBe(geometries);
    // 관중 그림 두 장은 모든 코스가 같이 쓴다(버리지 않는다).
    expect(textures).toBeLessThanOrEqual(4);
  }, 60_000);

  /** 어떤 파일을 받지 못한 채 세운다. */
  async function without(what: RegExp, run: (bare: LandScenery) => Promise<void>, answer: (nth: number, real: () => Promise<Response>, url: string) => Promise<Response> | undefined = () => Promise.resolve(new Response(null, { status: 404 })), patience?: number): Promise<void> {
    const real = globalThis.fetch;
    const asked = new Map<string, number>();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!what.test(url)) return real(input, init);
      asked.set(url, (asked.get(url) ?? 0) + 1);
      return answer(asked.get(url)!, () => real(input, init), url) ?? real(input, init);
    });
    const bare = buildCanyonScenery(track, CANYON_CIRCUIT, r, { level: 'low', sceneryDensity: 0.3 }, 7, undefined, patience);
    try {
      bare.applyConditions(at('day'));
      await run(bare);
    } finally {
      bare.dispose();
      vi.unstubAllGlobals();
      warn.mockRestore();
    }
  }

  it('먼 땅을 받지 못하면 둘레만, 둘레를 받지 못하면 대신 까는 땅과 먼 땅이 선다', async () => {
    await without(/\/far\.bin/, async (bare) => {
      await bare.ready;
      expect(names(bare)).toEqual(expect.arrayContaining(['near', 'verge', 'cliff']));
      for (const n of ['far', 'farCliff', 'spare']) expect(names(bare)).not.toContain(n);
    });
    await without(/near_lite\.bin/, async (bare) => {
      await bare.ready;
      expect(names(bare)).toEqual(expect.arrayContaining(['spare', 'far', 'farCliff']));
      // 벽 뒤를 받치는 겹은 벽이 서야 그 속에 숨는다.
      for (const n of ['near', 'verge', 'cliff', 'backing']) expect(names(bare)).not.toContain(n);
    });
  }, 90_000);

  it('아무것도 받지 못해도 대신 까는 땅이 그려지고, 조건을 바꿔도 던지지 않는다', () => without(/assets\/canyon\//, async (bare) => {
    await bare.ready;
    expect(bare.loaded).toBe(true);
    const plain = new Scene();
    plain.add(bare.group, new AmbientLight(0xffffff, 2));
    expect(mean(shoot(plain, cam), 0)).toBeGreaterThan(0.01);
    bare.applyConditions(at('night', 'snow'));
    bare.applyConditions(at('sunset'));
    expect(errors).toEqual([]);
  }), 60_000);

  it('둘레의 땅이 늦으면 먼 땅이 먼저 서고, 뒤늦게 온 것은 그때 붙는다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    await without(/near_lite\.bin/, async (bare) => {
      await bare.ready;
      expect(names(bare)).toEqual(expect.arrayContaining(['spare', 'farCliff']));
      const changed = vi.fn();
      bare.onChange = changed;
      release();
      await vi.waitFor(() => expect(names(bare)).toEqual(expect.arrayContaining(['near', 'verge', 'cliff'])), { timeout: 20_000, interval: 50 });
      expect(changed).toHaveBeenCalledOnce();
      expect(names(bare)).not.toContain('spare');
      expect(names(bare).filter((n) => n === 'farCliff').length).toBeGreaterThan(0);
    }, (_nth, real) => gate.then(real), 6000);
  }, 60_000);

  it('늦은 것이 여럿이면 저마다 오는 대로 붙는다: 하나가 끝내 답이 없어도 다른 것은 기다리지 않는다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    await without(/(probe|under|skyline)\.(bin|webp)/, async (bare) => {
      await bare.ready;
      // 차에 산그늘을 드리우는 막은 비치는 풍경(probe)과 상관없이 선다.
      expect(names(bare)).toEqual(expect.arrayContaining(['near', 'cliff', 'hillShade']));
      for (const n of ['low', 'backing', 'skyline']) expect(names(bare)).not.toContain(n);
      release();
      await vi.waitFor(() => expect(names(bare)).toEqual(expect.arrayContaining(['low', 'backing'])), { timeout: 20_000, interval: 50 });
      expect(names(bare)).not.toContain('skyline');
      expect(bare.bakeProps!.children.length).toBeGreaterThan(0);
      // 먼 산은 끝내 답이 없다.
    }, (_nth, real, url) => (url.includes('skyline') ? new Promise(() => {}) : gate.then(real)), 6000);
  }, 60_000);

  it('덤불과 바위의 자리를 받지 못하면 그것만 빠진다', () => without(/(plants|plants_far|rocks)\.bin/, async (bare) => {
    await bare.ready;
    expect(names(bare)).toEqual(expect.arrayContaining(['near', 'verge', 'cliff', 'far', 'skyline']));
    for (const n of ['brush', 'rocks']) expect(names(bare)).not.toContain(n);
  }), 60_000);

  it('작은 자리 파일이 끝내 답이 없어도 받은 땅과 절벽은 선다: 덤불과 바위만 빠진다', () => without(/(plants|plants_far|rocks)\.bin/, async (bare) => {
    await bare.ready;
    expect(names(bare)).toEqual(expect.arrayContaining(['near', 'verge', 'cliff', 'far', 'farCliff', 'low']));
    for (const n of ['brush', 'rocks', 'spare']) expect(names(bare)).not.toContain(n);
  }, () => new Promise(() => {}), 6000), 60_000);

  it('붙일 메시가 없는 것이 늦게 와도 콘솔에 오류를 남기지 않는다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    const error = vi.spyOn(console, 'error');
    await without(/ground_color\.webp/, async (bare) => {
      await bare.ready;
      const changed = vi.fn();
      bare.onChange = changed;
      release();
      await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 20_000, interval: 50 });
      expect(error).not.toHaveBeenCalled();
    }, (_nth, real) => gate.then(real), 6000);
    error.mockRestore();
  }, 60_000);

  const picture = (bare: LandScenery): Float32Array => {
    const alone = new Scene();
    const light = new DirectionalLight(0xffffff, 3);
    light.position.copy(sun.position);
    alone.add(bare.group, new AmbientLight(0xffffff, 0.4), light, light.target);
    return shoot(alone, cam);
  };
  /** 화면에서 붉은 바위와 흙의 몫. */
  const redShare = (px: Float32Array): number => {
    let red = 0;
    for (let k = 0; k < W * H; k++) if (px[k * 4]! > 0.02 && px[k * 4]! > px[k * 4 + 2]! * 1.6) red++;
    return red / (W * H);
  };
  /** 절벽 그림의 어떤 층을 끝내 못 받는 받기. */
  const withoutWalls = (lost: (layer: number) => boolean): { files: CanyonFiles; asked: number[] } => {
    const files = new CanyonFiles(r, { level: 'low' });
    const real = files.wall.bind(files);
    const asked: number[] = [];
    files.wall = (l) => {
      asked.push(l);
      return lost(l) ? Promise.reject(new Error('404')) : real(l);
    };
    return { files, asked };
  };

  it('절벽 그림을 한 장이라도 못 받아도 절벽은 선다: 없는 층만 밋밋한 바위색이다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const lost of [(l: number) => l === 3, () => true]) {
      const { files, asked } = withoutWalls(lost);
      const bare = buildCanyonScenery(track, CANYON_CIRCUIT, r, { level: 'low', sceneryDensity: 0.3 }, 7, files);
      bare.applyConditions(at('day'));
      await bare.ready;
      // 받은 층은 다시 묻지 않는다.
      expect(asked.length).toBe(CANYON_META.wall.layers + asked.slice(CANYON_META.wall.layers).filter(lost).length);
      expect(names(bare)).toEqual(expect.arrayContaining(['cliff', 'farCliff', 'near', 'verge']));
      expect(redShare(picture(bare))).toBeGreaterThan(0.45);
      expect(errors).toEqual([]);
      bare.dispose();
    }
    warn.mockRestore();
  }, 90_000);

  it('절벽 그림 한 층이 답이 없으면 온 층만으로 먼저 열고, 그 층은 오는 대로 제자리에 들어간다', async () => {
    const low = { level: 'low', sceneryDensity: 0.3 } as const;
    /** 두 그림에서 색이 다른 칸의 몫. */
    const apart = (a: Float32Array, b: Float32Array): number => {
      let n = 0;
      for (let k = 0; k < W * H; k++) if (Math.abs(a[k * 4]! - b[k * 4]!) > 0.01) n++;
      return n / (W * H);
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const none = buildCanyonScenery(track, CANYON_CIRCUIT, r, low, 7, withoutWalls(() => true).files);
    none.applyConditions(at('day'));
    await none.ready;
    const flat = picture(none);
    none.dispose();
    warn.mockRestore();
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    const files = new CanyonFiles(r, low);
    const real = files.wall.bind(files);
    files.wall = (l) => (l < 6 ? gate.then(() => real(l)) : real(l));
    const bare = buildCanyonScenery(track, CANYON_CIRCUIT, r, low, 7, files, 6000);
    bare.applyConditions(at('day'));
    await bare.ready;
    const early = picture(bare);
    expect(apart(early, flat)).toBeGreaterThan(0.03);
    const changed = vi.fn();
    bare.onChange = changed;
    release();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 20_000, interval: 50 });
    const late = picture(bare);
    expect(apart(late, early)).toBeGreaterThan(0.03);
    expect(redShare(late)).toBeGreaterThan(0.45);
    expect(errors).toEqual([]);
    bare.dispose();
  }, 90_000);

  it.each([['가까운 결', /detail_\w+\.webp/], ['땅 그림', /ground_color\.webp/], ['먼 땅 그림', /far_color\.webp/]])('%s을 못 받아도 땅과 절벽은 선다(흙 조각과 덤불만 허공에 뜨지 않는다)', (_, what) => without(what, async (bare) => {
    await bare.ready;
    expect(names(bare)).toEqual(expect.arrayContaining(['cliff', 'farCliff', 'near', 'far', 'verge', 'rocks']));
    expect(names(bare)).not.toContain('spare');
    expect(redShare(picture(bare))).toBeGreaterThan(0.45);
    expect(errors).toEqual([]);
  }), 60_000);

  it('그림이 늦으면 밋밋한 채로 먼저 서고, 오면 그 그림으로 바뀐다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    await without(/ground_color\.webp/, async (bare) => {
      await bare.ready;
      expect(names(bare)).toEqual(expect.arrayContaining(['near', 'verge', 'cliff']));
      const early = picture(bare);
      const changed = vi.fn();
      bare.onChange = changed;
      release();
      await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce(), { timeout: 20_000, interval: 50 });
      const late = picture(bare);
      for (const px of [early, late]) expect(redShare(px)).toBeGreaterThan(0.45);
      let moved = 0;
      for (let k = 0; k < W * H; k++) if (Math.abs(early[k * 4 + 1]! - late[k * 4 + 1]!) > 0.01) moved++;
      expect(moved / (W * H)).toBeGreaterThan(0.05);
    }, (_nth, real) => gate.then(real), 6000);
  }, 60_000);

  it('한 번 끊긴 것은 다시 물어 받는다', () => without(/height\.bin|probe\.bin/, async (bare) => {
    await bare.ready;
    expect(names(bare)).toEqual(expect.arrayContaining(['near', 'cliff', 'backing']));
  }, (nth) => (nth === 1 ? Promise.reject(new TypeError('끊김')) : undefined)), 60_000);
});
