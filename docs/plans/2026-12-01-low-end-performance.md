# 저사양 PC 대응 구현 계획

> **현재 상태(2026-12-01):** A의 Task 1~12 구현·커밋. **느린 PC 판정 규칙을 세 번 바꿨다** — 아래 Task 2·3·10·11의 코드 블록은 원 계획(GPU 타이머 기준) 그대로 두었다. 지금 규칙:
> - **화면 주기**(`src/app/framePeriod.ts` `framePeriod`·`PeriodSampler`): 잴 실행이면 App이 `game.measurePerformance()`로 켜고, 게임 루프는 원래대로 바로 돈다. Game이 첫 화면 가림막이 다 덮여 준비를 기다리는 동안(`FirstReveal.pending`) 첫 프레임은 그대로 그린 뒤(처음 그릴 때의 셰이더 컴파일을 늦추지 않게) 장면을 그리지 않고 rAF 간격을 모은다. 주기 = 자기 ±12% 안에 간격이 셋 이상 있는 가장 짧은 값(`PERIOD`). 지금까지 가장 짧은 간격이 셋 모이면 바로 끝내고(크롬은 간격이 주기의 배수라 더 짧은 주기는 안 나온다), 아니면 시각 30개(`PERIOD_FRAMES`)나 가림막이 걷히기 시작할 때 모은 것 전체로 낸다(셋 미만 = 모름 = 느리다고 하지 않음). 가장 짧은 간격 하나(옛 `minInterval`)는 WebKit에서 늦은 프레임 뒤 간격이 주기보다 짧아(30fps 상한에서 21.6) 버렸고, 처음 12프레임만 보던 방식은 가림막 아래 메인 스레드가 바빠 33.3·50을 주기로 보는 일이 잦아(이 맥 크로미움 1920×1080에서 5번 중 2번) 바꿨다.
> - **표본**(`src/app/perfProbe.ts`, 순수): 조용한 메뉴 프레임의 rAF 간격 4초. 결과 `{ meanMs, medianMs, periodMs, seconds }`(평균은 멈춤을 뺀 표본 간격의 평균, 다 모으면 한 번만 계산). 해상도 단계가 바뀌면(`levelChanged`) 덜 모은 표본을 버리고 warmup(1초)부터 다시(따로 기다리던 `settleMs`는 겹쳐 없앴다). 메뉴로 돌아오면 `interrupt()`로 warmup부터. 재는 중에 창 크기가 바뀌면(`Game.resize`) 이번 실행은 재기를 그만둔다(주기가 바뀌었을 수 있는데 다시 잴 수 없다 — 묻지 않는 쪽).
> - **조용한 프레임**(`Game.perfQuiet`): 첫 화면 열기·차 바꾸기·화면 전환·조건/트랙/그리드 미리보기·하늘 사진 미리 받기(`Environment.warmingSkies`)·하늘 미정(`skySettled`)·상대 차 원본 받기(`Rivals.loadingTemplates`)·해상도 조절이 올려 보는 중(`drs.testing`)·탭 숨김이 아닐 때.
> - **판정**(`src/app/qualityAdvice.ts`): `ADVICE = { slowFactor: 1.25 }`. 평균 ≥ 1.25 × T(`targetMs` = max(화면 주기, 16.7), 주기를 모르면 무한대)면 **낮음**을 권한다(지금 낮음이면 묻지 않는다). 60Hz 이상 화면에서 주사율과 상관없이 메뉴 약 48fps 미만, 60Hz에서는 이전 '놓친 프레임 25%' 규칙과 같다(그 규칙은 75·85Hz에서 60fps PC에 물었다). 중간 단계 권하기·레이스 배수·예산·단계 비(`LEVEL_COST`)는 없앴다.
> - 까닭 ①(GPU 타이머 안 씀): 이 맥(M4 Pro, 헤드리스 크로미움 ANGLE-Metal)에서 메뉴 GPU 타이머 중앙값 12.1ms인데 수직 동기를 끈 실제 간격은 4.5ms — 겹쳐 도는 프레임 때문에 경과 시간이 비용이 아니다. 윈도우는 확인할 수 없다.
> - 까닭 ②(화면 주기 기준): '간격 중앙값 > 18ms'로는 상한에 묶인 빠른 PC(크롬 에너지 절약 30Hz·사파리 저전력 30fps·50/48Hz 화면·4K 30Hz 모니터, 간격 20~33ms)에 낮음을 권하게 된다.
> - 경계 PC(메뉴 약 48~60fps)는 일부러 묻지 않는다: 빠른 PC에 잘못 묻지 않는 것이 우선. 해상도 자동 조절이 먼저 나서므로(느리면 MSAA·해상도를 내린다) 자리 잡은 뒤에도 느리면 이미 맨 아래 단계다.
> - 저장소: 저장소가 아예 없으면(`browserStorage()`가 null — 사이트 데이터 차단 등) App이 `save.persistent`를 거짓으로 두고, 그러면 재지도 묻지도 않는다(`AdviceGate.canApply`). 쓰다가 실패하면(`update` 안에서 `persistent`가 거짓으로 바뀐다) 다시 열지 않고 답한 것으로만 쳐 지금 품질로 출발한다(`planQualityApply`). 다시 여는 동안·다시 열린 뒤 장면이 밝아질 때까지 가림막 위에 안내 한 줄(`src/ui/loadingNote.ts`, '그래픽 품질을 바꿔 다시 불러오는 중'). → 2026-12-20 이 한 줄을 없애고 첫 화면 로딩 화면(`#boot`, `src/ui/bootScreen.ts`)을 다시 세운다(설계 `2026-12-20-boot-loading-screen.md`).
> - 실측(배포 빌드, 헤드리스 Metal, 수직 동기 켬): 기본 주소 1920×1080 → `__apex.perf = { meanMs: 16.67, medianMs: 16.7, periodMs: 16.6~16.7, seconds: 4.02 }`(주기는 19번 중 18번 16.6~16.7, 1번 50), 출발해도 안내 없음(타이틀이 뜬 뒤 약 11초에 표본이 찬다). 3840×2160·배율 2·`?drs=0`(5760×3240 렌더) → `{ meanMs: 52.4, medianMs: 50, periodMs: 16.7 }`, 출발 시 '낮음으로 낮추고 출발' 안내. 헤드리스 WebKit 1280×720 → `{ meanMs: 16.8, medianMs: 17, periodMs: 52~54 }`(가림막 아래에 한 주기짜리 간격이 없다 — 시각도 1ms 단위), 안내 없음. 재는 중 창 크기를 바꾸면 `seconds`가 멈추고 안내 없음.
> - 첫 화면 시각(배포 빌드·헤드리스 Metal·1920×1080·새 컨텍스트, 주소 열기 → 가림막이 걷히기 시작): 고치기 전(`5236dca`, 가장 짧은 간격·12프레임) 중앙값 2766ms · 지금 2775ms(번갈아 17번씩) — 잡음 안에서 같다. 그 전 비교: main(`61d3bea`) 2726ms · 12프레임 방식 2742ms.
> - Task 13의 기대치(`source: 'gpu'`, 7~9ms)는 이 규칙에 맞게 읽는다(`__apex.perf`는 `{ meanMs, medianMs, periodMs, seconds }`).
> - **B(Task 15~17)**: 패스별 GPU 타이머도 이 맥에서 믿을 수 없다 → B는 패스를 켜고 끄며 수직 동기를 끈(상한 없는) 프레임 간격을 비교해 잰다. Task 15의 `attachProfiler`·Task 16 `profile.mjs`의 `__apex.gpu` 평균은 그 방식으로 바꿔 계획한다.

> - **B 진행(2026-12-01)**: Task 15는 GPU 타이머 대신 성능 실험실(`src/app/perfLab`, 측정 빌드 `vite build --mode perf --outDir dist-perf`에서 주소에 `lab`·`off=`가 있을 때만 붙음)로 바꿨다 — 스위치를 켜고 끄며 직렬 일(프레임마다 GPU 기다림)·상한 없는 간격을 비교한다. Task 16 `scripts/perf/profile.mjs`(돌림 측정)·`shots.mjs`(rAF를 쥐고 에셋을 다 받은 뒤 1/60초씩 N프레임 → 캔버스 읽기, 잡음 바닥 0). 결과는 설계 3-4절. Task 17(사용자 결정): ⑤ 앞→뒤 그리기 순서·④ 구역 나누기를 골랐다 → ⑤는 버리고(이 맥에서 간격 감소 없음) ④만 넣었다(설계 3-5절). 빌드끼리 비교 `scripts/perf/compareBuilds.mjs`, 첫 화면 시각 `scripts/perf/reveal.mjs`.

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (또는 subagent-driven-development) to implement this plan task-by-task.

**Goal:** 메뉴에서 성능을 재 느린 PC면 첫 출발 전에 낮은 품질을 팝업으로 권하고(A), 모든 PC에서 화면이 같은 최적화를 찾아 넣는다(B).

**Architecture:** GPU 시간 측정(`GpuTimer`, `EXT_disjoint_timer_query_webgl2`) → 메뉴 프레임 표본(`PerfProbe`, 순수) → 판정(`qualityAdvice`, 순수) → 메뉴 새 화면 `quality`(팝업) → 낮추면 저장 + 세션 표시 + 새로 고침 → 메뉴 없이 바로 출발(`quickStart`). B는 같은 `GpuTimer`로 패스별 시간을 재서 후보를 고른다.

**Tech Stack:** TypeScript(`erasableSyntaxOnly`), three 0.186.1, postprocessing 6.39.5, vitest(unit·browser), Playwright.

**설계:** [`2026-12-01-low-end-performance-design.md`](2026-12-01-low-end-performance-design.md)

