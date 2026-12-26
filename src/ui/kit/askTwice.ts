/** 한 번 누른 확인이 저절로 풀리는 시간. */
export const CONFIRM_MS = 3000;
/** 누르려던 것이 방금 바뀌었거나 방금 처음 눌렀을 때 다음 누름을 듣지 않는 시간: 연타가 다음 뜻으로 이어지지 않게. */
export const DEAF_MS = 500;

/**
 * 두 번 눌러야 하는 Esc(레이스 포기 · 타이틀의 게임 종료 — 대기실의 「나가기」와 같은 시간): 첫 번은 묻기만 하고, 3초 안의 다음 번이 그 일이다.
 * 마지막 누름부터 0.5초가 지나야 다음 것을 듣는다 — 놀라서 연달아 누른 것이 읽기도 전에 그 일이 되지 않게. now는 화면의 시계(ms).
 */
export class AskTwice {
  private at: number | undefined;
  /** 마지막으로 누른 때. */
  private last = -Infinity;

  /** 눌렀다. 하기로 정해졌으면 true. */
  press(now: number): boolean {
    const quick = now < this.last + DEAF_MS;
    this.last = now;
    if (this.left(now) === undefined) {
      this.at = now;
      return false;
    }
    if (quick) return false;
    this.at = undefined;
    return true;
  }

  /** 묻는 동안 남은 시간의 몫(1 → 0). 묻고 있지 않으면 undefined. */
  left(now: number): number | undefined {
    const left = this.at === undefined ? 0 : 1 - (now - this.at) / CONFIRM_MS;
    return left > 0 ? left : undefined;
  }

  cancel(): void {
    this.at = undefined;
  }
}
