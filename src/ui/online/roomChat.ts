import type { RoomNews } from '../../online/room/client';
import { CHAT_MAX } from '../../online/room/parse';
import type { RoomView } from '../../online/room/protocol';
import { colorOf } from './seatColors';

/** 채팅의 한 줄. 색은 말할 때의 자리 색이다: 그 사람이 나가고 자리를 다른 사람이 받아도 지난 말은 그대로다. */
export interface ChatLine {
  /** null이면 방이 하는 말. */
  readonly nick: string | null;
  readonly color: string | null;
  readonly text: string;
}

/** 남겨 두는 지난 말. 방은 채팅을 저장하지 않아, 이 방에 들어온 뒤에 받은 것뿐이다. */
export const CHAT_KEEP = 100;

/**
 * 칸의 글을 방이 받는 길이로. 방은 이모지도 한 글자로 세므로 칸의 maxLength(UTF-16)로는 이모지가 섞이면 덜 들어간다.
 * maxLength처럼 넘친 만큼 방금 넣은 글(커서 앞)에서 뺀다: 가운데를 고치다 뒤의 글이 사라지지 않게.
 */
export function cutChat(text: string, caret: number): { text: string; caret: number } {
  const over = [...text].length - CHAT_MAX;
  if (over <= 0) return { text, caret };
  const before = [...text.slice(0, caret)], after = [...text.slice(caret)];
  const kept = before.slice(0, Math.max(0, before.length - over));
  const head = kept.join('');
  return { text: head + after.slice(0, CHAT_MAX - kept.length).join(''), caret: head.length };
}

/**
 * 방의 소식을 채팅에 잇는다(채팅에 쓸 것이 없으면 받은 목록 그대로). 화면이 아니라 방을 쥔 쪽이 부른다 — 차고나 레이스에 가 있는 동안의 말도 남게.
 * room = 지금 보이는 방, 방마다 빈 목록에서 시작한다.
 */
export function hearChat(log: readonly ChatLine[], news: RoomNews, room: RoomView, me: number): readonly ChatLine[] {
  const line = lineOf(news, room, me);
  return line ? [...log, line].slice(-CHAT_KEEP) : log;
}

function lineOf(news: RoomNews, { seats }: RoomView, me: number): ChatLine | undefined {
  const fromRoom = (text: string): ChatLine => ({ nick: null, color: null, text });
  if (news.t === 'chat') {
    const from = seats.find((s) => s.id === news.id);
    return { nick: news.nick, color: from ? colorOf(from) : null, text: news.text };
  }
  if (news.t === 'notice' && news.what === 'host') return fromRoom(news.id === me ? '방장이 되었습니다.' : `${news.nick} 님이 방장이 되었습니다.`);
  if (news.t === 'no' && news.why === 'chat') return fromRoom('채팅을 너무 빨리 보냈습니다. 잠시 뒤 다시 보내 주세요.');
  return undefined;
}