**작업 위치:** 워크트리 `.claude/worktrees/perf`(브랜치 `feat/low-end-perf`). 모든 명령은 그 안에서. `git add`는 파일 하나씩. 커밋 끝에 세션 트레일러(`Claude-Session: …`).

---

## A. 측정 → 품질 안내

### Task 1: GPU 시간 측정 모듈

**Files:**
- Create: `src/render/core/gpuTimer.ts`
- Test: `src/render/core/gpuTimer.test.ts`

**Step 1: 실패하는 시험**

```ts
import { describe, expect, it } from 'vitest';
import { GpuTimer, MAX_IN_FLIGHT, type TimerGl } from './gpuTimer';

const TIME_ELAPSED = 0x88bf;
const DISJOINT = 0x8fbb;

/** 가짜 GL: 쿼리는 겹치면 던지고, resolve로 먼저 시작한 쿼리부터 결과(ms)를 채운다(resolveOnly는 i번째 쿼리만). */
function fakeGl(ext = true) {
  const begun: object[] = [];
  const result = new Map<object, number>();
  let active: object | null = null;
  let disjoint = false;
  let created = 0;
  let deleted = 0;
  const gl: TimerGl = {
    QUERY_RESULT: 0x8866,
    QUERY_RESULT_AVAILABLE: 0x8867,
    getExtension: (n) => (ext && n === 'EXT_disjoint_timer_query_webgl2' ? { TIME_ELAPSED_EXT: TIME_ELAPSED, GPU_DISJOINT_EXT: DISJOINT } : null),
    createQuery: () => {
      created++;
      return {} as WebGLQuery;
    },
    deleteQuery: () => {
      deleted++;
    },
    beginQuery: (_t, q) => {
      if (active) throw new Error('겹친 쿼리');
      active = q;
      begun.push(q);
    },
    endQuery: () => {
      if (!active) throw new Error('열린 쿼리 없음');
      active = null;
    },
    getQueryParameter: (q, p) => (p === 0x8867 ? result.has(q) : (result.get(q) ?? 0) * 1e6),
    getParameter: (p) => {
      if (p !== DISJOINT) return null;
      const d = disjoint;
      disjoint = false;
      return d;
    },
  };
  return {
    gl,
    created: () => created,
    deleted: () => deleted,
    resolve(ms: number[]) {
      for (const q of begun) if (!result.has(q) && ms.length > 0) result.set(q, ms.shift()!);
    },
    resolveOnly(i: number, ms: number) {
      result.set(begun[i]!, ms);
    },
    disjoint: () => (disjoint = true),
  };
}

describe('GpuTimer', () => {
  it('확장이 없으면(사파리) 만들지 않는다', () => {
    expect(GpuTimer.create(fakeGl(false).gl)).toBeNull();
  });

  it('한 프레임을 이름 붙인 구간으로 나눠 재고, 결과가 나온 뒤에 돌려준다', () => {
    const f = fakeGl();
    const t = GpuTimer.create(f.gl)!;
    expect(t.beginFrame()).toBe(true);
    t.segment('shadow');
    t.segment('scene'); // 앞 구간을 닫고 연다(겹치면 가짜 GL이 던진다)
    t.endFrame();
    expect(t.poll()).toEqual([]);
    f.resolve([2, 5]);
    const [frame] = t.poll();
    expect(frame!.total).toBeCloseTo(7);
    expect(frame!.parts.get('shadow')).toBeCloseTo(2);
    expect(frame!.parts.get('scene')).toBeCloseTo(5);
  });

  it('같은 이름 구간은 더한다(장면 → 그림자 → 장면)', () => {
    const f = fakeGl();
    const t = GpuTimer.create(f.gl)!;
    t.beginFrame();
    t.segment('scene');
    t.segment('shadow');
    t.segment('scene');
    t.endFrame();
    f.resolve([1, 2, 3]);
    expect(t.poll()[0]!.parts.get('scene')).toBeCloseTo(4);
  });

  it('프레임은 순서대로 나오고, 결과가 안 나온 프레임에서 멈춘다', () => {
    const f = fakeGl();
    const t = GpuTimer.create(f.gl)!;
    for (let i = 0; i < 2; i++) {
      t.beginFrame();
      t.segment('frame');
      t.endFrame();
    }
    f.resolve([3]);
    expect(t.poll().map((x) => x.total)).toEqual([3]);
    f.resolve([4]);
    expect(t.poll().map((x) => x.total)).toEqual([4]);
  });

  it('구간 하나라도 결과가 안 나왔으면 그 프레임은 기다린다(마지막 구간만 보지 않는다)', () => {
    const f = fakeGl();
    const t = GpuTimer.create(f.gl)!;
    t.beginFrame();
    t.segment('shadow');
    t.segment('scene');
    t.endFrame();
    f.resolveOnly(1, 5);
    expect(t.poll()).toEqual([]);
    f.resolve([2]);
    expect(t.poll()[0]!.total).toBeCloseTo(7);
  });

  it('GPU가 끊기면(disjoint) 기다리던 프레임을 모두 버리고 쿼리는 다시 쓴다', () => {
    const f = fakeGl();
    const t = GpuTimer.create(f.gl)!;
    t.beginFrame();
    t.segment('frame');
    t.endFrame();
    f.disjoint();
    expect(t.poll()).toEqual([]);
    t.beginFrame();
    t.segment('frame');
    t.endFrame();
    expect(f.created()).toBe(1);
  });

  it('결과를 기다리는 프레임이 너무 많으면(GPU가 밀림) 이번 프레임은 재지 않는다', () => {
    const t = GpuTimer.create(fakeGl().gl)!;
    for (let i = 0; i < MAX_IN_FLIGHT; i++) {
      expect(t.beginFrame()).toBe(true);
      t.segment('frame');
      t.endFrame();
    }
    expect(t.beginFrame()).toBe(false);
    t.segment('frame'); // 재지 않는 프레임의 구간은 무시된다
    t.endFrame();
  });

  it('프레임 도중에 버려도 그 프레임의 쿼리까지 지운다', () => {
    const f = fakeGl();
    const t = GpuTimer.create(f.gl)!;
    t.beginFrame();
    t.segment('shadow');
    t.segment('scene');
    t.dispose();
    expect(f.deleted()).toBe(2);
  });
});
```

**Step 2:** `npx vitest run --project unit src/render/core/gpuTimer.test.ts` → FAIL(모듈 없음)

**Step 3: 구현**

```ts
/**
 * GPU 시간 재기(EXT_disjoint_timer_query_webgl2): 한 프레임을 이름 붙인 구간 여러 개로 나눠 잰다.
 * TIME_ELAPSED 쿼리는 겹칠 수 없으므로 구간은 이어 붙인다(segment가 앞 구간을 닫고 새 구간을 연다).
 * 결과는 몇 프레임 뒤에 나오므로 poll로 끝난 프레임만 받는다. 그사이 GPU가 끊겼으면(disjoint) 기다리던 프레임은 버린다.
 * 확장이 없으면(사파리) create가 null.
 * WebGL 컨텍스트당 하나만 쓴다: TIME_ELAPSED 쿼리는 겹칠 수 없어 같은 컨텍스트에 타이머가 둘이면 서로 깨뜨린다.
 * 쓰는 곳: 저사양 품질 안내 측정(Game.perfTick), 개발용 패스별 시간(RenderPipeline.attachProfiler).
 */

interface TimerQueryExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

/** 쓰는 GL 기능만(시험에서 가짜로 바꿔 끼운다). WebGL2RenderingContext가 그대로 맞는다. */
export interface TimerGl {
  readonly QUERY_RESULT: number;
  readonly QUERY_RESULT_AVAILABLE: number;
  getExtension(name: string): unknown;
  createQuery(): WebGLQuery | null;
  deleteQuery(q: WebGLQuery | null): void;
  beginQuery(target: number, q: WebGLQuery): void;
  endQuery(target: number): void;
  getQueryParameter(q: WebGLQuery, pname: number): unknown;
  getParameter(pname: number): unknown;
}

export interface FrameTiming {
  /** 구간 합(ms). */
  total: number;
  /** 구간 이름별(ms). 같은 이름은 더한다. */
  parts: Map<string, number>;
}

interface PendingFrame {
  parts: { label: string; query: WebGLQuery }[];
}

/** 결과를 기다리는 프레임 상한: 넘으면 새 프레임은 재지 않는다(쿼리가 끝없이 쌓이지 않게). */
export const MAX_IN_FLIGHT = 6;

export class GpuTimer {
  private readonly gl: TimerGl;
  private readonly ext: TimerQueryExt;
  private readonly pool: WebGLQuery[] = [];
  private readonly flight: PendingFrame[] = [];
  private current: PendingFrame | null = null;
  private open = false;
  private label: string | undefined;

  static create(gl: TimerGl): GpuTimer | null {
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExt | null;
    return ext ? new GpuTimer(gl, ext) : null;
  }

  private constructor(gl: TimerGl, ext: TimerQueryExt) {
    this.gl = gl;
    this.ext = ext;
  }

  /** 지금 열린 구간 이름(없으면 undefined): 끼어든 구간(그림자) 뒤에 원래 구간으로 돌아갈 때. */
  get segmentLabel(): string | undefined {
    return this.open ? this.label : undefined;
  }

  /** 프레임 재기 시작. 결과를 기다리는 프레임이 많으면 false(이번 프레임의 구간은 무시된다). */
  beginFrame(): boolean {
    if (this.current) this.endFrame();
    if (this.flight.length >= MAX_IN_FLIGHT) return false;
    this.current = { parts: [] };
    return true;
  }

  /** 앞 구간을 닫고 label 구간을 연다(beginFrame과 endFrame 사이에서만). */
  segment(label: string): void {
    const f = this.current;
    if (!f) return;
    this.close();
    const q = this.pool.pop() ?? this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.open = true;
    this.label = label;
    f.parts.push({ label, query: q });
  }

  endFrame(): void {
    const f = this.current;
    if (!f) return;
    this.close();
    this.current = null;
    if (f.parts.length > 0) this.flight.push(f);
  }

  /** 결과가 나온 프레임(오래된 것부터). */
  poll(): FrameTiming[] {
    const out: FrameTiming[] = [];
    if (this.flight.length === 0) return out;
    // 끊김(전원·클럭 변화 등)은 기다리던 쿼리 값을 믿을 수 없게 만든다.
    if (this.gl.getParameter(this.ext.GPU_DISJOINT_EXT)) {
      for (const f of this.flight.splice(0)) this.recycle(f);
      return out;
    }
    while (this.flight.length > 0) {
      const f = this.flight[0]!;
      // 구간 결과가 모두 나온 프레임만(드라이버가 낸 순서대로 끝낸다고 기대하지 않는다).
      if (!f.parts.every((p) => this.gl.getQueryParameter(p.query, this.gl.QUERY_RESULT_AVAILABLE))) break;
      this.flight.shift();
      const parts = new Map<string, number>();
      let total = 0;
      for (const p of f.parts) {
        const ms = Number(this.gl.getQueryParameter(p.query, this.gl.QUERY_RESULT)) / 1e6;
        parts.set(p.label, (parts.get(p.label) ?? 0) + ms);
        total += ms;
      }
      this.recycle(f);
      out.push({ total, parts });
    }
    return out;
  }

  dispose(): void {
    this.close();
    if (this.current) this.recycle(this.current);
    this.current = null;
    for (const f of this.flight.splice(0)) this.recycle(f);
    for (const q of this.pool.splice(0)) this.gl.deleteQuery(q);
  }

  private close(): void {
    if (!this.open) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.open = false;
  }

  private recycle(f: PendingFrame): void {
    for (const p of f.parts) this.pool.push(p.query);
  }
}
```

