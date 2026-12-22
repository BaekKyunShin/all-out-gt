import { CONFIRM_MS } from '../../ui/online/roomModel';
import { DEAF_MS } from '../../ui/online/roomPress';

/**
 * 레이스 포기를 되묻는다(대기실의 「나가기」와 같은 시간): 첫 Esc는 묻기만 하고, 3초 안의 다음 Esc가 포기다.
 * 마지막 누름부터 0.5초가 지나야 다음 것을 듣는다 — 놀라서 연달아 누른 것이 읽기도 전에 포기가 되지 않게. now는 화면의 시계(ms).
 */
export class QuitAsk {
  private at: number | undefined;
  /** 마지막으로 누른 때. */
  private last = -Infinity;

  /** Esc를 눌렀다. 포기가 정해졌으면 true. */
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
