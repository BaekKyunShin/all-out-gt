import type { Mesh, Scene, WebGLRenderer } from 'three';
import type { RenderPipeline } from '../../render/core/pipeline';
import { frontToBack } from '../../render/core/drawOrder';
import { PROBE_LAYER } from '../../render/env/reflectionProbe';
import { CarPack } from '../carPack';
import type { Game } from '../Game';
import { RoomSession } from '../room/roomSession';
import { compareAb, markerLift, spikeReport, summarize, type AbResult } from './frameStats';
import { meshPaths, parseOffList, parseSwitch, type LabSwitch } from './labSwitch';

/**
 * 성능 실험실 — 개발 서버나 측정 빌드(`vite build --mode perf`)에서 주소에 `lab`(또는 `off=`)이 있을 때만 붙는다.
 * 배포 빌드에는 들어가지 않는다(Game.start의 `import.meta.env` 분기가 통째로 빠진다).
 *
 * 패스·장면 묶음을 켜고 끄며 수직 동기를 끈(상한 없는) 프레임 간격을 비교한다. GPU 타이머는 쓰지 않는다
 * (ANGLE-Metal에서 겹쳐 도는 프레임 때문에 경과 시간이 비용보다 크다).
 *
 * window.__apexLab:
 * - set(spec, off) / clear(): 스위치(labSwitch.ts) — 'shadow'·'probe'·'ao'·'ssr'·'ae'·'bloom'·'precip'·'lamps'·'hide:<정규식>'
 * - ab(spec, { sliceMs, totalMs, skip }): 같은 구간을 sliceMs마다 번갈아 켜고 끄며 간격 비교(토글 뒤 skip프레임은 버린다)
 * - record(ms): 프레임마다 간격·JS 시간·그리기 수·원인 후보 표시를 모아 요약·튐 분석
 * - inventory(): 장면 메시 목록(경로·삼각형·인스턴스·그림자·프로브 층)
 * - where(): 내 차의 진행거리(m)와 마친 랩 — 한 바퀴 측정(scripts/perf/lap.mjs)이 긴 프레임의 자리를 적는다
 */

interface Guts {
  scene: Scene;
  pipeline: RenderPipeline;
  renderer: WebGLRenderer;
  probe: { frame: number; forceAll: boolean; cycle: { next: (all?: boolean) => number[] }; filter?: { render: (...a: unknown[]) => void } };
  precipitation: { update: (...a: unknown[]) => void; mesh: Mesh; splash: Mesh };
  lampLights: { update: (...a: unknown[]) => void };
  rivals: { list: readonly { view: { model: { root: { visible: boolean } } } }[] };
  vehicle: { q: { s: number } };
  session: { entrants: readonly { progress: { lapsDone: number } }[] };
  frame: (time: number) => void;
  updateProbe: (...a: unknown[]) => void;
}

/** 프레임 하나의 기록. */
interface FrameRow {
  time: number;
  cpu: number;
  /** 직렬 측정일 때 프레임 끝에서 GPU가 다 그릴 때까지 기다린 시간(ms). */
  sync: number;
  render: number;
  probe: number;
  /** 차들의 한 틱을 도는 시간(친구 방은 되감기와 순위까지). */
  physics: number;
  calls: number;
  triangles: number;
  /** 이 프레임에 반사 프로브가 광원 목록을 다시 훑었다(60프레임마다·처음·순간이동). */
  probeSync: boolean;
  /** 이 프레임에 눈 적응이 측광했다. */
  aeMeter: boolean;
  /** 직전 프레임 뒤 JS 힙이 줄었다(GC). */
  gc: boolean;
  /** A/B 중 끈 상태였나. */
  off: boolean;
}