**Step 4:** 같은 명령 → PASS. `npm run typecheck` → 통과.

**Step 5:** 커밋 `feat(성능): GPU 시간 측정 모듈 추가`

---

### Task 2: 메뉴 성능 표본(순수)

**Files:**
- Create: `src/app/perfProbe.ts`
- Test: `src/app/perfProbe.test.ts`

**Step 1: 실패하는 시험**

```ts
import { describe, expect, it } from 'vitest';
import { PROBE, PerfProbe, median } from './perfProbe';
import { recommendQuality } from './qualityAdvice';

/** 조용한 프레임 n개(기본 간격 16.7ms). 표본으로 쓴 프레임 수를 돌려준다. */
function run(p: PerfProbe, n: number, quiet = true, interval = 16.7, cpu = 3, gpu?: number): number {
  let used = 0;
  for (let i = 0; i < n; i++) {
    if (!p.tick(interval, quiet)) continue;
    used++;
    p.addCpu(cpu);
    if (gpu !== undefined) p.addGpu(gpu);
  }
  return used;
}

describe('median', () => {
  it('튀는 값에 흔들리지 않는다', () => {
    expect(median([5, 5, 5, 5, 80])).toBe(5);
    expect(median([])).toBe(0);
  });
});

describe('PerfProbe', () => {
  it('조용해진 뒤 warmup(1초)이 지나야 표본을 모은다', () => {
    const p = new PerfProbe();
    expect(run(p, 60)).toBe(0);
    expect(run(p, 30)).toBe(30);
  });

  it('조용하지 않거나 끊긴 프레임(간격 100ms 초과)이 오면 warmup부터 다시', () => {
    const p = new PerfProbe();
    run(p, 70);
    expect(p.tick(16.7, false)).toBe(false);
    expect(run(p, 59)).toBe(0);
    run(p, 10);
    expect(p.tick(PROBE.stallMs + 1, true)).toBe(false);
    expect(run(p, 59)).toBe(0);
  });

  it('시간은 rAF 간격으로 센다(100ms × 10 = 1초 warmup, × 20 = 2초), 간격이 없는 프레임은 쓰지 않는다', () => {
    const p = new PerfProbe();
    expect(p.tick(0, true)).toBe(false);
    expect(run(p, 10, true, 100)).toBe(0);
    expect(p.tick(0, true)).toBe(false);
    expect(run(p, 20, true, 100)).toBe(20);
    expect(p.reading()!.seconds).toBeCloseTo(2, 5);
  });

  it('간격 합이 경계에 딱 맞으면(60Hz) 반올림 오차와 상관없이 1·2·4초에서 끊는다', () => {
    const p = new PerfProbe();
    const hz60 = 1000 / 60;
    expect(run(p, 60, true, hz60)).toBe(0);
    expect(run(p, 119, true, hz60)).toBe(119);
    expect(p.reading()).toBeUndefined();
    expect(run(p, 1, true, hz60)).toBe(1);
    expect(p.reading()).toBeDefined();
    expect(run(p, 120, true, hz60)).toBe(120);
    expect(p.complete).toBe(true);
  });

  it('늘 느린 PC(간격 150ms, 7fps)도 멈춤으로 보지 않고 재서 낮음을 권한다', () => {
    const p = new PerfProbe();
    expect(run(p, 40, true, 150)).toBeGreaterThan(0);
    const reading = p.reading();
    expect(reading).toMatchObject({ source: 'interval', frameMs: 150 });
    expect(recommendQuality('high', { ...reading!, relief: 1 })).toBe('low');
  });

  it('멈춤은 이 PC의 평소 간격에 견준다(평소의 3배 또는 100ms 중 큰 값보다 길면)', () => {
    const fast = new PerfProbe();
    expect(run(fast, 70)).toBeGreaterThan(0);
    expect(fast.tick(200, true)).toBe(false); // 16.7ms 속에서 한 번 튄 200ms
    expect(run(fast, 59)).toBe(0);
    expect(run(fast, 10)).toBeGreaterThan(0);

    const slow = new PerfProbe();
    expect(run(slow, 10, true, 150)).toBeGreaterThan(0);
    expect(slow.tick(400, true)).toBe(true); // 150ms PC에서 400ms는 멈춤이 아니다
    expect(slow.tick(600, true)).toBe(false); // 평소의 3배를 넘으면 멈춤
    expect(run(slow, 7, true, 150)).toBe(0);
  });

  it('2초 미만이면 판정할 값이 없고, 4초를 모으면 끝나 더 재지 않는다', () => {
    const p = new PerfProbe();
    run(p, 60 + 90, true, 16.7, 3, 8);
    expect(p.reading()).toBeUndefined();
    run(p, 40, true, 16.7, 3, 8);
    expect(p.reading()).toBeDefined();
    run(p, 200, true, 16.7, 3, 8);
    expect(p.complete).toBe(true);
    expect(p.tick(16.7, true)).toBe(false);
  });

  it('GPU 시간이 있으면 GPU·CPU 중앙값 중 큰 값(주사율에 묶이지 않는다)', () => {
    const p = new PerfProbe();
    run(p, 60 + 240, true, 16.7, 3, 8);
    expect(p.reading()).toEqual({ frameMs: 8, source: 'gpu', seconds: expect.closeTo(4, 1) });
    const cpuBound = new PerfProbe();
    run(cpuBound, 60 + 240, true, 16.7, 11, 8);
    expect(cpuBound.reading()!.frameMs).toBe(11);
  });

  it('GPU 시간이 없으면(사파리) rAF 간격 중앙값', () => {
    const p = new PerfProbe();
    run(p, 60 + 240, true, 33.3, 3);
    expect(p.reading()).toMatchObject({ frameMs: 33.3, source: 'interval' });
  });
});
```

**Step 2:** `npx vitest run --project unit src/app/perfProbe.test.ts` → FAIL

**Step 3: 구현**

