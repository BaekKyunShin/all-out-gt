/**
 * 로그인 상태(화면만). 서버는 아직 없다: getSession()은 늘 null이고, 페이지는 로그인 전 화면으로 그린다.
 *
 * 상태는 html[data-auth="out"|"loading"|"in"] 하나로 보인다. 머리띠의 「로그인」 버튼 · 계정 메뉴, 내 기록 카드, 기록 띠의 최고 랩 칸이 이 값을 따른다.
 * loading = 「내 기록」을 서버에 묻는 중(계정 기록 설계 5절 — 로그인 기억이 있을 때만 묻는다). 지금은 미리보기에서만 생긴다(Task 4.1이 붙인다).
 * 미리보기(html[data-preview])에서만 'preview:auth' 이벤트로 로그인 후 화면을 예시 값으로 그려 볼 수 있다.
 * 미리보기 스위처와의 약속(세 시안 같음):
 * - 'preview:auth' 리스너는 초기화 때 html[data-preview]가 있을 때만 붙인다. 실제 사이트(data-preview 없음)는 아예 듣지 않는다.
 * - 리스너를 붙인 뒤 'auth:ready'를 한 번 보낸다(스위처가 지금 상태를 다시 보낸다).
 * - 'auth:change'(detail {in:false})는 사이트 안에서 사용자가 로그아웃할 때만. 첫 그리기·미리보기 변경 때는 보내지 않는다(?auth=in 링크가 그대로 열린다).
 *   window.dispatchEvent(new CustomEvent('preview:auth', { detail: { session: { nickname: 'GT_레이서' }, laps: { coast: 68412, city: 64905 }, label: '미리보기 예시' } }))
 *   laps는 트랙 id → ms(0 < ms < 한 시간)만 받는다. detail.session이 null이면 로그인 전으로 돌아간다. detail.loading이 true면 받는 중.
 *
 * 서버가 생기면 할 일: getSession()이 세션 API(쿠키)를 읽고, 로그인 버튼이 로그인 창으로 가고, 로그아웃이 세션을 끊는다.
 */
import { formatLapTime } from '../src/ui/hud/format';

/** 보여 줄 서킷과 순서(site/returning.ts와 같다). */
const TRACKS: [id: TrackId, ko: string][] = [
  ['coast', '크레센트 베이'],
  ['city', '네오 시티'],
];
export type TrackId = 'coast' | 'city';

/** 한 랩이 이보다 길면 깨진 값으로 본다(한 시간). */
export const LAP_MAX_MS = 3_600_000;

export interface Session {
  nickname: string;
  /** 계정에 남은 트랙별 최고 랩(ms). */
  laps: Partial<Record<TrackId, number>>;
  /** 미리보기에서만: 예시 값이라는 표시(없으면 「예시」). */
  label?: string;
}

export interface AccountLap {
  track: TrackId;
  name: string;
  ms: number;
  time: string;
}

/** 지금 로그인한 사람. 서버가 없으니 늘 null(TODO: 세션 API). */
export function getSession(): Session | null {
  return null;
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

/**
 * 'preview:auth' 이벤트의 detail을 세션으로. 미리보기가 아니면 무시(undefined = 바꾸지 않음).
 * loading이 true면 받는 중('loading'), session이 null이면 로그아웃(null). laps는 detail.laps(트랙 id → ms), label은 detail.label.
 */
export function sessionFromPreview(detail: unknown, isPreview: boolean): Session | null | 'loading' | undefined {
  if (!isPreview || !detail || typeof detail !== 'object') return undefined;
  const d = detail as { session?: unknown; laps?: unknown; label?: unknown; loading?: unknown };
  if (d.loading === true) return 'loading';
  if (d.session === null) return null;
  if (!d.session || typeof d.session !== 'object') return undefined;
  const nickname = cleanNickname((d.session as { nickname?: unknown }).nickname);
  if (!nickname) return undefined;
  const raw = d.laps && typeof d.laps === 'object' ? (d.laps as Record<string, unknown>) : {};
  const laps: Session['laps'] = {};
  for (const [id] of TRACKS) {
    const ms = parseLap(raw[id]);
    if (ms !== null) laps[id] = ms;
  }
  const label = typeof d.label === 'string' && d.label.trim() ? [...d.label.trim()].slice(0, 20).join('') : undefined;
  return label ? { nickname, laps, label } : { nickname, laps };
}

/** 계정 기록: 보이는 서킷 순서대로 [트랙, 랩]. */
export function accountLaps(s: Session): AccountLap[] {
  const out: AccountLap[] = [];
  for (const [id, name] of TRACKS) {
    const ms = s.laps[id];
    if (ms !== undefined) out.push({ track: id, name, ms, time: formatLapTime(ms) });
  }
  return out;
}

/** 계정 기록 가운데 가장 빠른 랩. */
export function accountBest(s: Session): AccountLap | null {
  return accountLaps(s).reduce<AccountLap | null>((top, l) => (!top || l.ms < top.ms ? l : top), null);
}

/**
 * 로그인 상태를 html에 달고, 바뀔 때마다 onChange를 부른다(처음 한 번 포함).
 * 미리보기(초기화 때 html[data-preview])에서만 'preview:auth'를 듣고, 듣기 시작했다고 'auth:ready'를 한 번 알린다.
 * logout은 지금은 화면만 로그인 전으로 돌린다(TODO: 세션 끊기). 사용자가 로그아웃할 때만 'auth:change'를 보낸다.
 */
export function initAuth(onChange: (s: Session | null) => void): { logout: () => void; current: () => Session | null } {
  const root = document.documentElement;
  let session = getSession();
  /** 받는 중(loading)이면 세션은 아직 없다(로그인 전 꼴로 그리고 html[data-auth='loading']이 카드를 빈 꼴로 바꾼다). */
  const apply = (s: Session | null | 'loading'): void => {
    session = s === 'loading' ? null : s;
    root.dataset.auth = s === 'loading' ? 'loading' : s ? 'in' : 'out';
    onChange(session);
  };
  apply(session);
  if (root.hasAttribute('data-preview')) {
    addEventListener('preview:auth', (e) => {
      const next = sessionFromPreview((e as CustomEvent<unknown>).detail, true);
      if (next !== undefined) apply(next);
    });
    dispatchEvent(new Event('auth:ready'));
  }
  return {
    logout: () => {
      apply(null);
      dispatchEvent(new CustomEvent('auth:change', { detail: { in: false } }));
    },
    current: () => session,
  };
}
