import { ROOM_MAX } from '../../../online/room/protocol';
import { LIFE_MS } from '../../../online/room/state';
import { waitText } from '../../online/accountModel';
import type { RoomLinkView } from '../../online/menuRoom';
import { openDay } from '../../online/roomModel';
import { inLobby } from '../roomPlace';

/** 「친구와 레이스」 들어가기 화면의 순수 뷰모델: 초대 코드 칸의 입력, 방 연결의 모습 → 보일 것과 끝난 까닭의 말. DOM을 모른다. */

// ── 초대 코드 칸 ──

export const CODE_LEN = 6;

/** 친 숫자. wrong = 없는 방이라고 답받은 코드가 남아 있다: 견주어 보게 두고, 다음 숫자는 새 코드의 첫 숫자로 친다. */
export interface CodeField {
  readonly digits: string;
  readonly wrong: boolean;
}
export const EMPTY: CodeField = { digits: '', wrong: false };

export const typeDigit = ({ digits, wrong }: CodeField, digit: string): CodeField => ({ digits: ((wrong ? '' : digits) + digit).slice(0, CODE_LEN), wrong: false });
export const eraseDigit = ({ digits }: CodeField): CodeField => ({ digits: digits.slice(0, -1), wrong: false });

/** 숫자 키면 그 숫자. 값이 숫자가 아닐 때(Num Lock이 꺼진 숫자판, 숫자를 Shift로 치는 자판)는 자리로 읽되, Shift+1의 「!」는 숫자가 아니다. */
export function digitOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey'>): string | undefined {
  if (/^[0-9]$/.test(e.key)) return e.key;
  const [, row, digit] = /^(Digit|Numpad)([0-9])$/.exec(e.code) ?? [];
  return row === 'Digit' && e.shiftKey ? undefined : digit;
}

// ── 무엇을 보일까 ──

/** 까닭 화면의 버튼이 하는 일. retry는 방 연결의 retry()로, 끝난 그 일(들어가기 · 새 방 만들기)을 다시 한다. */
export type EndAct = 'create' | 'retry' | 'reload' | 'login' | 'menu';

/** 방에서 나왔거나 들어가지 못한 까닭: 제목 → 까닭이나 할 일(문장마다 하나, 줄은 문장 사이에서만 바뀐다) → 버튼 하나. */
export interface EndText {
  title: string;
  more: readonly string[];
  label: string;
  act: EndAct;
}

/** form = 들어가기 · wait = 들어가는 중 · room = 대기실로 갈 때 · end = 끝난 까닭. */
export type Entry = { at: 'form' } | { at: 'wait' } | { at: 'room' } | { at: 'end'; end: EndText };

/** 처음 잇기가 이만큼 실패하면 알린다. 열 번(3분 남짓)을 다 기다리게 하지 않되, 한 번 삐끗한 것은 말없이 넘긴다. 잇기는 뒤에서 계속한다. */
const TELL_AFTER = 2;

export function entryOf(view: RoomLinkView | null, now: number): Entry {
  if (!view) return { at: 'form' };
  if (inLobby(view)) return { at: 'room' };
  const { link, room } = view;
  if (link.at === 'again' && link.tries >= TELL_AFTER && link.nextAt !== null) return { at: 'end', end: DOWN };
  if (link.at !== 'off') return { at: 'wait' };
  // 로그인을 기다리는 초대: 대기실을 열려 하면 메뉴의 로그인 문이 계정 카드를 연다(이미 로그인했으면 이어서 들어간다)
  if (link.why === 'login' && !room) return { at: 'room' };
  return { at: 'end', end: endText(view, link, now) };
}

// ── 끝난 까닭의 말(설계 2-6, 시안 lab/roomEntry.html) ──

const MAKE = { label: '방 만들기', act: 'create' } as const;
const AGAIN = { label: '다시 시도', act: 'retry' } as const;
const SOLO = '혼자 하는 레이스는 지금도 할 수 있습니다.';
/** 있던 방이 닫혔다. */
const closed = (title: string): EndText => ({ title, more: ['새 방을 만들면 친구를 다시 초대할 수 있습니다.'], ...MAKE });
const DOWN: EndText = { title: '서버에 연결할 수 없습니다', more: ['잠시 뒤 다시 시도해 주세요.', SOLO], ...AGAIN };

function endText({ code, room }: RoomLinkView, { why, retryAfterSec }: Extract<RoomLinkView['link'], { at: 'off' }>, now: number): EndText {
  /** 새 방을 만들던 중이었다. */
  const making = code === null;
  switch (why) {
    case 'idle':
      return closed('오랫동안 레이스가 없어 방이 닫혔습니다');
    case 'expired':
      return closed(`만든 지 ${LIFE_MS / 3_600_000}시간이 지나 방이 닫혔습니다`);
    case 'missing':
      return { title: '방을 찾을 수 없습니다', more: ['이미 닫힌 방일 수 있습니다.', '친구에게 새 초대 링크를 받거나 방을 직접 만들어 보세요.'], ...MAKE };
    case 'full':
      return { title: '방이 가득 찼습니다', more: [`한 방에는 ${ROOM_MAX}명까지 들어갈 수 있습니다.`, '자리가 나면 다시 시도해 주세요.'], ...AGAIN };
    case 'kicked':
      return room
        ? { title: '방장이 나를 방에서 내보냈습니다', more: ['이 방에는 다시 들어갈 수 없습니다.'], ...MAKE }
        : { title: '이 방에는 다시 들어갈 수 없습니다', more: ['방장이 내보낸 적이 있는 방입니다.'], ...MAKE };
    case 'replaced':
      return {
        title: '다른 창이나 PC에서 같은 계정으로 들어왔습니다',
        more: ['같은 계정으로는 한 곳에서만 달릴 수 있습니다.', '이 창에서 이어서 하려면 아래 버튼을 눌러 주세요.'],
        label: '여기서 계속',
        act: 'retry',
      };
    case 'version':
      return { title: '게임이 새 버전으로 바뀌었습니다', more: making ? [] : ['새로 고침하면 이 방으로 바로 돌아옵니다.'], label: '새로 고침', act: 'reload' };
    case 'login':
      return { title: '로그아웃되어 방에서 나왔습니다', more: ['다시 로그인하면 이 방으로 돌아옵니다.'], label: '로그인', act: 'login' };
    case 'account':
      return { title: room ? '계정이 바뀌어 방에서 나왔습니다' : '계정이 바뀌었습니다', more: ['지금 계정으로 다시 들어갈 수 있습니다.'], label: '다시 들어가기', act: 'retry' };
    case 'budget': {
      const day = openDay(now);
      const [title, again] = making
        ? ['이용이 많아 지금은 새 방을 만들 수 없습니다', `${day} 오전 9시부터 다시 만들 수 있습니다.`]
        : ['이용이 많아 지금은 방에 들어갈 수 없습니다', `${day} 오전 9시부터 다시 할 수 있습니다.`];
      return { title, more: [again, SOLO], label: '메뉴로', act: 'menu' };
    }
    case 'limited':
      return { title: making ? '지금은 새 방을 만들 수 없습니다' : '지금은 방에 들어갈 수 없습니다', more: [`${waitText(retryAfterSec)} 뒤 다시 시도해 주세요.`], ...AGAIN };
    case 'flood':
      return { title: '연결이 끊겼습니다', more: ['잠시 뒤 다시 시도해 주세요.'], ...AGAIN };
    case 'auth':
    case 'server':
    case 'offline':
      return DOWN;
  }
}