```ts
/**
 * 메뉴 배경 성능 표본(순수 로직): 재도 되는 프레임(부르는 쪽이 판단: 첫 화면 열기·화면 전환·미리보기·차 바꾸기가 아닌)만
 * 모아 프레임 비용 중앙값을 낸다. GPU 시간이 있으면 GPU·CPU 중앙값 중 큰 값(화면 주사율에 묶이지 않아 여유까지 안다),
 * 없으면(사파리) rAF 간격 중앙값(주사율 상한에 묶인다 → 판정은 qualityAdvice가 보수적으로).
 * 표본을 쓰는 프레임만 GPU·CPU 시간을 잰다(tick이 true인 프레임).
 * 시간은 rAF 간격으로 센다(게임 dt는 0.1초로 잘려 10fps 미만 PC에서 덜 센다).
 */
export const PROBE = {
  /** 조용해진 뒤 이만큼(초) 지나야 모은다(방금 끝난 전환·로딩의 꼬리를 빼려고). */
  warmup: 1,
  /** 이만큼(초) 모으면 끝. */
  window: 4,
  /** 판정에 쓰려면 적어도 이만큼(초). */
  minWindow: 2,
  /** 멈춤으로 보는 간격의 하한(ms): 이것과 평소 간격의 stallFactor배 중 큰 값보다 길면 멈춤(차종 원본 손질·탭 전환) → warmup부터 다시. */
  stallMs: 100,
  /** 평소 간격의 이만큼 배보다 길면 멈춤(늘 느린 PC는 간격이 길어도 멈춤이 아니다 — 그런 PC를 재려는 것). */
  stallFactor: 3,
  /** 평소 간격(조용한 프레임 간격의 이동 평균)이 이번 간격을 따라가는 비율(프레임당). */
  typicalRate: 0.1,
  /** GPU 표본이 이만큼 이상이면 GPU로 판정. */
  minGpuSamples: 30,
} as const;

/** 경계 비교 여유(초): 간격 합이 경계에 딱 맞을 때 반올림 오차로 한 프레임 밀리지 않게. */
const EPS = 1e-9;

export interface PerfReading {
  /** 프레임 비용 중앙값(ms). */
  frameMs: number;
  /** gpu: GPU·CPU 시간으로 잰 값. interval: rAF 간격(주사율 상한에 묶인다). */
  source: 'gpu' | 'interval';
  /** 모은 시간(초). */
  seconds: number;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const a = [...values].sort((x, y) => x - y);
  return a[a.length >> 1]!;
}

export class PerfProbe {
  private quietFor = 0;
  private collected = 0;
  /** 평소 간격(ms, 조용한 프레임의 이동 평균). 0 = 아직 없음. */
  private typical = 0;
  private readonly cpu: number[] = [];
  private readonly gpu: number[] = [];
  private readonly interval: number[] = [];

  get complete(): boolean {
    return this.collected >= PROBE.window - EPS;
  }

  /** 한 프레임(직전 rAF 간격 ms — 시간도 이것으로 센다). 이 프레임을 표본으로 쓰면 true: 그 프레임의 CPU·GPU 시간을 재서 넣는다. */
  tick(intervalMs: number, quiet: boolean): boolean {
    if (this.complete) return false;
    if (!quiet) {
      this.quietFor = 0;
      return false;
    }
    // 간격이 없으면(첫 프레임) 시간을 세지 않고 쓰지도 않는다.
    if (!(intervalMs > 0)) return false;
    // 멈춤은 이 PC의 평소 간격에 견준다: 늘 10fps 미만인 PC도 재야 한다.
    const typical = this.typical > 0 ? this.typical : intervalMs;
    this.typical = typical + PROBE.typicalRate * (intervalMs - typical);
    if (intervalMs > Math.max(PROBE.stallMs, PROBE.stallFactor * typical)) {
      this.quietFor = 0;
      return false;
    }
    const seconds = intervalMs / 1000;
    // 이 프레임이 시작할 때 이미 warmup이 지났어야 쓴다(프레임 전체가 warmup 뒤).
    const quietBefore = this.quietFor;
    this.quietFor += seconds;
    if (quietBefore < PROBE.warmup - EPS) return false;
    this.collected += seconds;
    this.interval.push(intervalMs);
    return true;
  }

  addCpu(ms: number): void {
    this.cpu.push(ms);
  }

  addGpu(ms: number): void {
    this.gpu.push(ms);
  }

  /** 판정할 값(덜 모았으면 없음). */
  reading(): PerfReading | undefined {
    if (this.collected < PROBE.minWindow - EPS) return undefined;
    if (this.gpu.length >= PROBE.minGpuSamples) {
      return { frameMs: Math.max(median(this.gpu), median(this.cpu)), source: 'gpu', seconds: this.collected };
    }
    return { frameMs: median(this.interval), source: 'interval', seconds: this.collected };
  }
}
```

**Step 4:** PASS 확인. **Step 5:** 커밋 `feat(성능): 메뉴 성능 표본 추가`

---

### Task 3: 판정(순수)

**Files:**
- Create: `src/app/qualityAdvice.ts`
- Test: `src/app/qualityAdvice.test.ts`
- Modify: `src/app/launchParams.ts`(`PerfCheck` 타입만 먼저 — Task 4에서 파싱)

**Step 1: 실패하는 시험**

```ts
import { describe, expect, it } from 'vitest';
import type { PerfReading } from './perfProbe';
import { adviseQuality, mayAsk, recommendQuality, resolutionRelief, type AdviceGate } from './qualityAdvice';

const gpu = (frameMs: number, relief = 1) => ({ frameMs, source: 'gpu', seconds: 4, relief }) as PerfReading & { relief: number };
const interval = (frameMs: number) => ({ frameMs, source: 'interval', seconds: 4, relief: 1 }) as PerfReading & { relief: number };

describe('resolutionRelief — 해상도 자동 조절이 맨 아래 단계로 내렸을 때 비용 배수', () => {
  it('더 내릴 수 없으면 1', () => {
    expect(resolutionRelief(1, 1)).toBe(1);
    expect(resolutionRelief(0, 1)).toBe(1);
  });
  it('1.5배 → 1.0배: 픽셀 44%, 픽셀 비례 몫 75% → 약 0.58', () => {
    expect(resolutionRelief(1.5, 1)).toBeCloseTo(1 - 0.75 * (1 - 1 / 2.25), 5);
  });
});

describe('recommendQuality', () => {
  it('이 맥(1080p 높음 메뉴 8ms): 묻지 않는다', () => {
    expect(recommendQuality('high', gpu(8))).toBeUndefined();
  });
  it('메뉴 13ms(레이스 약 15ms) → 중간(약 12ms)', () => {
    expect(recommendQuality('high', gpu(13))).toBe('medium');
  });
  it('메뉴 20ms → 중간으로도 모자라 낮음', () => {
    expect(recommendQuality('high', gpu(20))).toBe('low');
  });
  it('낮음으로도 모자라도 낮음', () => {
    expect(recommendQuality('high', gpu(60))).toBe('low');
  });
  it('지금 중간이면 낮음만 고려한다', () => {
    expect(recommendQuality('medium', gpu(14))).toBe('low');
    expect(recommendQuality('medium', gpu(11))).toBeUndefined();
  });
  it('이미 낮음이면 묻지 않는다', () => {
    expect(recommendQuality('low', gpu(60))).toBeUndefined();
  });
  it('해상도 자동 조절로 해결되면 묻지 않는다(레티나 맥 높음 1.5배 → 1.0배)', () => {
    expect(recommendQuality('high', gpu(15, resolutionRelief(1.5, 1)))).toBeUndefined();
  });
  it('간격으로만 잰 값(사파리): 60Hz 상한(16.7ms)은 느린 것이 아니다, 20ms 이상만', () => {
    expect(recommendQuality('high', interval(16.7))).toBeUndefined();
    expect(recommendQuality('high', interval(25))).toBe('low');
  });
});

describe('mayAsk / adviseQuality', () => {
  const gate: AdviceGate = { menu: true, perfCheck: 'auto', urlQuality: false, answered: false, current: 'high' };
  it('메뉴로 시작했고, 끄지 않았고, 주소로 품질을 정하지 않았고, 답한 적 없고, 낮음이 아닐 때만', () => {
    expect(mayAsk(gate)).toBe(true);
    expect(mayAsk({ ...gate, menu: false })).toBe(false);
    expect(mayAsk({ ...gate, perfCheck: 'off' })).toBe(false);
    expect(mayAsk({ ...gate, urlQuality: true })).toBe(false);
    expect(mayAsk({ ...gate, answered: true })).toBe(false);
    expect(mayAsk({ ...gate, current: 'low' })).toBe(false);
  });
  it('덜 쟀으면 묻지 않는다', () => {
    expect(adviseQuality(gate, undefined)).toBeUndefined();
    expect(adviseQuality(gate, gpu(20))).toBe('low');
  });
  it('perfcheck=slow(시험): 재지 않고 낮음을 권한다', () => {
    expect(adviseQuality({ ...gate, perfCheck: 'slow' }, undefined)).toBe('low');
    expect(adviseQuality({ ...gate, perfCheck: 'slow', answered: true }, undefined)).toBeUndefined();
  });
});
```

**Step 2:** FAIL 확인.

**Step 3: 구현** — 먼저 `src/app/launchParams.ts` 맨 위 타입 옆에:

```ts
/** 저사양 품질 안내: auto(메뉴에서 재고 느리면 묻는다) · off(perfcheck=0) · slow(perfcheck=slow, 재지 않고 느리다고 친다 — 시험용). */
export type PerfCheck = 'auto' | 'off' | 'slow';
```

`src/app/qualityAdvice.ts`:

