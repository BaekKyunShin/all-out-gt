/** 마지막 글쇠 뒤로 이만큼(ms) 쉬면 다 친 것이다. */
const QUIET_MS = 1000;

/**
 * 대기실에서 채팅을 치던 중에 출발하면 글 칸이 사라져, 이어 치는 글이 레이스 키(C 시점 · R 복귀 · F 전체 화면 · Esc 포기 …)로 읽힌다. 다 칠 때까지 삼킨다.
 * 방향키를 누르면 출발을 알아챈 것이라 거기서부터는 모두 레이스의 것이다. 다른 키 듣기보다 먼저 걸어야 한다(창의 캡처 단계).
 */
export class StrayKeys {
  private until = -Infinity;

  /** 글을 치던 중에 출발했다. now = 이벤트의 시계(performance.now). */
  arm(now: number): void {
    this.until = now + QUIET_MS;
  }

  listen(win: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>): () => void {
    const onKey = (ev: Event): void => {
      const e = ev as KeyboardEvent;
      if (e.timeStamp > this.until || e.metaKey || e.ctrlKey || e.code.startsWith('Shift')) return;
      if (e.code.startsWith('Arrow')) return void (this.until = -Infinity);
      if (!e.repeat) this.until = e.timeStamp + QUIET_MS;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    win.addEventListener('keydown', onKey, { capture: true });
    return () => win.removeEventListener('keydown', onKey, { capture: true });
  }
}
