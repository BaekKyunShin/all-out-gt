/**
 * 해상도 자동 조절(DRS) 제어기: 프레임 간격(rAF, ms)만 보고 단계(0 = 가장 선명, 클수록 싸다)를 고른다.
 * 그래픽·시계와 무관한 순수 로직이라 시험으로 고정한다(시간은 넣어 준 간격을 더해 센다).
 *
 * - 느리면 빨리 내린다: 최근 0.5초 프레임 간격의 중앙값이 18ms 이상(30fps 근처면 두 단계).
 *   조금씩 계속 끊기는 것(최근 1.5~3초에서 18ms 이상 프레임이 3% 이상이고 0.5초 조각 셋 이상에 퍼짐 — 60Hz면 약 58fps 밑)도 내린다.
 *   빠른 화면(90Hz 이상)에서는 평균도 17ms를 넘어야 한다: 평균 90fps로 달려도 25ms짜리가 가끔 섞인다. 그것으로 내리면 곧 여유가 보여 다시 올리고,
 *   2~3초마다 오르내린다(2026-12-27, 120Hz 맥의 크롬 · 파이어폭스). 느린 화면(60 · 75Hz)은 한 번 놓치면 27~33ms라 평균과 상관없이 내린다.
 *   한 번 몰린 끊김(0.5초 이하)은 조각 둘에만 걸려 무시된다.
 * - 여유가 있으면 천천히 올린다: 최근 3초 평균이 13.5ms 미만(빠른 화면에서만 보인다).
 *   목표는 화면 주사율과 무관하게 60fps다: 120Hz에서 60fps를 넘기만 하면 그대로 둔다.
 *   올렸다가 10초를 못 버티고 내려온 단계는 여유가 보여도 아래의 대기 시간만큼 기다린다: 내리면 100fps, 올리면 50fps인 단계 사이를 몇 초마다 오가지 않게.
 * - 느린 화면은 화면 주기에 묶여 여유가 간격에 드러나지 않는다: 3초 동안 끊김이 한 번 이하로 매끄러우면(바꾼 지 10초 이상) 한 단계 올려 보고,
 *   끊긴 프레임이 두 번 나오면 바로(0.3초 남짓) 되돌린다. 어떤 단계에서 내려올 때마다(시험 실패든, 장면이 무거워져서든)
 *   그 단계로 다시 올려 보기까지 기다리는 시간을 두 배씩(최대 96초) 늘린다: 들쭉날쭉한 장면에서 오르내림이 잦지 않게.
 * - 바꾼 직후·탭 전환·로딩(250ms 이상 간격)은 잠깐 보지 않고 창을 비운다. 한 프레임이 평균을 과하게 끌지 않게 50ms로 자른다.
 * - 받는 중(loading — 메뉴에서 차 · 하늘을 받아 짓고 올리는 동안)에는 계속 느린 것(짧은 창 중앙값)만 본다. 한 장씩 튀는 것은 받느라 그런 것이지
 *   PC가 느린 것이 아니다 — 세면 빠른 PC도 첫 레이스를 몇 단계 흐리게 시작한다(60Hz 화면은 한 단계를 되찾는 데 10~20초).
 */

export interface DrsTuning {
  /** 짧은 창 중앙값이 이 이상이면 내린다(ms). */
  slowMs: number;
  /** 짧은 창 중앙값이 이 이상이면(30fps 근처) 두 단계 내린다(ms). */
  heavyMs: number;
  /** 짧은 창 길이(초). */
  shortWindow: number;
  /** 올려 본 단계를 지켜볼 때: 짧은 창 평균이 이 이상이면(0.5초에 두 번 이상 끊김) 되돌린다(ms). */
  sustainedMs: number;
  /** 조금씩 계속 끊기는 것을 보는 창(초). 짧은 창 조각 slowChunks개만큼 쌓이면 보기 시작한다. */
  longWindow: number;
  /** 긴 창에서 느린 프레임(slowMs 이상) 비율이 이 이상이면 내린다(0.03 ≈ 58fps 밑). */
  slowShare: number;
  /** 느린 프레임이 걸친 짧은 창 조각이 이만큼 이상이어야 한다(한 번 몰린 끊김은 무시). */
  slowChunks: number;
  /** 올림 창 평균이 이 미만이면 올린다(ms). */
  fastMs: number;
  /** 올림 창 길이(초). */
  upWindow: number;
  /** 시작 직후 보지 않는 시간(초): 첫 셰이더 컴파일·텍스처 올리기. */
  warmup: number;
  /** 바꾼 직후·긴 간격 뒤 보지 않는 시간(초): 렌더 타깃 재할당·파이프라인이 비워지는 동안. */
  settle: number;
  /** 이 이상 긴 간격은 탭 전환·로딩으로 보고 창을 비운다(ms). */
  gapMs: number;
  /** 한 프레임 간격 상한(ms): 가끔 튀는 프레임이 평균을 과하게 끌지 않게. */
  clampMs: number;
  /** 빠른 화면에서 60Hz에 묶였다고 보는 짧은 프레임(10번째 백분위수) 하한(ms). */
  cappedMs: number;
  /** 짧은 프레임이 이보다 짧은 적이 있으면 빠른 화면이다(ms — 75Hz 13.3과 90Hz 11.1 사이). */
  fastBeatMs: number;
  /** 매끄러움: 평균 상한(ms). 이 안이면 60fps를 지키는 것이라 올려 볼 수 있고, 빠른 화면이면 가끔 끊겨도 내리지 않는다. */
  smoothMs: number;
  /** 바꾼 뒤 이만큼 지나야 올려 본다(초, 그 단계에서 내려올 때마다 두 배). */
  probeAfter: number;
  /** 올려 본 직후 보지 않는 시간(초): 짧게 두어 버티지 못하면 빨리 되돌린다. */
  probeSettle: number;
  /** 올려 본 뒤 이 시간 동안 느려지면 실패(초, 쉬는 시간 뒤부터). */
  probeWatch: number;
  /** 올려 보기를 기다리는 시간의 상한(초). */
  probeBackoffMax: number;
}