```ts
import type { QualityLevel } from '../render/core/quality';
import type { PerfCheck } from './launchParams';
import type { PerfReading } from './perfProbe';

/**
 * 출발 전 품질 안내(순수 로직): 메뉴에서 잰 프레임 비용으로 레이스가 60fps를 지킬지 내다보고, 못 지키면 낮출 단계를 고른다.
 * 숫자는 2026-12-01 측정(docs/plans/2026-12-01-low-end-performance-design.md 0-1절, M4 Pro·1080p·배율 1).
 */
export const ADVICE = {
  /** 예상 레이스 프레임 비용 상한(ms): 60fps(16.7ms)에서 튀는 프레임 여유를 뺀 값. */
  budgetMs: 14,
  /** 메뉴 → 레이스 비용 배수(메뉴 8.0~8.3ms, 레이스 8.8~9.2ms). */
  raceFactor: 1.15,
  /** 간격으로만 잴 때(GPU 시간 없음) 느리다고 보는 중앙값(ms, 50fps 미만): 주사율 상한 때문에 여유는 알 수 없다. */
  intervalSlowMs: 20,
  /** 비용 중 픽셀 수에 비례하는 몫(높음: 1080p 8.3 · 720p 4.8 · 540p 3.6ms에 맞춘 직선). */
  pixelShare: 0.75,
} as const;

/** 품질 단계별 상대 비용(레이스 1080p: 높음 9.0 · 중간 7.2 · 낮음 4.0ms). */
export const LEVEL_COST: Readonly<Record<QualityLevel, number>> = { high: 1, medium: 0.8, low: 0.45 };

const LOWER: Readonly<Record<QualityLevel, readonly QualityLevel[]>> = { high: ['medium', 'low'], medium: ['low'], low: [] };

/** 판정에 쓰는 측정값: 프레임 비용 + 해상도 자동 조절이 더 덜어 줄 수 있는 배수. */
export interface Measured extends PerfReading {
  /** resolutionRelief(1 = 더 내릴 수 없음). */
  relief: number;
}

/**
 * 해상도 자동 조절이 맨 아래 단계까지 내렸을 때의 비용 배수. current·bottom = 지금·맨 아래 단계 픽셀 비율.
 * 픽셀 비례 몫만 픽셀 수만큼 준다. 모든 품질의 맨 아래 단계는 1.0배라 낮춘 단계에도 같은 배수를 쓴다.
 */
export function resolutionRelief(current: number, bottom: number): number {
  if (!(current > 0) || !(bottom > 0) || bottom >= current) return 1;
  return 1 - ADVICE.pixelShare * (1 - (bottom / current) ** 2);
}

/** 낮출 단계(필요 없으면 undefined). 예산 안에 드는 가장 높은 단계, 어느 것도 안 되면 낮음. */
export function recommendQuality(current: QualityLevel, m: Measured): QualityLevel | undefined {
  const lower = LOWER[current];
  if (lower.length === 0) return undefined;
  if (m.source === 'interval' && m.frameMs < ADVICE.intervalSlowMs) return undefined;
  const race = m.frameMs * ADVICE.raceFactor * m.relief;
  if (race <= ADVICE.budgetMs) return undefined;
  for (const level of lower) if (race * (LEVEL_COST[level] / LEVEL_COST[current]) <= ADVICE.budgetMs) return level;
  return lower[lower.length - 1];
}

export interface AdviceGate {
  /** 메뉴로 시작했다(주소로 바로 달리거나 '바로 출발'로 다시 열린 실행은 아니다). */
  menu: boolean;
  perfCheck: PerfCheck;
  /** 주소에 quality가 있다(시험·측정). */
  urlQuality: boolean;
  /** 이미 답했거나 설정에서 품질을 직접 골랐다(저장 settings.qualityCheck). */
  answered: boolean;
  /** 이번 실행의 품질. */
  current: QualityLevel;
}

/** 이번 실행에서 재고 물어볼 수 있는가. */
export function mayAsk(g: AdviceGate): boolean {
  return g.menu && g.perfCheck !== 'off' && !g.urlQuality && !g.answered && g.current !== 'low';
}

/** 출발할 때 권할 단계(없으면 바로 출발). 덜 쟀으면(measured 없음) 이번엔 묻지 않는다. */
export function adviseQuality(g: AdviceGate, measured: Measured | undefined): QualityLevel | undefined {
  if (!mayAsk(g)) return undefined;
  if (g.perfCheck === 'slow') return 'low';
  return measured ? recommendQuality(g.current, measured) : undefined;
}
```

**Step 4:** PASS + typecheck. **Step 5:** 커밋 `feat(성능): 품질 안내 판정 로직 추가`

---

### Task 4: 주소 파라미터 `perfcheck`

**Files:** Modify `src/app/launchParams.ts`, `src/app/launchParams.test.ts`, `src/app/App.test.ts`

**Step 1: 시험** — `launchParams.test.ts` 첫 시험의 `toEqual` 객체에 `perfCheck: 'auto',` 추가, 그리고:

```ts
  it('perfcheck: 없으면 auto, 0·off면 끔, slow면 느린 PC 흉내(시험용)', () => {
    expect(parseLaunchParams('').perfCheck).toBe('auto');
    expect(parseLaunchParams('?perfcheck=0').perfCheck).toBe('off');
    expect(parseLaunchParams('?perfcheck=off').perfCheck).toBe('off');
    expect(parseLaunchParams('?perfcheck=slow').perfCheck).toBe('slow');
    expect(parseLaunchParams('?perfcheck=1').perfCheck).toBe('auto');
  });
```

`App.test.ts`의 `skipsMenu` 첫 시험에 `expect(skipsMenu(parseLaunchParams('?perfcheck=slow'), '?perfcheck=slow')).toBe(false);` 추가(메뉴로 시작해야 안내가 뜬다).

**Step 2:** FAIL 확인.

**Step 3:** `LaunchParams`에 필드:

```ts
  /** 저사양 품질 안내(perfcheck). */
  perfCheck: PerfCheck;
```

함수:

```ts
function perfCheckParam(value: string | null): PerfCheck {
  if (value === 'slow') return 'slow';
  return value === '0' || value === 'off' || value === 'false' ? 'off' : 'auto';
}
```

`parseLaunchParams` 반환에 `perfCheck: perfCheckParam(q.get('perfcheck')),`.

**Step 4:** `npm test` 전체 PASS. **Step 5:** 커밋 `feat(성능): perfcheck 주소 파라미터 추가`

---

### Task 5: 저장 항목 `qualityCheck`

**Files:** Modify `src/save/store.ts`, `src/save/store.test.ts`

**Step 1: 시험**

```ts
describe('품질 안내 상태(qualityCheck)', () => {
  it('기본은 pending, 저장한 answered는 남고, 모르는 값은 pending', () => {
    expect(defaultSave().settings.qualityCheck).toBe('pending');
    const storage = memoryStorage();
    new SaveStore(storage).update((d) => (d.settings.qualityCheck = 'answered'));
    expect(new SaveStore(storage).data.settings.qualityCheck).toBe('answered');
    const odd = memoryStorage({ [SAVE_KEY]: JSON.stringify({ version: 2, settings: { qualityCheck: 'maybe' } }) });
    expect(new SaveStore(odd).data.settings.qualityCheck).toBe('pending');
  });

  it('이 항목이 없던 저장(기존 사용자)도 pending: 한 번은 잰다', () => {
    const old = memoryStorage({ [SAVE_KEY]: JSON.stringify({ version: 2, settings: { quality: 'high', assists: 0, volume: 0.8 } }) });
    expect(new SaveStore(old).data.settings.qualityCheck).toBe('pending');
  });
});
```

**Step 2:** FAIL.

**Step 3:** `store.ts`:

```ts
/** 저사양 품질 안내: pending = 아직(첫 출발 전에 성능을 보고 물을 수 있다), answered = 답했거나 설정에서 품질을 직접 골랐다. */
export type QualityCheck = 'pending' | 'answered';
```

`SaveData.settings`에 `qualityCheck: QualityCheck;`(주석 포함), `defaultSave`의 settings에 `qualityCheck: 'pending'`, `const QUALITY_CHECKS: readonly string[] = ['pending', 'answered'];`, `sanitize`에 `d.settings.qualityCheck = pick(s.qualityCheck, QUALITY_CHECKS, d.settings.qualityCheck);`. 버전은 올리지 않는다(빠진 항목은 기본값으로 채워지는 기존 규칙).

**Step 4:** `npm test` + `npm run typecheck` PASS(설정 객체를 직접 만드는 곳이 있으면 typecheck가 알려 준다).

**Step 5:** 커밋 `feat(저장): 품질 안내 상태 항목 추가`

---

### Task 6: 설정에서 품질을 직접 바꾸면 다시 묻지 않음

**Files:** Modify `src/ui/menu/screens/settings.ts:114`, `src/ui/menu/screens/settings.browser.test.ts`

**Step 1: 시험**(130~134행 시험 근처, 같은 조작 방식):

```ts
  it('그래픽 품질을 직접 바꾸면 출발 전 품질 안내는 다시 묻지 않는다', async () => {
    m.menu.show('settings');
    expect(m.save.data.settings.qualityCheck).toBe('pending');
    await press('{ArrowLeft}');
    expect(m.save.data.settings.quality).toBe('medium');
    expect(m.save.data.settings.qualityCheck).toBe('answered');
  });
```

**Step 2:** `npx vitest run --project browser src/ui/menu/screens/settings.browser.test.ts` → FAIL

**Step 3:** `store: (v) => save.update((d) => { d.settings.quality = v; d.settings.qualityCheck = 'answered'; }),`

**Step 4:** PASS. **Step 5:** 커밋 `feat(설정): 품질 직접 변경 시 안내 생략`

---

### Task 7: '바로 출발' 표시(세션 저장소)

**Files:**
- Create: `src/app/quickStart.ts`
- Test: `src/app/quickStart.test.ts`

**Step 1: 시험**

```ts
import { describe, expect, it } from 'vitest';
import type { StorageLike } from '../save/store';
import { QUICK_START_KEY, markQuickStart, takeQuickStart } from './quickStart';

function memory(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}
const broken: StorageLike = {
  getItem: () => {
    throw new Error('막힘');
  },
  setItem: () => {
    throw new Error('막힘');
  },
  removeItem: () => {},
};

describe('quickStart', () => {
  it('표시하면 다음 한 번만 true, 읽자마자 지운다', () => {
    const s = memory();
    expect(takeQuickStart(s)).toBe(false);
    markQuickStart(s);
    expect(s.data.get(QUICK_START_KEY)).toBe('1');
    expect(takeQuickStart(s)).toBe(true);
    expect(takeQuickStart(s)).toBe(false);
  });
  it('저장소가 없거나 막혀 있으면 조용히 false(그냥 메뉴로 연다)', () => {
    markQuickStart(null);
    markQuickStart(broken);
    expect(takeQuickStart(null)).toBe(false);
    expect(takeQuickStart(broken)).toBe(false);
  });
});
```

**Step 2:** FAIL.

**Step 3:**

