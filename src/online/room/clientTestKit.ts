import type { RoomSocket } from './client';
import type { ClientMsg, ServerMsg } from './protocol';

/** 방 클라이언트와 그것을 쥐는 쪽(RoomLink)의 시험 도구(시험에서만 가져온다): 가짜 소켓과 손으로 미는 시계. 진짜 시간은 기다리지 않는다. */

export class FakeSocket implements RoomSocket {
  readonly url: URL;
  binaryType = 'blob';
  bufferedAmount = 0;
  readyState = 0;
  readonly sent: (string | Uint8Array)[] = [];
  closed = false;
  private readonly listeners: Record<string, ((e: never) => void)[]> = {};

  constructor(url: string) {
    this.url = new URL(url);
  }
  addEventListener(type: string, fn: (e: never) => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = 2;
  }

  // ── 방 쪽에서 하는 일 ──
  private fire(type: string, e: object): void {
    for (const fn of this.listeners[type] ?? []) fn(e as never);
  }
  text(data: string): void {
    this.fire('message', { data });
  }
  say(msg: ServerMsg): void {
    this.text(JSON.stringify(msg));
  }
  bytes(data: Uint8Array): void {
    this.fire('message', { data: data.slice().buffer });
  }
  /** 닫힌다(코드 없음 = 인터넷이 끊김). */
  shut(code = 1006): void {
    this.readyState = 3;
    this.fire('error', {});
    this.fire('close', { code });
  }
  /** 받은 글자 메시지 가운데 핑과 시각 묻기를 뺀 것. */
  get said(): ClientMsg[] {
    return this.all.filter((m) => m.t !== 'time');
  }
  get all(): ClientMsg[] {
    return this.sent.filter((s) => typeof s === 'string' && s !== 'p').map((s) => JSON.parse(s as string) as ClientMsg);
  }
  get pings(): number {
    return this.sent.filter((s) => s === 'p').length;
  }
}

/** 약속(입장권 받기)이 풀릴 틈. */
export const settle = async (): Promise<void> => {
  for (let k = 0; k < 8; k++) await null;
};

export class FakeClock {
  private at: number;
  private readonly timers = new Set<{ at: number; fn: () => void }>();

  constructor(at = 1000) {
    this.at = at;
  }
  readonly now = (): number => this.at;
  readonly later = (fn: () => void, ms: number): (() => void) => {
    const timer = { at: this.at + ms, fn };
    this.timers.add(timer);
    return () => void this.timers.delete(timer);
  };
  /** 걸려 있는 타이머의 수. */
  get waiting(): number {
    return this.timers.size;
  }
  /** 시간을 민다(그사이 타이머는 제때 돈다). */
  async pass(ms: number): Promise<void> {
    const end = this.at + ms;
    for (;;) {
      const next = [...this.timers].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.at = Math.max(this.at, next.at);
      this.timers.delete(next);
      next.fn();
      await settle();
    }
    this.at = end;
  }
  /** 시간은 가는데 타이머가 돌지 않는다(가린 탭 · 잠든 노트북). */
  stall(ms: number): void {
    this.at += ms;
  }
}
