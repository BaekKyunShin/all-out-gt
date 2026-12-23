/** three의 셰이더 프로그램(renderer.info.programs). isReady는 형 정의에 없다. */
interface Program {
  getUniforms(): unknown;
  isReady?(): boolean;
}

/**
 * 셰이더를 처음 쓰는 프레임에 three가 그래픽 카드에 되묻는데, 그 답은 밀린 프레임을 다 그린 뒤에야 온다: 미리 컴파일해 두었어도 50ms쯤 멈춘다.
 * 멈춰도 티가 나지 않는 때에 한꺼번에 물어 둔다 — 여럿을 이어 물으면 기다림은 한 번이다.
 */
export class FirstUse {
  private readonly used = new WeakSet<Program>();

  /** 아직 써 보지 않은 것이 있다. */
  waiting(programs: readonly Program[]): boolean {
    return programs.some((p) => !this.used.has(p));
  }

  run(programs: readonly Program[]): void {
    for (const p of programs) {
      if (this.used.has(p) || p.isReady?.() === false) continue;
      this.used.add(p);
      p.getUniforms();
    }
  }
}
