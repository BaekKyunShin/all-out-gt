/**
 * 자리를 뜰 때 레이스를 지킨다: 탭을 떠나거나 창이 포커스를 잃으면 자동 일시정지, 달리는 중에 페이지를 떠나려 하면 확인.
 * 친구 방의 판은 멈출 수 없다: 어디로 갔는지(Presence)만 알리고, 판은 그대로 이어진다.
 * 규칙은 순수 함수(shouldAutoPause·shouldConfirmLeave), 브라우저 이벤트 연결은 watchPage.
 */
export interface GuardState {
  /** 레이스 중이고 아직 끝나지 않았다(출발 전 시네마틱·카운트다운 포함). */
  racing: boolean;
  /** 출발 신호 뒤 달리는 중이다(떠나면 잃을 진행이 있다). */
  underway: boolean;
  /** 메뉴 화면이 떠 있다(레이스 중이면 일시정지 화면). */
  menuOpen: boolean;
  /** 자동 주행·배속 시험(autopilot·timescale): 창이 뒤에 있어도 끝까지 달려야 하므로 건드리지 않는다. */
  automated: boolean;
  /** 친구 방의 판이다. */
  room: boolean;
}

/** 이 창이 어디 있나: 앞에 있다 · 보이지만 다른 창에 가 있다 · 가려졌다(그리기 고리가 멈춘다). */
export type Presence = 'here' | 'away' | 'hidden';

/** 탭을 떠나거나 창이 포커스를 잃었을 때 멈출지: 레이스 중이고 아직 멈추지 않았을 때만. 친구들은 계속 달리므로 친구 방은 멈추지 않는다. */
export function shouldAutoPause(s: GuardState): boolean {
  return s.racing && !s.menuOpen && !s.automated && !s.room;
}

/**
 * 페이지를 떠나려 할 때(닫기·새로 고침) 확인을 띄울지: 출발 신호 뒤 달리는 중(멈춰 둔 것 포함)에만.
 * 친구 방은 신호등 앞에서도 묻는다 — 이어 달릴 수 없어 그 판은 완주하지 못한 것이 된다.
 */
export function shouldConfirmLeave(s: GuardState): boolean {
  return s.racing && (s.underway || s.room) && !s.automated;
}

export interface GuardHooks {
  /** 지금 상태(이벤트가 올 때마다 읽는다). */
  state(): GuardState;
  /** 일시정지 + 일시정지 화면. */
  pause(): void;
  /** 창을 떠났거나 돌아왔다. 처음에도 한 번 부른다. */
  presence?(at: Presence): void;
}

type Listening = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

/**
 * 문서·창 이벤트에 잇는다: visibilitychange(숨김)·blur → 자동 일시정지, beforeunload → 떠나기 확인, 떠남·돌아옴(focus) → presence.
 * fullscreen(FullscreenControl)을 주면 브라우저가 스스로 전체 화면을 껐을 때('browserexit', 사파리·파이어폭스의 Esc)도 자동 일시정지.
 * 돌려주는 함수를 부르면 연결을 끊는다.
 */
export function watchPage(doc: Listening & { readonly visibilityState: string }, win: Listening, hooks: GuardHooks, fullscreen?: Listening): () => void {
  const autoPause = (): void => {
    if (shouldAutoPause(hooks.state())) hooks.pause();
  };
  let blurred = false;
  let told: Presence | undefined;
  const tell = (): void => {
    const at: Presence = doc.visibilityState === 'hidden' ? 'hidden' : blurred ? 'away' : 'here';
    if (at === told) return;
    told = at;
    hooks.presence?.(at);
  };
  const onVisibility = (): void => {
    tell();
    if (doc.visibilityState === 'hidden') autoPause();
  };
  const onBlur = (): void => {
    blurred = true;
    tell();
    autoPause();
  };
  const onFocus = (): void => {
    blurred = false;
    tell();
  };
  const onLeave = (e: Event): void => {
    if (!shouldConfirmLeave(hooks.state())) return;
    // 브라우저가 "사이트에서 나가시겠습니까?"를 묻는다(문구는 브라우저가 정한다).
    e.preventDefault();
    try {
      // 옛 브라우저는 returnValue를 본다.
      (e as BeforeUnloadEvent).returnValue = true;
    } catch {
      // 읽기 전용인 환경이면 preventDefault로 충분하다.
    }
  };
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('blur', onBlur);
  win.addEventListener('focus', onFocus);
  win.addEventListener('beforeunload', onLeave);
  fullscreen?.addEventListener('browserexit', autoPause);
  tell();
  return () => {
    doc.removeEventListener('visibilitychange', onVisibility);
    win.removeEventListener('blur', onBlur);
    win.removeEventListener('focus', onFocus);
    win.removeEventListener('beforeunload', onLeave);
    fullscreen?.removeEventListener('browserexit', autoPause);
  };
}