```ts
import type { StorageLike } from '../save/store';

/**
 * 바로 출발 표시: 품질을 낮추고 다시 열 때, 다시 열린 실행 한 번만 메뉴를 건너뛰고 마지막 설정(save.last)으로 출발한다.
 * 주소창에 남지 않게 세션 저장소에 두고, 읽자마자 지운다. 저장소를 못 쓰면 그냥 메뉴로 연다.
 */
export const QUICK_START_KEY = 'apex-overdrive:quick-start';

export function markQuickStart(s: StorageLike | null): void {
  try {
    s?.setItem(QUICK_START_KEY, '1');
  } catch {
    // 못 남기면 다시 열린 뒤 메뉴에서 출발하면 된다.
  }
}

export function takeQuickStart(s: StorageLike | null): boolean {
  try {
    if (s?.getItem(QUICK_START_KEY) !== '1') return false;
    s.removeItem(QUICK_START_KEY);
    return true;
  } catch {
    return false;
  }
}

/** 브라우저 sessionStorage(없거나 막혀 있으면 null). */
export function sessionStore(): StorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
```

**Step 4:** PASS. **Step 5:** 커밋 `feat(앱): 다시 열기 후 바로 출발 표시 추가`

---

### Task 8: 안내 문구 뷰모델

**Files:**
- Create: `src/ui/menu/screens/qualityModel.ts`
- Test: `src/ui/menu/screens/qualityModel.test.ts`

**Step 1: 시험**

```ts
import { describe, expect, it } from 'vitest';
import { qualityPromptText } from './qualityModel';

describe('qualityPromptText', () => {
  it('높음 → 중간', () => {
    expect(qualityPromptText('high', 'medium')).toEqual({
      title: '그래픽 품질',
      lines: ['이 PC에서는 지금 품질(높음)로 달리면 화면이 끊길 수 있습니다.', "'중간'으로 낮추면 부드럽게 달릴 수 있습니다."],
      note: '설정에서 언제든 다시 바꿀 수 있습니다.',
      lower: '중간으로 낮추고 출발',
      keep: '그대로 출발',
    });
  });
  it('중간 → 낮음', () => {
    const t = qualityPromptText('medium', 'low');
    expect(t.lines[0]).toContain('지금 품질(중간)');
    expect(t.lower).toBe('낮음으로 낮추고 출발');
  });
});
```

**Step 2:** FAIL.

**Step 3:**

```ts
import type { QualityLevel } from '../../../render/core/quality';
import { QUALITY_CHOICES } from '../model';

/** 품질 안내 화면 글자(설정 화면과 같은 단계 이름). '중간'·'낮음'은 받침이 있어 조사는 '으로'. */
export interface QualityPromptText {
  title: string;
  lines: readonly [string, string];
  note: string;
  /** 주 행동: 낮추고 출발. */
  lower: string;
  keep: string;
}

function levelName(level: QualityLevel): string {
  return QUALITY_CHOICES.find((c) => c.value === level)!.label;
}

export function qualityPromptText(current: QualityLevel, advice: QualityLevel): QualityPromptText {
  const now = levelName(current);
  const to = levelName(advice);
  return {
    title: '그래픽 품질',
    lines: [`이 PC에서는 지금 품질(${now})로 달리면 화면이 끊길 수 있습니다.`, `'${to}'으로 낮추면 부드럽게 달릴 수 있습니다.`],
    note: '설정에서 언제든 다시 바꿀 수 있습니다.',
    lower: `${to}으로 낮추고 출발`,
    keep: '그대로 출발',
  };
}
```

(주의: '높음'은 권할 일이 없다 — 판정은 낮추기만 한다.)

**Step 4:** PASS. **Step 5:** 커밋 `feat(메뉴): 품질 안내 문구 추가`

---

### Task 9: 품질 안내 화면 + 메뉴 연결

**Files:**
- Create: `src/ui/menu/screens/quality.ts`, `src/ui/menu/screens/quality.css`, `src/ui/menu/screens/quality.browser.test.ts`
- Modify: `src/ui/menu/types.ts`(MenuScreen·MenuHandlers·QualityAdvice), `src/ui/menu/Menu.ts`(SCREENS·PARENT·startRace), `src/ui/menu/screens/screenTestKit.ts`(advice·applyQuality 기록)

**Step 1: 시험 도우미 확장** — `screenTestKit.ts`: `Calls`에 `applyQuality: QualityLevel[]`, `Mounted`에 `advice: QualityAdvice | undefined`(기본 undefined), handlers에

```ts
    qualityAdvice: () => mounted.advice,
    applyQuality: (level) => calls.applyQuality.push(level),
```

**Step 2: 실패하는 시험** `quality.browser.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, press, type Mounted } from './screenTestKit';

let m: Mounted;
beforeEach(() => {
  m = mount();
});
afterEach(() => m.dispose());

const go = (): HTMLElement => m.$$('.k-btn').find((b) => b.textContent === '출발')!;
const btn = (name: string): HTMLElement => m.$$('.mn-quality .k-btn').find((b) => b.textContent === name)!;

describe('품질 안내 — 출발 전', () => {
  it('권할 단계가 없으면 출발은 바로(지금 그대로)', () => {
    m.menu.show('setup');
    go().click();
    expect(m.calls.start).toBe(1);
    expect(m.menu.visible).toBe(false);
  });

  it('권할 단계가 있으면 출발 전에 가운데 창으로 묻는다: 주 행동(낮추고 출발)에 포커스', () => {
    m.advice = { current: 'high', advice: 'medium' };
    m.menu.show('setup');
    go().click();
    expect(m.calls.start).toBe(0);
    expect(m.screen()).toBe('quality');
    const dialog = m.$('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain('지금 품질(높음)');
    expect(m.texts('.mn-quality .k-btn')).toEqual(['중간으로 낮추고 출발', '그대로 출발']);
    expect(m.focused()).toBe(btn('중간으로 낮추고 출발'));
    expect(m.prompts()).toBe('←→이동Enter선택Esc레이스 설정');
  });

  it('낮추고 출발: 게임에 맡긴다(저장·다시 열기는 App)', async () => {
    m.advice = { current: 'high', advice: 'low' };
    m.menu.show('setup');
    go().click();
    await press('{Enter}');
    expect(m.calls.applyQuality).toEqual(['low']);
    expect(m.calls.start).toBe(0);
  });

  it('그대로 출발: 답한 것으로 적고 지금 품질로 출발', () => {
    m.advice = { current: 'high', advice: 'medium' };
    m.menu.show('setup');
    go().click();
    btn('그대로 출발').click();
    expect(m.save.data.settings.qualityCheck).toBe('answered');
    expect(m.calls.start).toBe(1);
    expect(m.menu.visible).toBe(false);
  });

  it('Esc: 답하지 않고 레이스 설정으로 돌아간다(다음 출발 때 다시 묻는다)', async () => {
    m.advice = { current: 'high', advice: 'medium' };
    m.menu.show('setup');
    go().click();
    await press('{Escape}');
    expect(m.screen()).toBe('setup');
    expect(m.save.data.settings.qualityCheck).toBe('pending');
    go().click();
    expect(m.screen()).toBe('quality');
  });
});
```

(`m.screen()`이 `data-screen`을 읽는지 `screenTestKit.ts`에서 확인. 다르면 그 방식에 맞춘다.)

**Step 3:** `npx vitest run --project browser src/ui/menu/screens/quality.browser.test.ts` → FAIL

**Step 4: 구현**

`types.ts`:

```ts
import type { QualityLevel } from '../../render/core/quality';
export type MenuScreen = 'title' | 'main' | 'garage' | 'setup' | 'records' | 'settings' | 'credits' | 'pause' | 'results' | 'quality';

/** 출발 전 품질 안내: 지금 품질과 권할 단계(src/app/qualityAdvice.ts). */
export interface QualityAdvice {
  current: QualityLevel;
  advice: QualityLevel;
}
```

`MenuHandlers`에:

```ts
  /** 출발 전 품질 안내: 이 PC에 낮출 단계를 권할 때만 값이 있다. 없으면(또는 이 함수가 없으면) 바로 출발. */
  qualityAdvice?(): QualityAdvice | undefined;
  /** 품질을 낮추고 다시 열어 바로 출발한다(App). */
  applyQuality?(level: QualityLevel): void;
```

`Menu.ts`: import `quality`, `SCREENS`에 추가, `PARENT`에 `quality: 'setup'`, `startRace`:

```ts
      startRace: () => {
        // 처음 출발할 때 이 PC에 낮은 품질을 권하면 먼저 묻는다(답하면 qualityAdvice가 비어 다시 묻지 않는다).
        if (this.screen !== 'quality' && this.on.qualityAdvice?.()) {
          this.go('quality');
          return;
        }
        this.hide();
        this.on.start();
      },
```

`quality.ts`:

```ts
import './quality.css';
import { h } from '../../kit/dom';
import { button, panel } from '../../kit/parts';
import type { Prompt } from '../../kit/promptBar';
import type { ScreenRender } from '../types';
import { SELECT, backPrompt } from './common';
import { qualityPromptText } from './qualityModel';

const MOVE_H: Prompt = { keys: ['←', '→'], label: '이동' };

/**
 * 품질 안내(첫 출발 전 한 번): 메뉴에서 잰 성능으로 이 PC에 낮은 품질을 권한다. 화면 가운데 패널 하나 + 버튼 둘.
 * 낮추고 출발 = App이 저장하고 다시 열어 바로 출발, 그대로 출발 = 답한 것으로 적고 출발. Esc = 레이스 설정으로(답하지 않음).
 * 배경 카메라는 레이스 설정 구도 그대로(무대 화면이 아니다).
 */
export const quality: ScreenRender = (ctx, root) => {
  const a = ctx.on.qualityAdvice?.();
  if (!a) {
    // 권할 것이 없는데 열렸으면(그럴 일은 없다) 바로 돌아간다.
    queueMicrotask(() => ctx.back());
    return { prompts: [] };
  }
  const t = qualityPromptText(a.current, a.advice);
  const box = panel(root, 'mn-quality k-enter');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.dataset.plateHost = '';
  const head = h('h1', 'k-title mn-quality__head', box, t.title);
  head.id = 'mn-quality-title';
  box.setAttribute('aria-labelledby', head.id);
  for (const line of t.lines) h('p', 'mn-quality__line', box, line);
  h('p', 'mn-quality__note', box, t.note);
  const actions = h('div', 'mn-quality__actions', box);
  actions.dataset.navGroup = '';
  const lower = button(actions, t.lower, () => ctx.on.applyQuality?.(a.advice), 'go');
  lower.dataset.navEntry = '';
  button(actions, t.keep, () => {
    ctx.save.update((d) => (d.settings.qualityCheck = 'answered'));
    ctx.startRace();
  });
  return { prompts: [MOVE_H, SELECT, backPrompt(ctx, '레이스 설정')], focus: lower };
};
```

