/**
 * 로그인 상태와 「내 기록」(계정 기록 설계 5절): 기록의 원본은 서버다. 랜딩은 게임의 로그인 기억(apex-overdrive:account — 로그인 열쇠는
 * HttpOnly 쿠키라 스크립트가 못 읽는다)이 있을 때만 「내 기록」(GET /api/records — 랩만, 같은 출처라 쿠키가 간다)을 한 번 묻는다.
 * 기억이 없으면 요청하지 않는다(처음 온 사람·손님은 /api 요청 0).
 *
 * 상태는 html[data-auth="out"|"loading"|"in"] 하나로 보인다(머리띠의 「로그인」 · 계정 메뉴, 내 기록 카드, 기록 띠의 최고 랩 칸 — site.css).
 * - out: 로그인 전(기억 없음 · 401 · 서버 오류 · 끊김 — 가짜 숫자를 보이지 않는다). 401이어도 로그인 기억은 게임이 지운다(랜딩은 로그아웃할 때만 지운다).
 *
 * 로그인은 랜딩의 로그인 창(site/loginDialog.ts — 2026-12-20, 그 전에는 게임의 계정 화면으로 갔다)이 받아 게임과 같은 로그인 기억을 쓰고 refresh를 부른다.
 * - loading: 기억이 있어 묻는 중. 그리기 전에 머리의 인라인 스크립트가 같은 판정으로 먼저 단다(화면이 「로그인」 → 계정 메뉴로 튀지 않게).
 *   이 스크립트가 맡으면 html[data-auth-live]를 단다 — 없으면 인라인 스크립트가 15초 뒤 out으로 되돌린다(JS가 못 왔을 때의 안전장치).
 * - in: 서버가 답한 계정과 서킷별 최고 랩(레이스 · 기록 도전).
 */
import { ACCOUNT_KEY, asAccount } from '../src/online/account';
import { isRecord, parseJson } from '../src/online/json';
import type { AccountAnswer, MyRecordsAnswer } from '../src/online/types';
import { SIM_VERSION } from '../src/sim/version';
import { formatLapTime } from '../src/ui/hud/format';
import { alive } from './life';

/** 보여 줄 서킷과 순서(연습장 proving 같은 숨은 트랙은 뺀다). 이름은 src/data/tracks의 name.ko에서 「서킷」을 뗀 것 — 빠지거나 다르면 auth.test.ts가 알려 준다. */
const TRACKS: [id: TrackId, ko: string][] = [
  ['coast', '크레센트 베이'],
  ['alpine', '알프스 밸리'],
  ['canyon', '레드 캐니언'],
  ['city', '네오 시티'],
];
export type TrackId = 'coast' | 'alpine' | 'canyon' | 'city';

/** 서킷마다 보이는 두 값과 순서(내 기록 표의 열 — 이름은 게임 「내 기록」 화면의 「기록 도전」 줄과 같은 말). */
const KINDS: [kind: LapKind, ko: string][] = [
  ['race', '싱글 레이스'],
  ['challenge', '기록 도전'],
];
export type LapKind = 'race' | 'challenge';

/** 한 랩이 이보다 길면 깨진 값으로 본다(한 시간). */
export const LAP_MAX_MS = 3_600_000;

/** 랜딩이 묻는 「내 기록」(게임과 같은 답 — 랩만). */
export const RECORDS_URL = '/api/records';
/** 답을 이만큼 기다린다. 넘으면 로그인 전 꼴로(받는 중 빈 막대에 묶이지 않게). */
const TIMEOUT_MS = 10_000;

/** 계정에 남은 서킷별 최고 랩(ms): 레이스 최고 랩과 기록 도전 최고(지금 물리 버전에서 노면·차 상관없이 가장 빠른 것). */
export type Session = { nickname: string } & Record<LapKind, Partial<Record<TrackId, number>>>;

export interface AccountLap {
  /** 내 기록 표의 칸 이름(data-lap — 「coast:race」 꼴). */
  key: `${TrackId}:${LapKind}`;
  /** 서킷 이름(한글 — 표의 줄 이름). */
  name: string;
  /** 「싱글 레이스」·「기록 도전」(표의 열 이름 — 게임 메뉴와 같다). */
  kindName: string;
  /** 기록이 없으면 null. */
  ms: number | null;
  /** 1:02.847 꼴. 기록이 없으면 null. */
  time: string | null;
}
/** 기록이 있는 칸. */
type RecordedLap = AccountLap & { ms: number; time: string };

