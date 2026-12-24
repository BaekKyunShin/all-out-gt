import { DurableObject } from 'cloudflare:workers';
import { BUDGET, type Budget as Stage } from '../../src/online/room/roomHost';
import type { Env } from './env';

/**
 * 하루 예산(설계 4-6). 무료 요금제는 하루(UTC) 요청 10만 · 저장 10만 줄이고, 넘으면 그날의 방이 모두 오류로 멈춘다. 그 전에 단계로 줄인다:
 * 새 방 → 새 레이스 → 입장. 방마다 Tally로 세어 두었다가 객체 하나(Budget)에 알리고, 그 답으로 지금 단계를 안다.
 */

/** 무료 요금제의 하루 한도. 요청과 저장 줄이 같다. */
const DAILY = 100_000;
/** 막기 시작하는 몫. */
const STAGES: readonly (readonly [share: number, stage: Stage])[] = [[0.95, BUDGET.noEntry], [0.85, BUDGET.noRaces], [0.7, BUDGET.noRooms]];
/** 방 하나가 하루에 쓸 수 있는 요청. */
export const ROOM_LIMIT = 25_000;
/** 알리지 않은 것이 이만큼 쌓이면 판 중간에도 알린다. */
const DUE = 500;
/** 들은 단계를 새것으로 치는 시간. */
const FRESH_MS = 60_000;

/** 요청: 연결 · 알람 · 호출이 하나씩, 소켓으로 받은 메시지는 스무 개에 하나. 줄: 저장소에 쓴 줄. */
export interface Used { requests: number; rows: number }

/** UTC 0시에 바뀌는 날짜 번호(한도가 그때 풀린다). */
export const dayOf = (ms: number): number => Math.floor(ms / 86_400_000);

const stageOf = ({ requests, rows }: Used): Stage =>
  STAGES.find(([share]) => Math.max(requests, rows) >= share * DAILY)?.[1] ?? BUDGET.open;

/** 모든 방이 같이 쓰는 셈. 이 객체를 부르는 것도 요청 하나, 적는 것도 한 줄이라 스스로 더한다. */
export class Budget extends DurableObject<Env> {
  private used: Used & { day: number };
  /** 적지 못한 날. 줄 한도를 이미 다 쓴 것이라 그날은 모두 막는다. */
  private lostDay: number | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.used = ctx.storage.kv.get<Budget['used']>('day') ?? { day: 0, requests: 0, rows: 0 };
  }

  /** 방이 쓴 것을 더하고 단계를 답한다. */
  report({ requests, rows }: Used): Stage {
    this.add(1 + requests, 1 + rows);
    try {
      this.ctx.storage.kv.put('day', this.used);
      this.lostDay = null;
    } catch (e) {
      if (this.lostDay === null) console.error('[budget] 하루 셈을 적지 못했다:', e);
      this.lostDay = this.used.day;
    }
    return this.now();
  }

  /** 단계만 묻는다. */
  stage(): Stage {
    this.add(1, 0);
    return this.now();
  }

  private add(requests: number, rows: number): void {
    const day = dayOf(Date.now());
    const { used } = this;
    this.used = used.day === day ? { day, requests: used.requests + requests, rows: used.rows + rows } : { day, requests, rows };
  }

  private now(): Stage {
    return this.lostDay === this.used.day ? BUDGET.noEntry : stageOf(this.used);
  }
}

/** Tally가 휴면을 넘기려고 방과 함께 저장하는 값. */
export interface TallyState {
  /** 아래 두 값의 날짜. */
  day: number;
  /** 이 방이 그날 쓴 요청. 앉히지 않은 손님은 빠진다. */
  requests: number;
  /** 그날 예산에게 들은 단계와 그 시각. 아직 듣지 못했으면 null. */
  heard: { stage: Stage; at: number } | null;
  /** 예산에 아직 알리지 않은 것. 날이 바뀌어도 남는다. */
  unsaid: Used;
}

/** 방 하나의 셈. */
export class Tally {
  state: TallyState;
  private dueAt = DUE;

  constructor(state?: TallyState) {
    this.state = state ?? { day: dayOf(Date.now()), requests: 0, heard: null, unsaid: { requests: 0, rows: 0 } };
  }

  /** 방이 쓴 것: 하루 전체와 방의 몫에 센다. */
  spend(requests: number, rows: number): void {
    this.turn();
    this.state.requests += requests;
    this.hold({ requests, rows });
  }

  /** 문을 두드린 것(들어오려는 손님 · /peek): 하루 전체에만 센다. 방의 몫에도 세면 내보낸 사람이 문만 두드려 그 방을 하루 내내 막는다. */
  knock(): void {
    this.hold({ requests: 1, rows: 0 });
  }

  /** 두드린 손님이 앉았다: 이제 방의 몫에도 센다. */
  seat(): void {
    this.turn();
    this.state.requests++;
  }

  /** 알릴 것을 꺼낸다. */
  take(): Used {
    const { unsaid } = this.state;
    this.state.unsaid = { requests: 0, rows: 0 };
    this.dueAt = DUE;
    return unsaid;
  }

  /** 알리지 못한 것을 되돌린다. 그만큼 더 쌓일 때까지는 다시 재촉하지 않는다 — 예산이 죽어 있는 동안 메시지마다 부르지 않게. */
  giveBack(used: Used): void {
    this.hold(used);
    this.dueAt = this.most + DUE;
  }

  learn(stage: Stage): void {
    this.turn();
    this.state.heard = { stage, at: Date.now() };
  }

  /** 오늘 예산의 답을 들었나. */
  get heard(): boolean {
    this.turn();
    return this.state.heard !== null;
  }

  /** 들은 지 얼마 안 됐나. 여덟 명이 몰려 들어와도 예산은 한 번만 부른다. */
  get fresh(): boolean {
    return this.heard && Date.now() - this.state.heard!.at < FRESH_MS;
  }

  /** 알릴 만큼 쌓였나. */
  get due(): boolean {
    return this.most >= this.dueAt;
  }

  /** 지금 단계. 듣지 못했으면 막지 않는다. */
  budget(): Stage {
    this.turn();
    return this.state.requests >= ROOM_LIMIT ? BUDGET.noEntry : (this.state.heard?.stage ?? BUDGET.open);
  }

  private get most(): number {
    return Math.max(this.state.unsaid.requests, this.state.unsaid.rows);
  }

  private hold({ requests, rows }: Used): void {
    const { unsaid } = this.state;
    this.state.unsaid = { requests: unsaid.requests + requests, rows: unsaid.rows + rows };
  }

  private turn(): void {
    const day = dayOf(Date.now());
    if (day !== this.state.day) this.state = { ...this.state, day, requests: 0, heard: null };
  }
}
