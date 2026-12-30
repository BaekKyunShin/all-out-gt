import './account.css';
import { asAccount } from '../../../online/account';
import type { ApiResult } from '../../../online/api';
import type { AccountAnswer } from '../../../online/types';
import { promptsKey, type Prompt } from '../../kit/promptBar';
import { h } from '../../kit/dom';
import { AccountCard, type AccountCardView } from '../../online/accountCard';
import {
  ACCOUNT_TEXT,
  NICK_CHECK_DELAY_MS,
  afterFailure,
  canSubmit,
  enterLabel,
  enterTarget,
  failureText,
  firstEmpty,
  localNickCheck,
  lockHolds,
  newLock,
  nickCheckDue,
  nickCheckOf,
  nickFromFailure,
  nickOnSwitch,
  openCard,
  signedOut,
  type CardLock,
  type CardForm,
  type CardMode,
  type CardStop,
} from '../../online/accountModel';
import type { ScreenRender } from '../types';
import { MOVE_V, backPrompt } from './common';

/**
 * 계정 화면(설계 2-1 · 2-4, 확정 시안 `lab/leaderboard.html`의 계정 카드): 작은 카드 하나 — 로그인·계정 만들기, 또는 계정 지우기.
 * 여는 길은 ctx.openAccount(의도)와 메뉴의 로그인 문(손님이 기록 도전·기록·랭킹·친구 방을 열려 함 — 카드 맨 위에 까닭 한 줄)이다. Esc는 온 화면으로,
 * 할 일을 마치면(성공) ctx.closeAccount — 로그인 문이면 가려던 화면, 아니면 온 화면으로. 결과 화면에서 열어도 게임을 메뉴로
 * 돌리지 않아 결과 판이 그대로 보인다(배경 카메라 구도도 두지 않는다). 카드 모습·규칙은 src/ui/online(accountCard · accountModel).
 *
 * - 처음: 로그인으로 열면 이 기기에서 로그인한 적이 있을 때 로그인 탭 + 닉네임 미리 채움, 처음이면 계정 만들기 탭. 포커스는 빈 첫 칸.
 *   미리 채운 닉네임 그대로 계정 만들기로 바꾸면 비운다(내 이름에 「이미 사용 중인…」이 뜨지 않게), 비운 채 돌아오면 다시 채운다.
 * - 닉네임 확인(계정 만들기): 멈춘 뒤 400ms(한글 조합 중이면 끝날 때까지 미룸) — 규칙은 브라우저가 먼저, 맞으면 서버에 묻는다.
 *   그사이 글자가 바뀌었으면 늦게 온 답을 버린다. 묻지 못하면 규칙 안내 그대로 보내기를 막지 않는다(가입 때 서버가 다시 본다).
 * - Enter: 다음 칸, 다 맞으면 보내기(accountModel.enterTarget). 입력 중 Enter도 메뉴가 이 화면 onKey로 넘긴다.
 * - 보내기 성공: 로그인·계정 만들기는 account.set → online.loggedIn(못 올린 기록 올리기 — 결과 판의 판부터) → 닫기(로그인 문이면 가려던 화면),
 *   계정 지우기는 로그아웃 + 마지막 닉네임도 잊고(먼저 — 사본을 닫을 때 지금 계정이 아니게) 그 계정의 이 PC 사본을 지운 뒤(online.accountDeleted) 닫기. 실패면 단추 위 한 줄(가입 때의 닉네임 거절은 닉네임 칸), 틀리면 비밀번호를 비우고,
 *   횟수 제한이면 알려 준 시간 동안 단추를 끈다(탭마다 따로 기억 — 로그인은 잠긴 닉네임일 때만, 계정 만들기·지우기는 시간만).
 *   성공 답에 계정(번호·닉네임)이 없으면 서버 오류로 다룬다.
 * - 닫기는 Esc만. 입력칸 밖의 ⌫는 아무 일도 하지 않는다(메뉴 공통의 뒤로도, 결과 화면의 다시 시작도 아니다 — 입력칸 안의 ⌫는 글자).
 * - 보내는 중에 닫으면: 서버에서는 이미 일어난 일이라 늦게 온 성공은 계정 상태에만 반영하고(로그인·지우기) 화면·메뉴는 건드리지 않는다.
 *   계정 지우기의 늦은 auth(로그인 풀림)도 계정 상태에는 반영한다. 그 밖의 늦은 실패·닉네임 답은 버린다. 계정 지우기를 여는 동안 다른 곳(다른 탭·로그인 풀림)에서 로그인이 바뀌면 닫는다.
 *   로그인·계정 만들기를 여는 동안 다른 탭에서 로그인해도 닫는다(성공과 같이 — 로그인 문이면 가려던 화면, 결과 화면이면 결과 판이 확인 중으로 바뀌어 있다).
 */