`quality.css`(토큰만, 기울임 없음. `.k-enter`가 transform을 쓰므로 가운데 정렬은 화면 쪽 grid로):

```css
/* 품질 안내: 화면 가운데 패널 하나(레이스 설정 위에 뜨는 확인 창). 뒤 장면은 메뉴 가림막이 흐리게 덮는다. */
.mn-screen--quality {
  display: grid;
  place-items: center;
  padding: var(--safe-y) var(--safe-x);
}
.mn-quality {
  position: relative;
  width: calc(720 * var(--u));
  min-width: min(420px, 100%);
  max-width: 100%;
  padding: var(--s-32) var(--s-32) calc(28 * var(--u));
  display: flex;
  flex-direction: column;
  gap: var(--s-12);
}
.mn-quality__head {
  margin: 0 0 var(--s-8);
}
.mn-quality__line {
  margin: 0;
  font-size: var(--fs-20);
  color: var(--paper);
}
.mn-quality__note {
  margin: var(--s-4) 0 0;
  font-size: var(--fs-16);
  color: rgba(var(--paper-rgb), 0.7);
}
.mn-quality__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s-12);
  margin-top: var(--s-24);
}
```

`.k-title` 크기가 이 창에 너무 크면(화면 제목용 64u) `.mn-quality__head`에서 `font-size: var(--fs-40)`로 줄인다 — Task 13 스크린샷에서 판단.

**Step 5:** 화면 시험 + 기존 메뉴 브라우저 시험(`npm run test:browser -- src/ui/menu`) PASS, typecheck.

**Step 6:** 커밋 `feat(메뉴): 출발 전 품질 안내 화면 추가`

---

### Task 10: 게임에 측정 연결

**Files:** Modify `src/app/Game.ts`, `src/render/env/environment.ts`(필요 없음 — 하늘 올리기 시간은 Game이 직접 잰다)

시험: 이 연결은 장면 전체가 필요해 단위 시험이 어렵다 → Task 12(E2E)와 Task 13(실측 스크립트)이 지킨다. 로직은 Task 2·3에 있다.

**Step 1: 필드·import**

```ts
import { GpuTimer } from '../render/core/gpuTimer';
import { PerfProbe } from './perfProbe';
import { resolutionRelief, type Measured } from './qualityAdvice';
import { SceneVeil } from '../ui/sceneVeil'; // 이미 있으면 생략
```

```ts
  /** 출발 전 품질 안내용 메뉴 성능 재기(App이 measurePerformance로 켠다). sampling = 이번 프레임을 표본으로 쓴다. */
  private perf?: { probe: PerfProbe; gpu: GpuTimer | null; sampling: boolean };
  /** 이번 메뉴 프레임에 하늘 사진 올리기에 쓴 CPU 시간(ms): 성능 표본에서 뺀다(메뉴에서만 하는 일). */
  private warmMs = 0;
  /** 첫 화면이 밝아지기 시작할 때 한 번(App: 품질을 낮추고 다시 열었을 때 바로 출발). */
  onRevealBegin?: () => void;
```

**Step 2: 공개 메서드**

```ts
  /** 메뉴 배경에서 성능을 재기 시작한다(출발 전 품질 안내, src/app/qualityAdvice.ts). */
  measurePerformance(): void {
    if (this.perf) return;
    this.perf = { probe: new PerfProbe(), gpu: GpuTimer.create(this.renderer.getContext() as WebGL2RenderingContext), sampling: false };
  }

  /** 지금까지 잰 값 + 해상도 자동 조절이 더 덜어 줄 배수(덜 쟀으면 없음). */
  perfReading(): Measured | undefined {
    const r = this.perf?.probe.reading();
    if (!r) return undefined;
    const ladder = this.pipeline.ladder;
    const now = this.pipeline.renderRung.pixelRatio;
    const bottom = this.autoResolution ? ladder[ladder.length - 1]!.pixelRatio : now;
    return { ...r, relief: resolutionRelief(now, bottom) };
  }

  /** 장면을 페이지 배경색 판으로 덮는다(품질을 바꿔 다시 열기 직전: 멈춘 화면이 보이지 않게). */
  coverScene(): void {
    new SceneVeil(this.renderer.domElement).set(1);
  }
```

**Step 3: 프레임 연결** — `frame()` 맨 앞:

```ts
    const started = performance.now();
    const interval = this.lastFrameAt >= 0 ? time - this.lastFrameAt : 0;
    this.updateResolution(time);
```

메뉴 갈래:

```ts
    if (this.mode === 'menu') {
      this.keyboard.endFrame();
      const sampling = this.perfTick(interval);
      this.menuFrame(real);
      if (sampling) this.perf!.probe.addCpu(performance.now() - started - this.warmMs);
      return;
    }
```

`menuFrame` 안 하늘 올리기:

```ts
    const warmFrom = performance.now();
    this.env.warmSkies(dt, !this.stage.moving && !this.preview.pending);
    this.warmMs = performance.now() - warmFrom;
```

`menuFrame` 끝 렌더:

```ts
    // 성능 표본 프레임이면 GPU 시간을 잰다(장면·반사 프로브 그리기만, 하늘 사진 올리기는 빼고).
    const gpu = this.perf?.sampling ? this.perf.gpu : null;
    if (gpu?.beginFrame()) gpu.segment('frame');
    this.pipeline.render(dt);
    this.updateProbe(this.stageProbeCars);
    gpu?.endFrame();
```

새 private 메서드:

```ts
  /** 성능 재기 한 프레임: 끝난 GPU 결과를 넣고, 이번 프레임을 표본으로 쓸지 정한다(시간은 rAF 간격으로 센다 — dt는 0.1초로 잘린다). 측정 스크립트용으로 __apex.perf에 적는다. */
  private perfTick(interval: number): boolean {
    const p = this.perf;
    if (!p) return false;
    if (p.gpu) for (const f of p.gpu.poll()) p.probe.addGpu(f.total);
    p.sampling = p.probe.tick(interval, this.perfQuiet());
    const g = window as unknown as { __apex?: { calls: number; triangles: number; frames: number; perf?: Measured } };
    g.__apex ??= { calls: 0, triangles: 0, frames: 0 };
    g.__apex.perf = this.perfReading();
    return p.sampling;
  }

  /** 재도 되는 메뉴 프레임: 첫 화면 열기·차 바꾸기·화면 전환·조건·트랙·그리드 미리보기 중이 아니고 탭이 보인다. */
  private perfQuiet(): boolean {
    return (
      !this.reveal &&
      !this.carSwap.busy &&
      !this.stage.moving &&
      !this.preview.pending &&
      !this.trackPreview.busy &&
      !this.gridRefresh.pending &&
      document.visibilityState === 'visible'
    );
  }
```

`updateReveal`의 밝히기 시작:

```ts
    if (f.began) {
      if (this.mode === 'menu') this.stage.arrive();
      this.onRevealBegin?.();
    }
```

**Step 4:** `npm run typecheck`, `npm test`, `npm run test:browser` PASS(기존 동작 불변).

**Step 5:** 커밋 `feat(성능): 메뉴 성능 측정을 게임에 연결`

---

### Task 11: 앱 연결(측정 켜기·안내·다시 열기·바로 출발)

**Files:** Modify `src/app/App.ts`

**Step 1: 구현**

```ts
import type { QualityLevel } from '../render/core/quality';
import { adviseQuality, mayAsk, type AdviceGate } from './qualityAdvice';
import { markQuickStart, sessionStore, takeQuickStart } from './quickStart';
```

필드: `private readonly params: LaunchParams; private readonly menuStart: boolean; private readonly quality: QualityLevel;`

생성자:

```ts
    this.save = new SaveStore(browserStorage());
    this.params = params;
    const direct = skipsMenu(params, search);
    // 품질을 낮추고 다시 열린 실행: 메뉴 없이 마지막 설정으로 바로 출발한다(한 번만).
    const quick = !direct && takeQuickStart(sessionStore());
    this.menuStart = !direct && !quick;
    const launch = launchFor(params, direct, this.save.data);
    this.quality = launch.quality ?? 'high';
    this.game = new Game(canvas, uiRoot, launch);
```

handlers:

```ts
      start: () => this.beginSavedRace(),
      ...
      qualityAdvice: () => {
        const advice = adviseQuality(this.adviceGate(), this.game.perfReading());
        return advice ? { current: this.quality, advice } : undefined;
      },
      applyQuality: (level) => this.applyQuality(level),
```

첫 화면 갈래:

```ts
    if (!direct) {
      this.game.revealFirst();
      this.game.showMenu();
      if (quick) this.game.onRevealBegin = () => this.beginSavedRace();
      else this.menu.show('title');
    }
    if (this.params.perfCheck === 'auto' && mayAsk(this.adviceGate())) this.game.measurePerformance();
```

메서드:

