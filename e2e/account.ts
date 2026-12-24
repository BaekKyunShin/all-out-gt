import { expect, test, type Page } from '@playwright/test';
import { ACCOUNT_KEY } from '../src/online/account';
import { checkNick } from '../src/online/nickname';
import type { AccountAnswer } from '../src/online/types';

/**
 * E2E 시험 계정(미리보기 서버 4173의 /api — 메모리 PGlite). 가입은 접속 주소당 한 시간 30번이라 시험마다 하나만 만들고 끝나면 지운다
 * (그 계정의 기록도 같이 — 같은 서버로 다시 돌려도 순위표가 비어 있게).
 */

/** 쓰기 요청(POST·DELETE)은 같은 출처만 받는다(처리기가 Origin을 본다). */
export const ORIGIN = 'http://localhost:4173';
/** 시험 계정의 비밀번호. */
export const PASSWORD = 'e2e-pass-1234';
/** 가입 답이 200이 아닐 때 알릴 말. */
export const SIGNUP_LIMITED = '429면 가입 한도(주소당 한 시간 30번) — 4173 미리보기를 다시 켠다';

/** 규칙에 맞는 무작위 닉네임(글자 조합이 우연히 금칙어로 읽히면 다시 뽑는다 — 가입이 400으로 거절된다). */
function randomNickname(): string {
  for (;;) {
    const name = `e2${Math.random().toString(36).slice(2, 10)}`;
    if (!checkNick(name)) return name;
  }
}

/** 게임이 이 계정으로 로그인한 상태로 열리게 로그인 기억 키를 둔다(계정 화면이 남기는 것과 같은 꼴 — 쿠키는 따로). 페이지를 열기 전에 부른다. */
export async function rememberAccount(page: Page, account: AccountAnswer): Promise<void> {
  const memory = JSON.stringify({ nickname: account.nickname, id: account.id });
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [ACCOUNT_KEY, memory] as const);
}

/** 계정을 만들고(로그인 쿠키는 이 컨텍스트에) 게임이 그 계정으로 로그인한 상태로 열리게 한다(rememberAccount). */
export async function signUp(page: Page): Promise<AccountAnswer> {
  const res = await page.request.post('/api/signup', { data: { nickname: randomNickname(), password: PASSWORD }, headers: { Origin: ORIGIN } });
  expect(res.status(), SIGNUP_LIMITED).toBe(200);
  const me = (await res.json()) as AccountAnswer;
  await rememberAccount(page, me);
  return me;
}

/** 이 컨텍스트의 로그인 쿠키로 시험 계정을 지운다. */
export async function dropAccount(page: Page): Promise<void> {
  const res = await page.request.delete('/api/me', { data: { password: PASSWORD }, headers: { Origin: ORIGIN } });
  expect(res.status(), '시험 계정 지우기').toBe(200);
}

/**
 * 이 파일의 시험이 만든 계정을 그 시험이 끝날 때(afterEach — 시간 초과로 끊겨도) 지운다. 시험 파일 맨 위에서 한 번 부르고, 가입 답이 200이면
 * 돌려받은 함수에 그 로그인 쿠키를 가진 페이지를 바로 넘긴다(카드가 안 닫혀도 서버에 계정이 남으면 지워야 한다).
 */
export function dropAfterEach(): (owner: Page) => void {
  let owner: Page | undefined;
  test.afterEach(async () => {
    const page = owner;
    owner = undefined;
    if (page) await dropAccount(page);
  });
  return (page) => {
    owner = page;
  };
}

/** 쓸 수 있는 닉네임(서버의 닉네임 확인으로 고른다 — 우연히 금칙어·중복이면 다음 후보). 화면에서 직접 가입하는 시험이 쓴다. */
export async function freshNickname(page: Page): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const name = randomNickname();
    const res = await page.request.get(`/api/nickname?name=${name}`);
    expect(res.status()).toBe(200);
    if (((await res.json()) as { available: boolean }).available) return name;
  }
  throw new Error('쓸 수 있는 닉네임을 찾지 못했다');
}