export const DEFAULT_DRS_TUNING: DrsTuning = {
  slowMs: 18,
  heavyMs: 28,
  shortWindow: 0.5,
  sustainedMs: 17.5,
  longWindow: 3,
  slowShare: 0.03,
  slowChunks: 3,
  fastMs: 13.5,
  upWindow: 3,
  warmup: 1,
  settle: 0.3,
  gapMs: 250,
  clampMs: 50,
  cappedMs: 15,
  fastBeatMs: 12,
  smoothMs: 17,
  // 올려 보기는 실패하면 잠깐 끊긴다: 너무 잦지 않게(그 단계에서 내려올 때마다 두 배).
  probeAfter: 10,
  probeSettle: 0.1,
  probeWatch: 2,
  probeBackoffMax: 96,
};

/** 정렬된 값의 가까운 순위 분위수(p: 0~1). */
export function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)));
  return sorted[i]!;
}

export class DynamicResolution {
  readonly tuning: DrsTuning;
  private count: number;
  private lv = 0;
  /** 넣어 준 간격을 더한 시각(초). */
  private now = 0;
  /** 남은 무시 시간(초). */
  private quiet: number;
  private lastChange = 0;
  /** 프레임이 끝난 시각(초)·간격(ms, 상한 적용). 앞쪽은 head부터 유효. */
  private readonly ends: number[] = [];
  private readonly ms: number[] = [];
  private head = 0;
  /** 지금 올려 보는 중인 단계(실패하면 되돌릴 곳은 이보다 하나 아래), 아니면 −1. */
  private probing = -1;
  private probeAt = 0;
  /** 직전 프레임이 받는 중이었나. */
  private loading = false;
  /** 요즘 본 가장 짧은 박자(창의 10번째 백분위수, ms): 화면 주기의 어림. 1초에 1%씩 잊는다 — 창을 느린 모니터로 옮기면 1분 안에 그 화면을 따른다. */
  private beat = Infinity;
  /** 단계별: 그 단계로 올려 보기까지 기다릴 시간(초). */
  private backoff: number[];
  /** 단계별: 올라갔다가 곧 내려왔는가(여유가 보여도 backoff만큼 기다린다). */
  private slipped: boolean[];
  /** 마지막으로 바꾼 것이 올린 것이었나. */
  private raised = false;
  private readonly scratch: number[] = [];

  constructor(levels: number, tuning: Partial<DrsTuning> = {}) {
    this.tuning = { ...DEFAULT_DRS_TUNING, ...tuning };
    this.count = Math.max(1, Math.floor(levels));
    this.quiet = this.tuning.warmup;
    this.backoff = Array.from({ length: this.count }, () => this.tuning.probeAfter);
    this.slipped = Array.from({ length: this.count }, () => false);
  }

  /** 지금 단계(0 = 가장 선명). */
  get level(): number {
    return this.lv;
  }

  get levels(): number {
    return this.count;
  }

  /** 올려 본 단계를 지켜보는 중인지(디버그 표시용). */
  get testing(): boolean {
    return this.probing >= 0;
  }

