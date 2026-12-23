/** 박자(ms): 평소 자세를 보내는 간격(초당 10번)만큼. 가린 탭에서는 0.14초쯤으로 밀린다(scripts/room/hidden-tab.mjs). */
export const HIDDEN_BEAT_MS = 100;

/**
 * 전용 Worker의 타이머. 가린 탭에서 그리기 고리는 멈추고 페이지의 타이머는 1초에 한 번으로 묶이지만 이것은 묶이지 않는다.
 * 페이지의 타이머도 함께 돌린다: Worker가 막힌 PC(확장 프로그램 · 회사 정책)에서도 판이 멎지는 않는다. 겹쳐 울려도 판은 방 시계만큼만 간다.
 */
function workerTimer(ring: () => void, ms: number): () => void {
  const page = setInterval(ring, ms);
  const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: 'text/javascript' }));
  let worker: Worker | undefined;
  try {
    worker = new Worker(url);
    worker.onmessage = ring;
  } catch {
    // 막혔다: 페이지의 타이머만 남는다
  }
  return () => {
    clearInterval(page);
    worker?.terminate();
    URL.revokeObjectURL(url);
  };
}

/**
 * 창을 가린 동안 친구 방의 판을 잇는 박자(그리기 고리 대신). 없으면 내 차가 친구들 화면에서 옅어졌다가, 돌아온 순간 밀린 거리만큼 건너뛴다.
 */
export class HiddenBeat {
  private readonly beat: () => void;
  private readonly start: (ring: () => void, ms: number) => () => void;
  private stop: (() => void) | undefined;

  constructor(beat: () => void, start = workerTimer) {
    this.beat = beat;
    this.start = start;
  }

  run(on: boolean): void {
    if (on === (this.stop !== undefined)) return;
    if (!on) {
      this.stop!();
      this.stop = undefined;
      return;
    }
    // 멈춘 뒤에도 이미 보낸 박자가 닿는다: 지금 도는 타이머의 것만 듣는다
    const stop = this.start(() => {
      if (this.stop === stop) this.beat();
    }, HIDDEN_BEAT_MS);
    this.stop = stop;
  }
}
