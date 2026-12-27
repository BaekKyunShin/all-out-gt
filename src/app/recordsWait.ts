import type { HoldNoteKind } from '../ui/copy';

/**
 * 기록 도전 출발 전 「내 기록」 받기 — 이어서 그 칸의 코스 최고(조작 기록) 받기까지 합쳐(Game.holdStart) — 를 기다리는 가장 긴 시간(ms).
 * 받기 한 번의 요청 제한(REQUEST_TIMEOUT_MS 15초)보다 짧게 — 끊긴 망·멈춘 서버에서 신호등이 15초씩 서 있지 않게 — 그러나 느린 망에서도 받을 만큼:
 * 「내 기록」은 다 찬 계정이 약 21KB(랩만), 코스 최고는 정상 3.6~31K자(상한 약 121K자 — 1Mbps에서 1초 안)에 요청마다 서버까지 왕복이 몇 번이다.
 * 넘기면 목표 없이 출발한다(답은 뒤에 와서 사본에 합쳐지고, 다음 판부터 목표가 된다).
 */
export const RECORDS_WAIT_MS = 8000;

/**
 * 기록 도전 출발 전 「내 기록」 받기 기다리기(계정 기록 설계 4절 — 다른 PC에서 처음 로그인해 이 PC에 그 계정 사본이 아직 서버 답을 받지 못했을 때):
 * 받는 중에 출발하면 목표(반투명한 차) 없이 달리고 결과 판이 거짓 「첫 기록」을 말한다 — 그래서 판마다 한 번, 받는 중이면 답이 올 때까지
 * 신호등을 붙잡는다(Game — 되살리기 붙잡기와 같은 문). 답이 오거나 못 받았거나(받는 중이 아님) RECORDS_WAIT_MS가 지나면 풀고, 그 판에서는 다시
 * 붙잡지 않는다. 판을 준비한 뒤 받기가 늦게 시작되면(주소로 바로 연 판 — 받기는 첫 프레임 뒤에 잇는다) 그때부터 기다리고 시간도 그때부터 잰다.
 * pending = 지금 계정 사본이 아직 답을 받지 못했고 받기가 진행 중인가(App: recordsLoadOf가 loading — 사본이 없으면(손님 메모리 · 자동 주행)
 * 거짓이라 붙잡지 않는다). three·DOM 없음.
 */
export class RecordsWait {
  private readonly pending: () => boolean;
  private readonly now: () => number;
  /** 이번 판: 아직 기다리지 않음(armed) · 기다리는 중(그때부터) · 끝(이번 판은 다시 붙잡지 않는다). */
  private state: { kind: 'armed' } | { kind: 'waiting'; since: number } | { kind: 'done' } = { kind: 'done' };

  constructor(pending: () => boolean, now: () => number = () => performance.now()) {
    this.pending = pending;
    this.now = now;
  }

  /** 판을 준비할 때(첫 틱 전 — 다시 시작 포함): 이 판에서 한 번 기다릴 수 있다. */
  arm(): void {
    this.state = { kind: 'armed' };
  }

  /** 이 판은 기다리지 않는다(레이스로 바뀜). */
  cancel(): void {
    this.state = { kind: 'done' };
  }

  /** 이번 판 출발을 붙잡아야 하는가(출발 전 프레임마다). */
  holds(): boolean {
    const s = this.state;
    if (s.kind === 'done') return false;
    const pending = this.pending();
    if (s.kind === 'armed') {
      if (!pending) return false;
      this.state = { kind: 'waiting', since: this.now() };
      return true;
    }
    if (pending && this.now() - s.since < RECORDS_WAIT_MS) return true;
    this.state = { kind: 'done' };
    return false;
  }
}

/** 신호등을 이만큼(ms) 넘게 붙잡으면 신호등 자리에 한 줄(HOLD_NOTE) — 빠른 답(대개 1초 안)에는 아무것도 보이지 않게. */
export const HOLD_NOTE_MS = 1000;

/**
 * 붙잡기 안내 한 줄에 띄울 글자(없으면 undefined): 목표를 기다리는 붙잡기가 시작된 시각(since — 붙잡지 않으면 undefined)에서 HOLD_NOTE_MS가 지났으면
 * 지금 기다리는 것(waitingFor). 이미 뜬 글자(shown — 앞 프레임의 답)는 기다리는 것이 바뀌어도 풀릴 때까지 그대로 둔다 — 상대를 포기하고 내 기록을 마저
 * 되살리는 짧은 사이에 글자가 바뀌었다 사라지지 않게(붙잡기 한 번에 한 문장). 드물게 글자가 뜬 뒤 상대가 먼저 끝나고 내 기록 받기가 더 걸려도 처음
 * 글자 그대로다 — 플레이어가 달리 할 일이 없고, 누구와 겨루는지는 출발하면 이름표가 말한다.
 */
export function holdNoteFor(shown: HoldNoteKind | undefined, waitingFor: HoldNoteKind, since: number | undefined, now: number): HoldNoteKind | undefined {
  if (since === undefined || now - since < HOLD_NOTE_MS) return undefined;
  return shown ?? waitingFor;
}
