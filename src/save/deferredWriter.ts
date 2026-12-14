type Listening = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

/**
 * 주행 중(카운트다운·경주) 저장소 쓰기를 미룬다(설계 9-2 — localStorage 쓰기는 메인 스레드를 막는다). 키마다 마지막 일만 남겨,
 * 주행 중이 아니면 바로, 주행 중이면 flush(주행이 끝날 때 Game · 페이지를 떠날 때 listen) 때 키마다 한 번씩 한다.
 * 일은 저장소 실패(용량·차단)를 스스로 다룬다(GhostStore.write처럼 — 메모리에만 둔다). 그래도 던지면 그 일만 버리고 남은 키는 마저 쓴다 —
 * console.error로 남기고 부른 쪽(주행 끝·페이지 떠나기)으로는 던지지 않는다.
 */
export class DeferredWriter {
  private readonly holding: () => boolean;
  /** 키 → 아직 하지 않은 마지막 일(넣은 차례). */
  private readonly jobs = new Map<string, () => void>();

  /** holding: 지금 미뤄야 하나(주행 중). */
  constructor(holding: () => boolean) {
    this.holding = holding;
  }

  /** 그 키의 앞선 일을 이 일로 바꾼다. 주행 중이 아니면 밀려 있던 일과 함께 바로 한다. */
  write(key: string, job: () => void): void {
    this.jobs.delete(key);
    this.jobs.set(key, job);
    if (!this.holding()) this.flush();
  }

  /** 밀려 있는 일을 키마다 한 번씩 지금 한다(주행 중이어도). */
  flush(): void {
    const jobs = [...this.jobs];
    this.jobs.clear();
    for (const [key, job] of jobs) {
      try {
        job();
      } catch (e) {
        console.error('미뤄 둔 저장소 쓰기 실패', key, e);
      }
    }
  }

  /** 탭이 숨겨지거나(visibilitychange hidden) 페이지를 떠나면(pagehide) flush. 돌려주는 함수로 끊는다. */
  listen(doc: Listening & { readonly visibilityState: string }, win: Listening): () => void {
    const onVisibility = (): void => {
      if (doc.visibilityState === 'hidden') this.flush();
    };
    const onPageHide = (): void => this.flush();
    doc.addEventListener('visibilitychange', onVisibility);
    win.addEventListener('pagehide', onPageHide);
    return () => {
      doc.removeEventListener('visibilitychange', onVisibility);
      win.removeEventListener('pagehide', onPageHide);
    };
  }
}