  /** 화면 주기가 60fps보다 넉넉히 짧은가(90Hz 이상): 한 번 놓쳐도 60fps에 가깝고, 여유가 간격에 보인다. */
  private get fastScreen(): boolean {
    return this.beat < this.tuning.fastBeatMs;
  }

  /** 단계 수가 바뀜(화면 배율이 바뀜): 지금 단계를 범위 안으로 당긴다. */
  setLevels(levels: number): void {
    const n = Math.max(1, Math.floor(levels));
    if (n === this.count) return;
    this.count = n;
    this.lv = Math.min(this.lv, n - 1);
    this.backoff = Array.from({ length: n }, (_, i) => this.backoff[i] ?? this.tuning.probeAfter);
    this.slipped = Array.from({ length: n }, (_, i) => this.slipped[i] ?? false);
    this.probing = -1;
    this.restart(this.tuning.settle);
  }

  /** 알려진 끊김(장면 바꿈·로딩) 뒤: 창을 비우고 잠시 보지 않는다. 올려 보던 중이면 판정 없이 그만둔다. */
  reset(): void {
    this.probing = -1;
    this.restart(this.tuning.settle);
  }

  /** 다른 장면으로 간다(서킷 · 시간대 · 날씨): 어느 단계가 버티지 못했는지 잊는다. 무거운 서킷에서 실패한 만큼 가벼운 서킷에서 흐린 채 기다리지 않게. */
  forget(): void {
    this.backoff.fill(this.tuning.probeAfter);
    this.slipped.fill(false);
    this.reset();
  }

  /** 한 프레임 간격(ms)을 넣는다(loading = 받는 중인 프레임). 단계가 바뀌면 true. */
  sample(intervalMs: number, loading = false): boolean {
    const t = this.tuning;
    if (this.count <= 1) return false;
    if (loading !== this.loading) {
      // 받는 동안의 끊김을 그 뒤의 창에 남기지 않는다. 올려 보던 중이면 판정 없이 그만둔다.
      this.loading = loading;
      this.reset();
    }
    if (!(intervalMs > 0) || intervalMs >= t.gapMs) {
      // 탭 전환·로딩: 그 앞뒤를 한 창으로 잇지 않는다.
      this.restart(t.settle);
      return false;
    }
    this.now += intervalMs / 1000;
    if (this.quiet > 0) {
      this.quiet -= intervalMs / 1000;
      return false;
    }
    this.push(this.now, Math.min(intervalMs, t.clampMs));
    this.beat *= 1 + intervalMs * 1e-5;

    const drop = this.lv < this.count - 1 ? this.dropBy() : 0;
    if (drop > 0) return this.change(drop);
    if (loading) return false;
    if (this.lv > 0) {
      const rise = this.riseKind();
      if (rise !== 'none') return this.change(-1, rise === 'probe');
    }
    // 올려 본 단계를 끝까지 버텼다: 지켜보기를 마친다.
    if (this.probing >= 0 && this.now - this.probeAt >= t.probeWatch) this.probing = -1;
    return false;
  }

  /** 내릴 단계 수(0이면 그대로). */
  private dropBy(): number {
    const t = this.tuning;
    // 올려 본 단계: 끊긴 프레임이 두 번 나오면 바로 되돌린다(창이 차기를 기다리지 않는다).
    if (this.probing >= 0 && this.slowCount([this.head, this.ends.length]) >= 2) return 1;
    const short = this.window(t.shortWindow);
    if (short) {
      const med = quantile(this.sorted(short), 0.5);
      if (med >= t.slowMs) return this.probing >= 0 || med < t.heavyMs ? 1 : 2;
      // 올려 본 단계는 더 엄하게: 짧은 창 평균만 넘어도 되돌린다.
      if (this.probing >= 0 && this.mean(short) >= t.sustainedMs) return 1;
    }
    if (this.loading) return 0;
    // 조금씩 계속 끊김: 최근(1.5~3초) 느린 프레임 비율이 3% 이상이고 0.5초 조각 셋 이상에 걸쳐 있다. 빠른 화면이면 평균도 60fps에 못 미쳐야 한다.
    const span = Math.min(t.longWindow, this.coverage());
    if (span >= t.slowChunks * t.shortWindow - 1e-6) {
      const [a, b] = this.range(this.now - span, this.now);
      let slow = 0;
      let chunks = 0;
      let lastChunk = -1;
      for (let i = a; i < b; i++) {
        if (this.ms[i]! < t.slowMs) continue;
        slow++;
        const c = Math.floor((this.now - this.ends[i]!) / t.shortWindow);
        if (c !== lastChunk) {
          chunks++;
          lastChunk = c;
        }
      }
      if (b > a && slow / (b - a) >= t.slowShare && chunks >= t.slowChunks && (!this.fastScreen || this.mean([a, b]) > t.smoothMs)) return 1;
    }
    return 0;
  }

