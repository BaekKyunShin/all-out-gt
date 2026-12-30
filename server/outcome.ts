import { LIMITS, type LimitKind } from './limits';

/**
 * 서버 함수(계정 accounts.ts · 내 기록 myRecords.ts · 상대 받기 records.ts의 readRival · 친구 방 rooms.ts)의 결과 꼴: 성공 값, 또는 실패 이름 + 덧붙임. HTTP 상태로 바꾸는 것은 처리기
 * (handlers.ts의 OUTCOME_STATUS). 기록 올리기(records.ts)는 검증 까닭이 많아 따로 꼴(SubmitResult)을 쓴다.
 */

/** 실패 이름: nick·password·taken·auth(계정) · version(가입 규칙을 모르는 옛 탭) · limited(한도) · body(레이스 판 · 방 입장권의 몸통 검사 실패). */
export type OutcomeError = 'nick' | 'password' | 'taken' | 'auth' | 'version' | 'limited' | 'body';
/** 실패의 detail: nick → NickProblem · password·version → PasswordProblem · auth → 'password'(지우기에서 비밀번호만 틀림). */
export type Outcome<T> = { ok: true; value: T } | { ok: false; error: OutcomeError; detail?: string; retryAfterSec?: number };
export type Failure = Extract<Outcome<never>, { ok: false }>;

/** 한도에 걸림. 다시 해 볼 때까지는 그 한도의 창 길이(위쪽 어림 — 창 안의 가장 오랜 기록이 빠지면 더 일찍 풀린다). */
export const limited = (kind: LimitKind): Failure => ({ ok: false, error: 'limited', retryAfterSec: LIMITS[kind].windowSec });