export const account: ScreenRender = (ctx, root) => {
  const online = ctx.on.online;
  // 여는 길(openAccount)이 online이 있을 때만 열지만, 그래도 들어왔으면 닫기만 있는 빈 화면.
  if (!online) return { prompts: [backPrompt(ctx, '닫기')] };
  const { api, account: state } = online;

  const intent = ctx.accountIntent;
  const deleteMode = intent.kind === 'delete';
  /** 이 기기에서 마지막으로 로그인한 닉네임(로그인으로 열 때 — 로그인 탭 미리 채우기). */
  const last = deleteMode ? undefined : state.lastNickname;
  const start = openCard(intent, last);
  /** 계정 지우기: 지울 계정(여는 동안 로그인이 이 번호에서 바뀌면 닫는다 — 같은 닉네임의 다른 계정도). */
  const deleting = deleteMode ? state.id : undefined;
  const v: AccountCardView = {
    mode: start.mode,
    nick: start.nick,
    nickCheck: { kind: 'idle' },
    password: '',
    again: '',
    nickname: deleteMode ? state.nickname : undefined,
    reason: start.reason,
  };

  /** 화면이 떠 있다(치워지면 거짓 — 늦은 답·타이머가 화면을 건드리지 않는다). */
  let alive = true;
  /** 닉네임을 친 마지막 시각과 그때 한글 조합 중이었나(멈춘 뒤 400ms — nickCheckDue). */
  let typedAt = 0;
  let composing = false;
  let checkTimer = 0;
  /** 닉네임 확인 차례: 글자를 고치거나 새로 물을 때마다 올라, 늦게 온 답을 버린다. */
  let checkSeq = 0;
  let lockTimer = 0;
  /** 횟수 제한 잠금: 탭마다 따로(탭을 오가도 같은 한도면 그대로 — accountModel.lockHolds). */
  const locks: Partial<Record<CardMode, CardLock>> = {};
  /** 계정 지우기를 이 화면이 끝내는 중(스스로 부른 로그아웃 알림에 닫기가 겹치지 않게). */
  let leaving = false;

  const form = (): CardForm => ({ mode: v.mode, nick: v.nickCheck, nickValue: v.nick, password: v.password, again: v.again, age: v.age, busy: v.busy, locked: v.locked });

  // ── 조작 안내 줄: ↑↓ 항목 · ←→(세그먼트 계정 만들기·로그인 · 나이 확인 줄 이동) · Enter 다음/체크/보내기(할 일이 있을 때만) · Esc 닫기 ──
  const prompts = (cur: CardStop | 'seg' | 'submit' | undefined): Prompt[] => {
    // 처리방침 링크에 서 있으면 Enter는 그 링크를 연다(메뉴 공통 처리)
    const onPolicy = ctx.focus.current === card.policy;
    const enter = onPolicy ? ACCOUNT_TEXT.openTab : enterLabel(form(), cur);
    return [
      MOVE_V,
      ...(cur === 'seg' ? [{ keys: ['←', '→'], label: `${ACCOUNT_TEXT.signupTab}·로그인` }] : cur === 'age' || onPolicy ? [{ keys: ['←', '→'], label: '이동' }] : []),
      ...(enter ? [{ keys: ['Enter'], label: enter, action: () => (ctx.focus.current === card.policy ? card.policy.click() : onEnter(card.fieldOf(ctx.focus.current))) }] : []),
      backPrompt(ctx, '닫기'),
    ];
  };
  /** 지금 포커스 칸으로 안내 줄을 다시 쓴다(글자를 칠 때마다 불리니 달라졌을 때만 — 처음 줄은 메뉴가 핸들에서 건다). */
  let shownPrompts = '';
  const syncPrompts = (): void => {
    const next = prompts(card.fieldOf(ctx.focus.current));
    const key = promptsKey(next);
    if (key === shownPrompts) return;
    shownPrompts = key;
    ctx.setPrompts(next);
  };
  /** 상태 → 카드 · 포커스 판 · 안내 줄. */
  const render = (): void => {
    if (!alive) return;
    card.set(v);
    ctx.focus.refresh();
    syncPrompts();
  };

  /** 할 일을 마치고 닫기(한 번만): 로그인 문이면 가려던 화면, 아니면 온 화면으로. */
  const close = (): void => {
    if (alive) ctx.closeAccount();
  };

  // ── 닉네임 확인(계정 만들기만) ──
  const ask = (): void => {
    if (!alive || v.mode !== 'signup') return;
    const seq = ++checkSeq;
    const local = localNickCheck(v.nick);
    if (local !== 'ask') {
      v.nickCheck = local;
      render();
      return;
    }
    v.nickCheck = { kind: 'checking' };
    render();
    const asked = v.nick;
    void api.nickname(asked).then((r) => {
      if (!alive || seq !== checkSeq || asked !== v.nick || v.mode !== 'signup') return;
      v.nickCheck = nickCheckOf(r);
      render();
    });
  };
  /** 멈춘 뒤 400ms에 묻는다. 타이머가 조금 일찍 깨어도 묻기를 빠뜨리지 않게 남은 만큼 다시 잰다. 조합 중이면 끝날 때(다음 입력) 다시 잰다. */
  const tick = (): void => {
    if (!alive || composing) return;
    const now = performance.now();
    if (nickCheckDue(typedAt, now, composing)) ask();
    else checkTimer = window.setTimeout(tick, NICK_CHECK_DELAY_MS - (now - typedAt));
  };
  /** 묻는 중·물을 차례를 모두 버린다(글자가 바뀜 · 탭을 바꿈 · 닫음). */
  const dropCheck = (): void => {
    clearTimeout(checkTimer);
    checkSeq++;
  };

  // ── 횟수 제한 잠금 ──
  /**
   * 지금 탭의 잠금을 맞춘다: 걸려 있으면 단추를 끄고 그 한 줄을 두고 풀릴 때 다시 본다(타이머가 조금 일찍 깨도 남은 만큼 다시 잰다),
   * 안 걸렸으면 잠금과 그 한 줄을 걷는다(탭을 바꿈 · 로그인 닉네임을 다른 이름으로 고침 · 시간이 지남).
   */
  const syncLock = (): void => {
    clearTimeout(lockTimer);
    const lock = locks[v.mode];
    const now = performance.now();
    if (lock && lockHolds(v.mode, lock, now, v.nick)) {
      v.locked = true;
      v.error = lock.text;
      lockTimer = window.setTimeout(() => {
        syncLock();
        render();
      }, lock.until - now);
      return;
    }
    if (lock && now >= lock.until) delete locks[v.mode];
    if (v.locked) {
      v.locked = false;
      v.error = undefined;
    }
  };

  // ── 보내기 ──
  const submit = async (): Promise<void> => {
    if (v.busy || !canSubmit(form())) return;
    const mode: CardMode = v.mode;
    v.busy = true;
    v.error = undefined;
    render();
    const stamp = state.stamp();
    const sentNick = v.nick;
    let r: ApiResult<AccountAnswer | null> =
      mode === 'delete' ? await api.deleteAccount(v.password) : mode === 'signup' ? await api.signup(sentNick, v.password) : await api.login(sentNick, v.password);
    const answer = r.ok && mode !== 'delete' ? asAccount(r.value) : undefined;
    // 성공 답에 계정이 없으면(서버·앞단 버그) 서버 오류로 — 틀린 계정으로 로그인 상태를 두지 않고(set이 던진다) 「보내는 중」에 멈추지 않게
    if (r.ok && mode !== 'delete' && answer === undefined) r = { ok: false, error: 'server', detail: 'account' };
    if (r.ok) {
      // 서버에서는 이미 일어난 일: 화면을 닫았어도 계정 상태는 맞춘다(화면·메뉴는 떠 있을 때만)
      if (mode === 'delete') {
        leaving = true;
        state.clear({ forget: true });
        if (deleting !== undefined) online.accountDeleted(deleting);
      } else {
        state.set(answer!);
        online.loggedIn();
      }
      close();
      return;
    }
    if (signedOut(mode, r.error, r.detail)) {
      // 계정 지우기인데 로그인이 풀려 있었다(닫은 뒤에 와도 — 서버가 말한 사실): 로그인 전으로(보낸 뒤 다른 곳에서 다시 로그인했으면 그대로),
      // 지울 계정이 없으니 닫는다
      leaving = true;
      state.clearIf(stamp);
      close();
      return;
    }
    if (!alive) return;
    v.busy = false;
    const nick = nickFromFailure(mode, r.error, r.detail);
    const text = failureText(mode, r.error, r.retryAfterSec, r.detail);
    if (nick) v.nickCheck = nick;
    else v.error = text;
    const after = afterFailure(mode, r.error);
    if (after.clearPassword) v.password = '';
    if (after.lock) {
      locks[mode] = newLock(mode, performance.now(), sentNick, text, r.retryAfterSec);
      syncLock();
    }
    render();
    // 보내기 단추에서 보냈는데 단추가 꺼졌으면(비밀번호를 비움 · 잠금 · 닉네임 거절) 포커스가 꺼진 단추에 남지 않게 고칠 칸으로
    if (ctx.focus.current === card.submit && card.submit.disabled) ctx.focus.focus(card.stops[firstEmpty(form())]);
  };

  /** Enter: 다음 칸 또는 보내기(할 일이 없으면 아무것도). */
  const onEnter = (cur: CardStop | 'seg' | 'submit' | undefined): void => {
    const to = enterTarget(form(), cur);
    if (to === 'submit') void submit();
    else if (to === 'check') card.age.click();
    else if (to) ctx.focus.focus(card.stops[to]);
  };

  const place = h('div', 'ol-card-place', root);
  const card = new AccountCard(place, {
    onMode(mode) {
      // 보내는 동안에는 탭을 바꾸지 않는다(답이 다른 탭에 붙지 않게) — 세그먼트 표시를 되돌린다
      if (v.busy) {
        render();
        return;
      }
      v.mode = mode;
      v.error = undefined;
      v.locked = false;
      v.nick = nickOnSwitch(mode, v.nick, last);
      dropCheck();
      v.nickCheck = { kind: 'idle' };
      // 그 탭의 잠금(탭을 오가도 같은 한도면 그대로)
      syncLock();
      // 로그인 탭에서 친 닉네임은 계정 만들기로 오면 바로 묻는다(멈출 일이 없었다)
      if (mode === 'signup' && v.nick.trim() !== '') ask();
      render();
    },
    onInput(field, value, isComposing) {
      // 잠긴 동안에는 그 한 줄을 남겨 둔다(단추가 왜 꺼졌는지) — 잠금이 풀리는지는 값을 바꾼 뒤 syncLock이 본다
      if (!v.locked) v.error = undefined;
      if (field === 'nick') {
        v.nick = value;
        if (v.mode === 'signup') {
          typedAt = performance.now();
          composing = isComposing;
          dropCheck();
          v.nickCheck = { kind: 'idle' };
          if (!isComposing) checkTimer = window.setTimeout(tick, NICK_CHECK_DELAY_MS);
        }
      } else if (field === 'password') v.password = value;
      else v.again = value;
      syncLock();
      render();
    },
    onLeave(field) {
      if (!alive) return;
      if (field === 'password') v.passwordLeft = true;
      if (field === 'again') v.againLeft = true;
      render();
    },
    onAge(on) {
      v.age = on;
      render();
    },
    onSubmit() {
      void submit();
    },
  });
  card.set(v);

  // 계정 지우기를 여는 동안 로그인이 다른 곳에서 바뀌면(다른 탭의 로그아웃 · 올리기의 로그인 풀림) 지울 계정이 없으니 닫는다.
  // 로그인·계정 만들기를 여는 동안 다른 탭에서 로그인하면 할 일이 끝났으니 닫는다 — 로그인 문이면 가려던 화면으로(못 올린 기록은 계정 사본이 바뀌어 동기화가 올린다).
  // 이 탭의 바뀜(here — 보내기 성공의 set)에는 닫지 않는다: 그 닫기는 보내기가 맡는다.
  const unsubscribe = state.subscribe((now, from) => {
    if (leaving) return;
    if (v.mode === 'delete') {
      if (now?.id !== deleting) close();
    } else if (from === 'otherTab' && now !== undefined) close();
  });

  // 포커스가 옮겨질 때마다 안내 줄(Enter의 이름 · 세그먼트의 ←→)을 고친다 — 포커스 판이 먼저 옮겨진 뒤에.
  root.addEventListener('focusin', () => queueMicrotask(() => alive && syncPrompts()));

  const first = firstEmpty(form());
  const firstPrompts = prompts(first);
  shownPrompts = promptsKey(firstPrompts);
  return {
    prompts: firstPrompts,
    focus: card.stops[first],
    onKey(e) {
      // 입력칸 밖의 ⌫: 아무 일도 하지 않는다(입력칸 안의 ⌫는 메뉴가 이 화면까지 보내지 않는다 — 글자다)
      if (e.code === 'Backspace') return true;
      if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return false;
      const cur = card.fieldOf(ctx.focus.current);
      // 처리방침 링크의 Enter는 그 링크를 연다(메뉴 공통 처리)
      if (ctx.focus.current === card.policy) return false;
      // 세그먼트에서 고르지 않은 칸(마우스를 올려 둔 칸)의 Enter는 그 칸을 고른다(메뉴 공통 처리)
      if (cur === 'seg' && !ctx.focus.current?.classList.contains('is-selected')) return false;
      if (!e.repeat) onEnter(cur);
      return true;
    },
    dispose() {
      alive = false;
      dropCheck();
      clearTimeout(lockTimer);
      unsubscribe();
    },
  };
};
