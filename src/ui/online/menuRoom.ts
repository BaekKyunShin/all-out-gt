import type { LinkState, RoomEnd, RoomNews, RoomSay, RoomState } from '../../online/room/client';
import type { ChatLine } from './roomChat';

/** 화면이 보는 방 연결. link가 off면 끝난 것이고 why가 까닭이다(문구는 화면이 고른다). 끝날 때 보던 방은 room에 남는다. */
export interface RoomLinkView extends RoomState {
  /** 나가면 모습이 null이 되므로 까닭에 left는 없다. */
  link: Exclude<LinkState, { at: 'off' }> | { at: 'off'; why: Exclude<RoomEnd, 'left'>; retryAfterSec?: number };
  /** 방의 코드. 새 방이면 들어가고 나서 안다(그 전에는 null). */
  code: string | null;
  /** 방 주인의 닉네임. 로그인을 기다리는 초대(link.why가 login이고 room이 null)에서, 서버가 알려 줬을 때만 있다. */
  host?: string;
}

/** 화면이 쓰는 방 연결(App: RoomLink). 창이 보이는지 · 차와 트랙을 받는 중인지 · 저장된 차가 바뀐 것은 App과 RoomLink가 알아서 방에 알린다. */
export interface MenuRoom {
  /** 방을 만들어 들어간다. 만드는 중에 다시 눌러도 방은 하나다. */
  create(): void;
  /** 그 코드의 방에 들어간다(다른 방에 있었으면 나온다). 이미 그 방이면 그대로 있고, 끊겼거나 끝났으면 다시 해 본다. */
  enter(code: string): void;
  /** 다시 해 본다: 끊겼으면 바로 잇고(다시 연결), 끝났으면 그 방에 새로 들어간다(여기서 계속 · 다시 들어가기). 이어져 있거나 들어가는 중이면 그대로다. */
  retry(): void;
  /** 나간다. 끝난 까닭도 비운다. 대기실에서 물러나면 메뉴가 부른다. */
  leave(): void;
  /** 지금 모습. 방에 없으면 null. 바뀌지 않았으면 같은 객체다. */
  view(): RoomLinkView | null;
  /** 모습이 바뀔 때마다 부른다(지금 모습으로 먼저 부르지는 않는다). 돌려준 함수를 부르면 끊는다. */
  subscribe(fn: (view: RoomLinkView | null) => void): () => void;
  /** 방의 소식(출발 · 채팅 · 들어옴 등). 방이 바뀌어도 걸어 둔 채로 있다. */
  on(fn: (news: RoomNews) => void): () => void;
  /** 이 방에 들어온 뒤의 말(차고에 가 있는 동안의 말도). 소식(on)을 들을 때는 이미 들어 있고, 새 말이 없으면 같은 목록이다. */
  chat(): readonly ChatLine[];
  /** 지금 방으로 보낸다. false면 아무 데도 가지 않은 것이다(RoomClient.send). */
  send(msg: RoomSay): boolean;
  /** 차고에 들어가고 나온다(짝지어 부른다). 차고에서 넘겨 보는 차는 알리지 않고 나올 때 고른 차만 알린다: 지나친 차까지 친구들 PC가 받지 않게. */
  setGarage(on: boolean): void;
}
