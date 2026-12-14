/**
 * 화면 이력: 뒤로 가기가 "온 화면"으로 돌아가게 한다. 화면 이름과, 떠날 때 적어 둔 것(포커스 자리)을 쌓는다.
 *
 * 같은 화면은 한 번만 남긴다. 차고 ↔ 레이스 설정처럼 서로 오가는 화면을 되풀이해도 이력이 자라지 않고,
 * 뒤로 가면 언제나 바로 앞에 있던 화면이며, 같은 화면을 두 번 만나지 않는다.
 * 언제 비우는지(메인·타이틀 도착, 레이스 시작)는 메뉴가 정한다.
 */

export interface Visit<S, M> {
  screen: S;
  /** 그 화면을 떠날 때 적어 둔 것(돌아왔을 때 포커스를 둘 자리). */
  memo: M;
}

export class ScreenHistory<S, M> {
  private stack: Visit<S, M>[] = [];

  /** 돌아갈 화면의 수. */
  get depth(): number {
    return this.stack.length;
  }

  /** from을 떠나 to로 간다. to와 from의 옛 자리는 지우고 from을 맨 위에 올린다. */
  leave(from: Visit<S, M>, to: S): void {
    if (from.screen === to) return;
    this.stack = this.stack.filter((v) => v.screen !== to && v.screen !== from.screen);
    this.stack.push(from);
  }

  /** 그 화면을 이력에서 뺀다(없으면 아무 일도 없다). */
  forget(screen: S): void {
    this.stack = this.stack.filter((v) => v.screen !== screen);
  }

  /** 뒤로: 바로 앞 화면을 꺼낸다. 없으면 undefined. */
  back(): Visit<S, M> | undefined {
    return this.stack.pop();
  }

  clear(): void {
    this.stack = [];
  }
}