  /** 지금 창에 쌓인 시간(초). */
  private coverage(): number {
    if (this.head >= this.ends.length) return 0;
    return this.now - (this.ends[this.head]! - this.ms[this.head]! / 1000);
  }

  /** 구간에서 느린 프레임(slowMs 이상) 수. */
  private slowCount([a, b]: [number, number]): number {
    let n = 0;
    for (let i = a; i < b; i++) if (this.ms[i]! >= this.tuning.slowMs) n++;
    return n;
  }

  private riseKind(): 'none' | 'headroom' | 'probe' {
    const t = this.tuning;
    const w = this.window(t.upWindow);
    if (!w) return 'none';
    const sorted = this.sorted(w);
    const mean = this.mean(w);
    const p95 = quantile(sorted, 0.95);
    const rested = this.now - this.lastChange >= this.backoff[this.lv - 1]!;
    // 여유가 간격에 보인다(빠른 화면). 방금 버티지 못한 단계면 쉬었다가.
    if (this.fastScreen && mean < t.fastMs && p95 < t.slowMs && (rested || !this.slipped[this.lv - 1])) return 'headroom';
    // 화면 주기나 60Hz에 묶여 여유가 안 보인다: 3초 동안 끊김이 한 번 이하로 매끄럽고 오래 머물렀으면 한 단계 올려 본다.
    const capped = !this.fastScreen || quantile(sorted, 0.1) >= t.cappedMs;
    const smooth = mean <= t.smoothMs && this.slowCount(w) <= 1;
    if (capped && smooth && rested) return 'probe';
    return 'none';
  }

  private change(delta: number, probe = false): boolean {
    const t = this.tuning;
    const from = this.lv;
    this.lv = Math.min(this.count - 1, Math.max(0, from + delta));
    if (delta > 0) {
      // 이 단계는 (시험이든 장면이 무거워져서든) 버티지 못했다: 다음에 올려 보기는 두 배 늦게.
      this.backoff[from] = Math.min(t.probeBackoffMax, this.backoff[from]! * 2);
      this.slipped[from] = this.raised && this.now - this.lastChange < t.probeAfter;
    }
    this.raised = delta < 0;
    this.probing = probe ? this.lv : -1;
    const quiet = probe ? t.probeSettle : t.settle;
    this.probeAt = this.now + quiet;
    this.lastChange = this.now;
    this.restart(quiet);
    return this.lv !== from;
  }

  private restart(quiet: number): void {
    this.ends.length = 0;
    this.ms.length = 0;
    this.head = 0;
    this.quiet = Math.max(this.quiet, quiet);
  }

  private push(end: number, ms: number): void {
    this.ends.push(end);
    this.ms.push(ms);
    // 가장 긴 창보다 오래된 것은 버린다(가끔 앞을 잘라 배열이 끝없이 크지 않게).
    const keep = end - Math.max(this.tuning.longWindow, this.tuning.upWindow) - 0.1;
    while (this.head < this.ends.length && this.ends[this.head]! < keep) this.head++;
    if (this.head > 512) {
      this.ends.splice(0, this.head);
      this.ms.splice(0, this.head);
      this.head = 0;
    }
  }

  /** 최근 seconds초를 다 덮을 만큼 쌓였으면 그 구간(시작·끝 색인), 아니면 null. */
  private window(seconds: number): [number, number] | null {
    if (this.head >= this.ends.length) return null;
    const covered = this.ends[this.head]! - this.ms[this.head]! / 1000;
    if (covered > this.now - seconds + 1e-6) return null;
    return this.range(this.now - seconds, this.now);
  }

  /** (from, to] 사이에 끝난 프레임들의 색인 구간. */
  private range(from: number, to: number): [number, number] {
    let a = this.head;
    while (a < this.ends.length && this.ends[a]! <= from + 1e-9) a++;
    let b = a;
    while (b < this.ends.length && this.ends[b]! <= to + 1e-9) b++;
    return [a, b];
  }

  private mean([a, b]: [number, number]): number {
    if (b <= a) return 0;
    let s = 0;
    for (let i = a; i < b; i++) s += this.ms[i]!;
    return s / (b - a);
  }

  /** 구간의 간격을 짧은 것부터(본 김에 화면의 박자도 잰다). */
  private sorted([a, b]: [number, number]): number[] {
    const s = this.scratch;
    s.length = 0;
    for (let i = a; i < b; i++) s.push(this.ms[i]!);
    s.sort((x, y) => x - y);
    if (s.length) this.beat = Math.min(this.beat, quantile(s, 0.1));
    return s;
  }
}