```ts
  /** 마지막으로 고른 설정(save.last)으로 출발(메뉴의 출발 · 다시 열린 바로 출발). */
  private beginSavedRace(): void {
    const l = this.save.data.last;
    this.game.beginRace({ carId: l.carId, paint: l.paint, trackId: l.trackId, timeOfDay: l.timeOfDay, weather: l.weather, laps: l.laps, opponents: l.opponents });
  }

  private adviceGate(): AdviceGate {
    return {
      menu: this.menuStart,
      perfCheck: this.params.perfCheck,
      urlQuality: this.params.quality !== undefined,
      answered: this.save.data.settings.qualityCheck === 'answered',
      current: this.quality,
    };
  }

  /** 품질을 낮추고 다시 연다(품질은 시작할 때 고정 — 셰이더 재컴파일 방지). 다시 열리면 메뉴 없이 바로 출발. */
  private applyQuality(level: QualityLevel): void {
    this.save.update((d) => {
      d.settings.quality = level;
      d.settings.qualityCheck = 'answered';
    });
    markQuickStart(sessionStore());
    this.menu.hide();
    this.game.coverScene();
    location.reload();
  }
```

**Step 2:** `npm run typecheck`, `npm test`, `npm run test:browser` PASS. `npm run build` 통과.

**Step 3:** 커밋 `feat(앱): 품질 안내·다시 열기 연결`

---

### Task 12: E2E

**Files:** Create `e2e/quality.spec.ts`

```ts
import { expect, test, type Page } from '@playwright/test';

/** 타이틀 → 메인 → 레이스 설정. */
async function toSetup(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.mn-title')).toBeVisible();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '레이스 시작' }).click();
  await expect(page.locator('.mn-head')).toHaveText('레이스 설정');
}

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('apex-overdrive:save')!).settings);

test('느린 PC(흉내): 첫 출발에 품질 안내 → 낮추고 출발하면 다시 열려 낮음으로 바로 달린다', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?perfcheck=slow');
  await toSetup(page);
  await page.getByRole('button', { name: '출발', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '그래픽 품질' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('지금 품질(높음)');
  await dialog.getByRole('button', { name: '낮음으로 낮추고 출발' }).click();
  // 다시 열리면 메뉴 없이 바로 출발 전 시네마틱.
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro', { timeout: 90_000 });
  await expect(page.locator('.mn')).toBeHidden();
  expect(await saved(page)).toMatchObject({ quality: 'low', qualityCheck: 'answered' });
  // 낮음 품질은 MSAA를 쓰지 않는다(실제로 낮음으로 열렸다).
  await expect.poll(() => page.evaluate(() => (window as unknown as { __apex?: { drs?: { msaa: number } } }).__apex?.drs?.msaa)).toBe(0);
  expect(errors).toEqual([]);
});

test('그대로 출발하면 지금 품질로 달리고, 다시 열어도 묻지 않는다', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?perfcheck=slow');
  await toSetup(page);
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await page.getByRole('dialog', { name: '그래픽 품질' }).getByRole('button', { name: '그대로 출발' }).click();
  await expect(page.locator('.mn')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-phase', 'intro');
  expect(await saved(page)).toMatchObject({ quality: 'high', qualityCheck: 'answered' });
  await page.goto('/?perfcheck=slow');
  await toSetup(page);
  await page.getByRole('button', { name: '출발', exact: true }).click();
  await expect(page.locator('.mn')).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
```

**Run:** `npm run build && npx playwright test e2e/quality.spec.ts --project=chromium` (4173에 낡은 preview가 떠 있으면 먼저 끈다 — `reuseExistingServer`). 그다음 `npm run test:e2e` 전체(기존 메뉴 E2E는 `?quality=low`라 안내가 뜨지 않아야 한다).

**커밋** `test(e2e): 품질 안내 흐름 시험 추가`

---

### Task 13: 실측 확인 + 화면 확인

**Files:** 스크래치 스크립트(커밋 안 함)

1. 프로덕션 빌드 + `vite preview`. 스크립트(수직 동기 끔, 1920×1080·배율 1, `?drs=0` 없이 기본)로 메뉴에 10초 머문 뒤 `window.__apex.perf`를 읽는다 → 이 맥에서 `source: 'gpu'`, `frameMs` 7~9ms(높음)이고 출발해도 안내가 **뜨지 않아야** 한다.
2. 진짜 느린 상황 만들기(흉내 아님): 2560×1440·`deviceScaleFactor: 1.5`·`?drs=0`(3840×2160 렌더, 예상 메뉴 GPU 25ms 이상) → `__apex.perf.frameMs`가 크게 나오고 출발 시 안내가 **떠야** 한다(권하는 단계 기록).
3. 사파리 경로: WebKit으로 같은 1번 → `source: 'interval'`, 안내 없음.
4. 수직 동기를 켠 보통 크롬(이 맥)에서 메뉴 `__apex.perf.frameMs`를 기록 — GPU가 놀 때 클럭이 내려가 값이 부풀면(12ms 넘게) 빠른 PC에도 묻게 되므로, 그러면 하위 사분위수 사용이나 기준 재측정을 검토.
5. 안내 창 스크린샷: 1920×1080·1280×720, 해안 노을 배경. `.k-title` 크기·줄바꿈·가림막 대비를 직접 본다. 고칠 것은 `quality.css`에서 고치고 커밋 `style(메뉴): 품질 안내 창 다듬기`.
6. 결과(측정값·스크린샷)를 사용자에게 보여 준다.

---

### Task 14: 문서

**Files:** `CLAUDE.md`(URL 파라미터 표에 `perfcheck` 줄, 구조의 `src/app` 줄에 `perfProbe·qualityAdvice·quickStart`), `docs/STATUS.md`(3절에 새 소절·4절 할 일·5절 검증 수치), 설계 문서 맨 위 「현재 상태」.

`perfcheck` 줄: `| perfcheck | 0·slow | 출발 전 품질 안내: 0이면 끔, slow면 재지 않고 느린 PC로 친다(E2E). 주소에 quality가 있거나 메뉴를 건너뛰면 원래 묻지 않는다(src/app/qualityAdvice.ts) |`

커밋 `docs: 저사양 품질 안내 기록`

**A 끝 점검:** `npm test`·`npm run test:browser`·`npm run test:slow`·`npm run test:e2e`·`npm run typecheck`·`npm run build` 전부 → `verification-before-completion`.

---

## B. 화면이 같은 최적화

### Task 15: 패스별 GPU 시간(개발 전용)

**Files:** Modify `src/render/core/pipeline.ts`, `src/app/Game.ts`, `src/app/DebugOverlay.ts`(+ 시험)

1. `RenderPipeline.attachProfiler(timer: GpuTimer)`: 합성기의 각 패스 `render`를 감싸 `timer.segment(pass.name)`, `renderer.shadowMap.render`를 감싸 `segment('shadow')` 뒤 원래 구간(`timer.segmentLabel`)으로 돌아간다. 겹치는 쿼리가 없게 구간을 이어 붙이는 방식(Task 1)이라 가능하다.
2. Game: `import.meta.env.DEV && params.debug`(또는 F3을 켰을 때)만 타이머를 만들어 붙인다. 측정용 타이머가 이미 있으면 그 인스턴스를 같이 쓴다(컨텍스트당 GpuTimer 하나). 레이스·메뉴 프레임 렌더를 `beginFrame()` … `segment('probe')`(반사 프로브) … `endFrame()`으로 감싼다. 끝난 프레임을 60프레임 평균해 `DebugOverlay`에 한 줄씩(이름 · ms), `window.__apex.gpu`에도 적는다. 배포 빌드에는 들어가지 않는다(`import.meta.env.DEV` 분기).
3. `DebugOverlay.setGpu(parts)` 단위 시험: 큰 순서로 줄, 합계 줄.
4. 커밋 `feat(디버그): 패스별 GPU 시간 표시 추가`

### Task 16: 측정·비교 스크립트

**Files:** Create `scripts/perf/profile.mjs`, `scripts/perf/shots.mjs`(첫 줄 주석에 하는 일·실행법)

- `profile.mjs`: dev 서버(5173)에서 해안 노을 맑음·도심 밤 비 × 높음·중간·낮음, 1920×1080·배율 1, `?debug=1&drs=0&autopilot=1&cine=0&ai=7`, 6초 뒤 8초 동안 `__apex.gpu` 평균 → 표로 출력.
- `shots.mjs`: 고정 장면 스크린샷 + 비교(sharp로 픽셀 차 평균·최대, 차이 지도 PNG). 시간 고정은 Playwright `page.clock`(rAF·performance.now 가짜 시계)으로 같은 프레임 수를 돌린 뒤 찍는다. **먼저 같은 코드로 두 번 찍어 잡음 바닥이 평균 0.05/255 이하인지 확인** — 아니면 고정 방법부터 고친다.
- 커밋 `chore(성능): 측정·화면 비교 스크립트 추가`

### Task 17: 측정 결과 보고(사용자 확인 지점)

- `profile.mjs` 결과를 설계 문서 3절에 표로 남기고, 큰 순서로 후보(설계 3-2절 ①~④, 새로 보이는 것 포함)의 순서를 정해 사용자에게 보여 준다.
- 각 후보의 세부 계획(파일·시험·코드)은 측정 결과를 보고 이 문서에 Task 18~로 덧붙인다. 모든 후보는 설계 3-3절 합격 기준(화면 차이 평균 0.5/255 미만·차이 지도 확인 + 해당 패스 GPU 시간 감소)을 통과해야 들어간다. 못 넘으면 버리고 기록한다.

---

## 실행 메모

- TDD: Task 1~9는 시험 먼저. Task 10·11은 연결이라 E2E(12)·실측(13)이 지킨다.
- 브라우저 시험은 파일 순서대로 돈다(GPU 경합). 화면 시험은 그 파일만 먼저 돌려 본다.
- 배포는 사용자 승인 후. 병합은 메인 체크아웃에서(사용자 확인 후).