/** 여기서 쓰는 저장소 몫: 읽기(로그인 기억)와 로그아웃 때 지우기뿐(로그인 기억 쓰기는 로그인 창 — 게임의 AccountState.set). */
type AccountStorage = Pick<Storage, 'getItem' | 'removeItem'>;
const defaultFetch: typeof fetch = (...a) => fetch(...a);

/** 게임의 로그인 기억(번호·닉네임이 맞는 것만 — 게임 AccountState와 같은 판정). 읽을 수 없으면 없는 것. */
export function rememberedAccount(storage: Pick<Storage, 'getItem'> | null): AccountAnswer | undefined {
  try {
    const raw = storage?.getItem(ACCOUNT_KEY);
    return raw ? asAccount(parseJson(raw)) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 로그인 기억이 없으면 null(묻지 않는다 — 손님). 있으면 「내 기록」을 한 번 묻는 약속: 로그인했으면 세션,
 * 아니면(401 · 서버 오류 · 끊김 · 제한 시간 · 서버 답이 아닌 것) null. 던지지 않는다.
 */
export function getSession(storage: Pick<Storage, 'getItem'> | null, fetchFn: typeof fetch = defaultFetch): Promise<Session | null> | null {
  if (!rememberedAccount(storage)) return null;
  return (async () => {
    try {
      const res = await fetchFn(RECORDS_URL, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout?.(TIMEOUT_MS) });
      if (!res.ok) return null;
      return sessionFromAnswer(parseJson(await res.text()));
    } catch {
      return null;
    }
  })();
}

/**
 * 「내 기록」 답(MyRecordsAnswer) → 화면 세션. 모양이 틀리면(객체 아님 · 닉네임 없음 · 줄 목록이 배열 아님) 던지지 않고 null,
 * 틀린 줄 하나는 건너뛴다. 랩은 보이는 서킷만, 깨진 값(parseLap)은 버린다. 기록 도전은 노면·차 칸 가운데 가장 빠른 것.
 */
export function sessionFromAnswer(v: unknown): Session | null {
  if (!isRecord(v)) return null;
  const a: Partial<Record<keyof MyRecordsAnswer, unknown>> = v;
  const nickname = cleanNickname(a.nickname);
  if (!nickname || !Array.isArray(a.race) || !Array.isArray(a.challenge)) return null;
  const s: Session = { nickname, race: {}, challenge: {} };
  const keep = (kind: LapKind, trackId: unknown, value: unknown): void => {
    const track = TRACKS.find(([id]) => id === trackId)?.[0];
    const ms = parseLap(value);
    if (track && ms !== null && ms < (s[kind][track] ?? Infinity)) s[kind][track] = ms;
  };
  for (const r of a.race) if (isRecord(r)) keep('race', r.trackId, isRecord(r.best) ? r.best.lapMs : undefined);
  // 옛 물리 버전 기록 도전은 게임에서도 「업데이트 전 기록」으로 따로 보인다 — 최고에 세지 않는다
  for (const r of a.challenge) if (isRecord(r) && r.sim === SIM_VERSION) keep('challenge', r.trackId, r.lapMs);
  return s;
}

/**
 * 게임과 같은 로그아웃(POST /api/logout) — 성공하면 로그인 기억을 지운다(열린 게임 탭도 storage 이벤트로 따라 로그아웃한다.
 * 마지막 닉네임은 남는다 — 게임 계정 카드의 미리 채우기). 서버 오류·끊김이면 그대로 두고 거짓: 열쇠(쿠키)가 살아 있을 수 있어,
 * 지우면 공용 PC에서 로그아웃한 줄 알고 떠나게 된다(src/ui/online/accountModel.ts logoutOutcome과 같은 규칙).
 */
export async function signOut(storage: Pick<Storage, 'removeItem'> | null, fetchFn: typeof fetch = defaultFetch): Promise<boolean> {
  try {
    const res = await fetchFn('/api/logout', { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout?.(TIMEOUT_MS) });
    if (!res.ok) return false;
  } catch {
    return false;
  }
  try {
    storage?.removeItem(ACCOUNT_KEY);
  } catch {
    // 지우기가 막혔다 — 서버 로그인은 끝났다(다음에 묻는 「내 기록」이 401로 손님이 된다)
  }
  return true;
}

/** 랩 값(ms 숫자만). 0 이하·한 시간 이상·숫자 아닌 값은 null. */
export function parseLap(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const ms = Math.round(v);
  return ms > 0 && ms < LAP_MAX_MS ? ms : null;
}

/** 닉네임 앞뒤 공백을 지우고 16글자(코드 포인트)까지. 비면 null. */
export function cleanNickname(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = [...v.trim()].slice(0, 16).join('');
  return s ? s : null;
}

/** 아바타 원 안의 한 글자(첫 글자, 영문은 대문자). 이모지·결합 문자도 한 글자로 센다. */
export function initialOf(nickname: string): string {
  const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('ko', { granularity: 'grapheme' }) : null;
  const first = seg ? (seg.segment(nickname)[Symbol.iterator]().next().value?.segment ?? '') : ([...nickname][0] ?? '');
  return first.toUpperCase();
}

/** 계정 기록: 보이는 서킷마다 레이스 · 기록 도전 두 칸, 순서대로(기록 없는 칸도 — 로그인 전 표와 같은 짜임). */
export function accountLaps(s: Session): AccountLap[] {
  return TRACKS.flatMap(([track, name]) =>
    KINDS.map(([kind, kindName]): AccountLap => {
      const ms = s[kind][track] ?? null;
      return { key: `${track}:${kind}`, name, kindName, ms, time: ms === null ? null : formatLapTime(ms) };
    }),
  );
}

/** 계정 기록 가운데 가장 빠른 랩(기록 띠의 「내 최고 랩」 칸 — 두 종류 · 모든 서킷에서). 기록이 없으면 null. */
export function accountBest(s: Session): RecordedLap | null {
  return accountLaps(s)
    .filter((l): l is RecordedLap => l.ms !== null)
    .reduce<RecordedLap | null>((top, l) => (!top || l.ms < top.ms ? l : top), null);
}

export interface AuthOptions {
  storage: AccountStorage | null;
  /** 게임을 할 수 있는 기기인가(휴대폰은 내 기록을 보이지 않으니 묻지 않는다). */
  ask: boolean;
  fetchFn?: typeof fetch;
  root?: Pick<HTMLElement, 'dataset'>;
}

/**
 * 로그인 상태를 html에 달고, 바뀔 때마다 onChange를 부른다(처음 한 번 포함 — 받는 중이면 세션 없이).
 * refresh는 다시 묻는다(뒤로 가기로 돌아왔을 때 — 게임에서 로그인·기록이 바뀌었을 수 있다): 로그인 후 꼴은 답이 올 때까지 그대로 두고,
 * 늦게 온 옛 답은 버린다. logout은 signOut이 성공했을 때만 로그인 전으로(돌려주는 값 = 성공).
 * signedInElsewhere는 마지막으로 물은 뒤 로그인 기억이 새로 생기거나 다른 계정으로 바뀌었나(다른 탭·게임에서 로그인 — 로그인 창을 열지 말고 다시 물을 때).
 * 서버 로그인이 풀린 채 남은 같은 기억(401)이나 사라진 기억은 아니다 — 그때는 로그인 창을 연다.
 */
export function initAuth(
  onChange: (s: Session | null) => void,
  opts: AuthOptions,
): { refresh: () => void; logout: () => Promise<boolean>; signedInElsewhere: () => boolean } {
  const { storage, ask, fetchFn = defaultFetch, root = document.documentElement } = opts;
  root.dataset.authLive = '';
  let state: 'out' | 'loading' | 'in' | undefined;
  /** 물을 때마다 오른다 — 답은 마지막에 물은 것만 쓴다. */
  let asked = 0;
  /** 마지막으로 물을 때의 로그인 기억(번호:닉네임 — 없으면 빈 글자). */
  let askedWith = '';
  const memoryKey = (): string => {
    const a = rememberedAccount(storage);
    return a ? `${a.id}:${a.nickname}` : '';
  };
  const apply = (next: Session | null | 'loading'): void => {
    if (alive.aborted) return; // 게임이 이 문서를 이어받았다(site/handover.ts)
    state = next === 'loading' ? 'loading' : next ? 'in' : 'out';
    root.dataset.auth = state;
    onChange(next === 'loading' ? null : next);
  };
  const refresh = (): void => {
    if (alive.aborted) return;
    const n = ++asked;
    askedWith = memoryKey();
    const asking = ask ? getSession(storage, fetchFn) : null;
    if (!asking) return apply(null);
    if (state === undefined || state === 'out') apply('loading');
    void asking.then((s) => {
      if (n === asked) apply(s);
    });
  };
  refresh();
  return {
    refresh,
    logout: async () => {
      const ok = await signOut(storage, fetchFn);
      if (ok) {
        asked++;
        askedWith = '';
        apply(null);
      }
      return ok;
    },
    signedInElsewhere: () => {
      const now = memoryKey();
      return now !== '' && now !== askedWith;
    },
  };
}
