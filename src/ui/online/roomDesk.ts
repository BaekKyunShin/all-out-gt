import { listen, tell } from '../../online/room/listeners';
import type { RoomView } from '../../online/room/protocol';
import { isMac } from '../kit/platform';
import { classCapOf } from './classLimit';
import type { MenuRoom } from './menuRoom';
import { lobbyView, type AiRacer, type Lobby, type LobbyFocus, type LobbyRow, type LobbyUi, type LobbyView } from './roomModel';
import { arrived, canAskNow, carChosen, chatScrolled, copied, focusOn, limited, nextChange, pressEnter, pressEsc, seeRoom, stood, type LobbyAct, type Pressed } from './roomPress';

/** 방의 AI들을 뽑는다(MenuOnline.roomAi). */
type AiOf = (room: RoomView) => readonly AiRacer[];

/**
 * 대기실의 상태(LobbyUi · 치던 채팅 글)를 쥔 것. 화면보다 오래 산다: 차고에 가 있는 동안에도 방을 보고 있어야 준비가 풀린 까닭이 남고,
 * 연결이 끊겨 채팅 칸이 걷혀도 치던 글이 남는다. 새로 들어간 방이면 모두 처음부터다.
 * 규칙은 roomModel · roomPress에 있고 여기서는 지금 방과 지금 시각을 넣어 부르기만 한다.
 */
export class RoomDesk {
  ui: LobbyUi;
  /** 치던 채팅 글. */
  draft = '';
  /** 이 방에 들어와 그래픽 품질을 한 번 물었다(roomQuality). */
  advised = false;
  private readonly link: MenuRoom;
  private readonly aiOf: AiOf;
  private lobby: Lobby | null;
  /** 대기실에 마지막으로 보인 사람마다의 우승 횟수. */
  private wins = new Map<LobbyFocus, number>();
  /** 대기실 화면이 마지막으로 섰을 때의 판 번호. */
  private raceNo: number | undefined;
  private readonly watchers = new Set<(v: void) => void>();

  constructor(link: MenuRoom, aiOf: AiOf) {
    this.link = link;
    this.aiOf = aiOf;
    this.lobby = this.read();
    this.ui = stood(Date.now());
    link.subscribe(() => this.roomChanged());
    link.on((news) => {
      if (news.t === 'no' && news.why === 'budget') this.ui = limited(this.ui, Date.now());
      this.lobby = this.read(); // 채팅은 방의 모습이 아니라 소식으로 온다
      tell(this.watchers, undefined);
    });
  }

  /** 그릴 대기실. 아직 방을 받지 못했으면 null. */
  view(): LobbyView | null {
    return this.lobby && lobbyView(this.lobby, this.ui, Date.now());
  }

  /** 바뀔 때마다 부른다(방 · 소식 · 누른 것). 돌려준 함수를 부르면 끊는다. */
  watch(fn: () => void): () => void {
    return listen(this.watchers, fn);
  }

  /** 방이 그대로여도 다시 그려야 할 때까지 남은 시간(ms). 없으면 null. */
  nextChange(): number | null {
    const now = Date.now(), at = nextChange(this.ui, now);
    return at === null ? null : at - now;
  }

  /** 대기실 화면이 섰다(그리기 전에 부른다). 지난번에 선 뒤로 새 판이 열렸으면 그 판에서 돌아온 것이다. */
  arrived(): void {
    const raceNo = this.lobby?.room.raceNo;
    this.ui = arrived(this.ui, Date.now(), raceNo !== this.raceNo);
    this.raceNo = raceNo;
  }

  /** 이 줄들을 그린다. 마지막으로 보인 뒤로 우승이 늘어난 줄과 그때의 횟수를 돌려준다(처음 보는 사람은 늘어난 것이 아니다). */
  winsShown(rows: readonly LobbyRow[]): ReadonlyMap<LobbyFocus, number> {
    const rose = new Map<LobbyFocus, number>();
    for (const { key, ai, wins } of rows) {
      if (ai) continue;
      const was = this.wins.get(key), now = wins ?? 0;
      if (was !== undefined && now > was) rose.set(key, was);
      this.wins.set(key, now);
    }
    return rose;
  }

  focus(key: LobbyFocus): void {
    this.set(focusOn(this.ui, key));
  }

  /** 차 고르기를 끝냈다(대기실로 돌아가기 전에 부른다). */
  carChosen(): void {
    this.set(carChosen(this.ui, Date.now()));
  }

  /** 포커스한 것을 누른다. 화면이 할 일을 돌려준다. */
  enter(): LobbyAct | null {
    return this.lobby && this.press(pressEnter(this.lobby, this.ui, Date.now()));
  }

  esc(): LobbyAct | null {
    return this.lobby && this.press(pressEsc(this.ui, Date.now()));
  }

  copied(ok: boolean): void {
    this.set(copied(this.ui, ok, Date.now()));
  }

  /** 지금 대기실을 끊고 딴것을 물어도 되나. */
  canAsk(): boolean {
    return this.lobby !== null && canAskNow(this.lobby, this.ui, Date.now());
  }

  /** 채팅의 지난 말을 올려 보거나 바닥으로 왔다. */
  scrolled(atBottom: boolean): void {
    this.set(chatScrolled(this.ui, this.link.chat(), atBottom));
  }

  private press({ ui, act }: Pressed): LobbyAct | null {
    this.set(ui);
    return act;
  }

  private set(ui: LobbyUi): void {
    if (ui === this.ui) return;
    this.ui = ui;
    tell(this.watchers, undefined);
  }

  private roomChanged(): void {
    const before = this.lobby, now = Date.now();
    this.lobby = this.read();
    if (before && this.lobby) this.ui = seeRoom(this.ui, before, this.lobby, now);
    else {
      this.ui = stood(now);
      this.draft = '';
      this.advised = false;
      this.wins.clear();
    }
    tell(this.watchers, undefined);
  }

  private read(): Lobby | null {
    const view = this.link.view();
    if (!view?.room || view.you === null) return null;
    const { room, you, link } = view;
    return { room, me: you, link, cap: classCapOf(room.config.classes), ai: this.aiOf(room), chat: this.link.chat(), origin: globalThis.location?.origin ?? '', mac: isMac() };
  }
}

const desks = new WeakMap<MenuRoom, RoomDesk>();

/** 그 방 연결의 대기실 상태(처음 부를 때 만들고, 방 연결과 함께 산다). */
export function deskOf(link: MenuRoom, aiOf: AiOf): RoomDesk {
  let desk = desks.get(link);
  if (!desk) desks.set(link, (desk = new RoomDesk(link, aiOf)));
  return desk;
}
