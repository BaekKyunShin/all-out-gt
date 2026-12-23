import type { RoomSocket } from './client';
import type { ClientMsg, ServerMsg } from './protocol';
import type { HostSocket } from './roomHost';
import type { Conn } from './state';

/** 방 클라이언트와 그것을 쥐는 쪽(RoomLink)의 시험 도구(시험에서만 가져온다): 가짜 소켓, 진짜 방에 잇는 줄, 손으로 미는 시계. 진짜 시간은 기다리지 않는다. */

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

/** 진짜 방 운전기(RoomHost)에 잇는 줄. 가는 말(up) · 오는 말(down) · 이쪽에서 닫힘(gone)이 언제 닿을지는 시험이 정한다. */
export class HostWire implements RoomSocket {
  binaryType = 'blob';
  bufferedAmount = 0;
  readyState = 0;
  code: number | null = null;
  readonly host: HostSocket;
  private readonly listeners: Record<string, ((e: never) => void)[]> = {};
  private readonly up: (data: string | Uint8Array) => void;
  private readonly gone: () => void;

  constructor(up: (data: string | Uint8Array) => void, down: (fn: () => void) => void, gone: () => void = () => {}) {
    this.up = up;
    this.gone = gone;
    let held: Conn | null = null;
    this.host = {
      send: (data) => {
        const got = data instanceof Uint8Array ? data.slice().buffer : data; // 브라우저처럼 ArrayBuffer로 준다
        down(() => this.fire('message', { data: got }));
      },
      close: (code) => down(() => this.shut(code)),
      pingedAt: null,
      get attachment(): unknown { return held; },
      set attachment(conn: Conn | null) { held = conn; },
    };
  }
  addEventListener(type: string, fn: (e: never) => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  send(data: string | Uint8Array): void {
    if (this.readyState < 3) this.up(typeof data === 'string' ? data : data.slice());
  }
  close(): void {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this.gone();
  }
  /** 인터넷이 끊긴다. */
  cut(): void {
    if (this.readyState === 3) return;
    this.shut(1006);
    this.gone();
  }
  private shut(code: number): void {
    this.code = code;
    this.readyState = 3;
    this.fire('close', { code });
  }
  private fire(type: string, e: object): void {
    if (type === 'message') {
      if (this.readyState === 3) return;
      if (this.readyState === 0) this.readyState = 1;
    }
    for (const fn of this.listeners[type] ?? []) fn(e as never);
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