export function attachPerfLab(game: Game): void {
  const g = game as unknown as Guts;
  const pipeline = g.pipeline;
  const renderer = g.renderer;
  const rows: FrameRow[] = [];
  let recording = false;
  let abState: { spec: LabSwitch; startedAt: number; sliceMs: number; off: boolean } | undefined;
  const offPasses = new Set<string>();
  const hidden = new Map<Mesh, boolean>();
  const hideRules: LabSwitch[] = [];
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  let lastHeap = mem?.usedJSHeapSize ?? 0;
  /** 직렬 측정: 프레임마다 끝에서 1픽셀을 읽어 GPU가 다 그릴 때까지 기다린다(프레임이 겹치지 않아 프레임마다 일의 양이 보인다). */
  let serial = false;
  const px = new Uint8Array(4);
  const gl = renderer.getContext();

  // ── 패스 스위치 ──
  const bloom = pipeline.bloom as unknown as { update: (...a: unknown[]) => void };
  const bloomUpdate = bloom.update.bind(bloom);
  bloom.update = (...a: unknown[]) => {
    if (!offPasses.has('bloom')) bloomUpdate(...a);
  };
  const precipUpdate = g.precipitation.update.bind(g.precipitation);
  g.precipitation.update = (...a: unknown[]) => {
    if (offPasses.has('precip')) {
      g.precipitation.mesh.visible = false;
      g.precipitation.splash.visible = false;
      return;
    }
    precipUpdate(...a);
  };
  const wrapProbe = (): void => {
    const probe = g.probe as Guts['probe'] & { __lab?: boolean };
    if (probe.__lab) return;
    probe.__lab = true;
    const next = probe.cycle.next.bind(probe.cycle);
    probe.cycle.next = (all?: boolean) => (offPasses.has('probefaces') ? [] : next(all));
    const filter = probe.filter;
    if (filter) {
      const render = filter.render.bind(filter);
      filter.render = (...a: unknown[]) => {
        if (!offPasses.has('probefilter')) render(...a);
      };
    }
  };
  const wrapLamps = (): void => {
    const lamps = g.lampLights;
    if ((lamps as { __lab?: boolean }).__lab) return;
    const orig = lamps.update.bind(lamps);
    lamps.update = (...a: unknown[]) => {
      if (!offPasses.has('lamps')) orig(...a);
    };
    (lamps as { __lab?: boolean }).__lab = true;
  };
  let renderMs = 0;
  const pipelineRender = pipeline.render.bind(pipeline);
  pipeline.render = (dt: number) => {
    const t = performance.now();
    pipelineRender(dt);
    renderMs += performance.now() - t;
  };
  let probeMs = 0;
  const updateProbe = g.updateProbe.bind(game);
  g.updateProbe = (...a: unknown[]) => {
    if (offPasses.has('probe')) return;
    const t = performance.now();
    updateProbe(...a);
    probeMs += performance.now() - t;
  };

  let physicsMs = 0;
  const timed = <A extends unknown[], R>(fn: (...a: A) => R) => function (this: unknown, ...a: A): R {
    const t = performance.now();
    const out = fn.apply(this, a);
    physicsMs += performance.now() - t;
    return out;
  };
  RoomSession.prototype.update = timed(RoomSession.prototype.update);
  CarPack.prototype.tick = timed(CarPack.prototype.tick);

  // 그림자맵: staticshadow를 끄면 트랙 장면의 그림자 드리우는 메시를 그 순간만 빼고 그린다.
  const shadowMap = renderer.shadowMap as unknown as { render: (...a: unknown[]) => void };
  const shadowRender = shadowMap.render.bind(shadowMap);
  let staticCasters: Mesh[] | undefined;
  shadowMap.render = (...a: unknown[]) => {
    if (!offPasses.has('staticshadow')) {
      shadowRender(...a);
      return;
    }
    staticCasters ??= [...meshPaths(g.scene)].filter(([m, p]) => m.castShadow && /^#\d+:Scene\/track:/.test(p)).map(([m]) => m);
    for (const m of staticCasters) m.castShadow = false;
    try {
      shadowRender(...a);
    } finally {
      for (const m of staticCasters) m.castShadow = true;
    }
  };

  const applyPass = (name: string, off: boolean): void => {
    if (off) offPasses.add(name);
    else offPasses.delete(name);
    switch (name) {
      case 'shadow':
        renderer.shadowMap.autoUpdate = !off;
        break;
      case 'ao':
        if (pipeline.ao) pipeline.ao.enabled = !off;
        break;
      case 'ssr':
        if (pipeline.reflections) pipeline.reflections.enabled = !off;
        break;
      case 'ae':
        if (pipeline.autoExposure) pipeline.autoExposure.enabled = !off && pipeline.finish.autoExposure;
        break;
      case 'depthsort':
        renderer.setOpaqueSort(off ? frontToBack : null);
        break;
      case 'rivals':
        for (const r of g.rivals.list) r.view.model.root.visible = !off;
        break;
      default:
        break;
    }
  };

  const applyHide = (): void => {
    for (const [m, v] of hidden) m.visible = v;
    hidden.clear();
    if (!hideRules.length) return;
    for (const [mesh, path] of meshPaths(g.scene)) {
      if (hideRules.some((r) => r.kind === 'hide' && r.pattern.test(path))) {
        hidden.set(mesh, mesh.visible);
        mesh.visible = false;
      }
    }
  };

  const set = (spec: string | LabSwitch, off: boolean): void => {
    const s = typeof spec === 'string' ? parseSwitch(spec) : spec;
    if (!s) throw new Error(`perfLab: 모르는 스위치 ${String(spec)}`);
    if (s.kind === 'pass') {
      applyPass(s.name, off);
      return;
    }
    const i = hideRules.findIndex((r) => r.kind === 'hide' && r.source === s.source);
    if (off && i < 0) hideRules.push(s);
    if (!off && i >= 0) hideRules.splice(i, 1);
    applyHide();
  };

  const clear = (): void => {
    for (const name of [...offPasses]) applyPass(name, false);
    hideRules.length = 0;
    applyHide();
  };

  // ── 프레임 기록 ──
  const frame = g.frame.bind(game);
  g.frame = (time: number) => {
    wrapLamps();
    wrapProbe();
    if (abState) {
      const off = Math.floor((time - abState.startedAt) / abState.sliceMs) % 2 === 1;
      if (off !== abState.off) {
        set(abState.spec, off);
        abState.off = off;
      }
    }
    const probeFrame = g.probe.frame;
    const probeForce = g.probe.forceAll;
    const ae = pipeline.autoExposure as unknown as { frame: number } | undefined;
    const aeFrame = ae?.frame ?? 0;
    renderMs = 0;
    probeMs = 0;
    physicsMs = 0;
    const t0 = performance.now();
    frame(time);
    const t1 = performance.now();
    const cpu = t1 - t0;
    let sync = 0;
    if (serial) {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      sync = performance.now() - t1;
    }
    if (!recording) return;
    const heap = mem?.usedJSHeapSize ?? 0;
    const info = renderer.info.render;
    rows.push({
      time,
      cpu,
      sync,
      render: renderMs,
      probe: probeMs,
      physics: physicsMs,
      calls: info.calls,
      triangles: info.triangles,
      probeSync: probeForce || (g.probe.frame !== probeFrame && probeFrame % 60 === 0),
      aeMeter: (ae?.frame ?? 0) !== aeFrame,
      gc: heap < lastHeap,
      off: abState?.off ?? false,
    });
    lastHeap = heap;
  };

  const collect = (ms: number): Promise<FrameRow[]> =>
    new Promise((done) => {
      rows.length = 0;
      recording = true;
      setTimeout(() => {
        recording = false;
        done(rows.slice());
      }, ms);
    });

  /** 간격[i] = 다음 프레임 시각 − 이 프레임 시각: 이 프레임(i)이 한 일의 몫. */
  const intervalsOf = (r: readonly FrameRow[]): number[] => {
    const out: number[] = [];
    for (let i = 0; i + 1 < r.length; i++) out.push(r[i + 1]!.time - r[i]!.time);
    return out;
  };

  const record = async (ms = 8000, spikeFactor = 1.6) => {
    const r = await collect(ms);
    const iv = intervalsOf(r);
    const spikes = spikeReport(iv, spikeFactor);
    const isSpike = iv.map((v) => v > spikes.threshold);
    const marks = (key: 'probeSync' | 'aeMeter' | 'gc'): boolean[] => iv.map((_, i) => r[i]![key]);
    // 튐 직전·직후 프레임의 원인 표시도 본다(GPU가 한두 프레임 늦게 값을 치른다).
    const near = (key: 'probeSync' | 'aeMeter' | 'gc', lag: number): boolean[] => iv.map((_, i) => (r[i - lag]?.[key] ?? false) as boolean);
    const mean = (k: 'cpu' | 'render' | 'probe' | 'calls' | 'triangles'): number => r.reduce((s, x) => s + x[k], 0) / Math.max(1, r.length);
    return {
      frames: r.length,
      interval: summarize(iv),
      cpu: summarize(r.map((x) => x.cpu)),
      sync: summarize(r.map((x) => x.sync)),
      /** 직렬 측정의 프레임 일 = JS + GPU 기다림. */
      work: summarize(r.map((x) => x.cpu + x.sync)),
      workSpikes: (() => {
        const w = r.map((x) => x.cpu + x.sync);
        const sp = spikeReport(w, spikeFactor);
        const hit = w.map((v) => v > sp.threshold);
        const m = (key: 'probeSync' | 'aeMeter' | 'gc'): boolean[] => r.map((x) => x[key]);
        return { ...sp, indices: sp.indices.slice(0, 200), lift: { probeSync: markerLift(hit, m('probeSync')), aeMeter: markerLift(hit, m('aeMeter')), gc: markerLift(hit, m('gc')) } };
      })(),
      renderJs: mean('render'),
      probeJs: mean('probe'),
      calls: mean('calls'),
      triangles: mean('triangles'),
      spikes: { ...spikes, indices: spikes.indices.slice(0, 200) },
      lift: {
        probeSync: markerLift(isSpike, marks('probeSync')),
        probeSyncLag1: markerLift(isSpike, near('probeSync', 1)),
        probeSyncLag2: markerLift(isSpike, near('probeSync', 2)),
        aeMeter: markerLift(isSpike, marks('aeMeter')),
        gc: markerLift(isSpike, marks('gc')),
        gcLag1: markerLift(isSpike, near('gc', 1)),
      },
      /** 튄 프레임의 JS 시간 평균 vs 전체(같으면 GPU·합성기 쪽). */
      spikeCpu: summarize(spikes.indices.map((i) => r[i]!.cpu)),
      raw: { interval: iv, cpu: r.map((x) => x.cpu), sync: r.map((x) => x.sync), probeJs: r.map((x) => x.probe), physics: r.map((x) => x.physics), probeSync: r.map((x) => x.probeSync), gc: r.map((x) => x.gc), calls: r.map((x) => x.calls) },
    };
  };

  const ab = async (spec: string, opts: { sliceMs?: number; totalMs?: number; skip?: number } = {}): Promise<AbResult & { spec: string; calls: { on: number; off: number }; triangles: { on: number; off: number }; cpu: { on: number; off: number }; work: AbResult }> => {
    const s = parseSwitch(spec);
    if (!s) throw new Error(`perfLab: 모르는 스위치 ${spec}`);
    const sliceMs = opts.sliceMs ?? 250;
    const skip = opts.skip ?? 3;
    abState = { spec: s, startedAt: performance.now(), sliceMs, off: false };
    set(s, false);
    const r = await collect(opts.totalMs ?? 4000);
    abState = undefined;
    set(s, false);
    const on: number[] = [];
    const off: number[] = [];
    const workOn: number[] = [];
    const workOff: number[] = [];
    const acc = { on: { calls: 0, tri: 0, cpu: 0, n: 0 }, off: { calls: 0, tri: 0, cpu: 0, n: 0 } };
    for (let i = skip; i + 1 < r.length; i++) {
      let steady = true;
      for (let j = 1; j <= skip; j++) if (r[i - j]!.off !== r[i]!.off) steady = false;
      if (!steady || r[i + 1]!.off !== r[i]!.off) continue;
      const x = r[i]!;
      (x.off ? off : on).push(r[i + 1]!.time - x.time);
      (x.off ? workOff : workOn).push(x.cpu + x.sync);
      const a = x.off ? acc.off : acc.on;
      a.calls += x.calls;
      a.tri += x.triangles;
      a.cpu += x.cpu;
      a.n++;
    }
    const avg = (v: number, n: number): number => (n ? v / n : 0);
    return {
      spec,
      ...compareAb(on, off),
      calls: { on: avg(acc.on.calls, acc.on.n), off: avg(acc.off.calls, acc.off.n) },
      triangles: { on: avg(acc.on.tri, acc.on.n), off: avg(acc.off.tri, acc.off.n) },
      cpu: { on: avg(acc.on.cpu, acc.on.n), off: avg(acc.off.cpu, acc.off.n) },
      work: compareAb(workOn, workOff),
    };
  };

  const inventory = () => {
    const out: { path: string; triangles: number; instances: number; cast: boolean; visible: boolean; probe: boolean; material: string }[] = [];
    for (const [mesh, path] of meshPaths(g.scene)) {
      const geo = mesh.geometry;
      const per = (geo.index ? geo.index.count : (geo.getAttribute('position')?.count ?? 0)) / 3;
      const inst = (mesh as unknown as { isInstancedMesh?: boolean; count: number }).isInstancedMesh ? (mesh as unknown as { count: number }).count : 1;
      const range = geo.drawRange.count;
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      out.push({
        path,
        triangles: Math.round((Number.isFinite(range) ? Math.min(per, range / 3) : per) * inst),
        instances: inst,
        cast: mesh.castShadow,
        visible: mesh.visible,
        probe: mesh.layers.isEnabled(PROBE_LAYER),
        material: mat?.type ?? '',
      });
    }
    return out.sort((a, b) => b.triangles - a.triangles);
  };

  const initial = parseOffList(location.search);
  for (const s of initial.switches) set(s, true);
  if (initial.unknown.length) console.warn('[perfLab] 모르는 스위치', initial.unknown);
  const setSerial = (on: boolean): void => {
    serial = on;
  };
  if (new URLSearchParams(location.search).get('lab') === 'serial') serial = true;
  const where = () => ({ s: g.vehicle.q.s, laps: g.session.entrants[0]?.progress.lapsDone ?? 0, phase: document.documentElement.dataset.phase });
  Object.assign(window, { __apexLab: { set, clear, ab, record, inventory, offPasses, setSerial, where } });
  console.info('[perfLab] 붙음');
}
