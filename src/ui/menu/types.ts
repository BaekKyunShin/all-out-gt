import type { TimeOfDay, Weather } from '../../data/conditions';
import type { AccountState } from '../../online/account';
import type { Api, BoardCourse, RivalQuery } from '../../online/api';
import type { RoomView } from '../../online/room/protocol';
import type { QualityLevel } from '../../render/core/quality';
import type { GhostStore } from '../../save/ghostStore';
import type { RaceStore } from '../../save/raceStore';
import type { SaveStore } from '../../save/store';
import type { CarSpec } from '../../sim/vehicle/types';
import type { FocusMark, FocusScope } from '../kit/focus';
import type { Prompt } from '../kit/promptBar';
import type { AccountIntent } from '../online/accountModel';
import type { MenuRoom } from '../online/menuRoom';
import type { AiRacer } from '../online/roomModel';

export type { AccountIntent } from '../online/accountModel';

export type MenuScreen =
  | 'title'
  | 'main'
  | 'garage'
  | 'setup'
  | 'challenge'
  | 'records'
  | 'settings'
  | 'credits'
  | 'pause'
  | 'results'
  | 'quality'
  | 'account'
  | 'leaderboard'
  | 'friends'
  | 'room';

/** 달리는 종류: 레이스, 또는 기록 도전(혼자 한 바퀴 — 내 최고 기록과 대결). */
export type RaceKind = 'race' | 'challenge';

/** 출발 전 품질 안내: 지금 품질과 권할 단계(src/app/qualityAdvice.ts). */
export interface QualityAdvice {
  current: QualityLevel;
  advice: QualityLevel;
}

/** 메뉴가 게임(App)에 시키는 일. */
export interface MenuHandlers {
  /** 차고에서 차·색을 고를 때(배경의 차를 바꿔 보여 준다). */
  preview(carId: string, paint?: number): void;
  /** 출발. */
  start(): void;
  /** 기록 도전 출발(마지막으로 고른 차·트랙·조건으로 혼자 한 바퀴). */
  startChallenge(): void;
  /** 다시 시작(결과·일시정지). 기록 도전이면 짧은 신호등부터(⌫와 같은 길). */
  restart(): void;
  /** 메뉴로 돌아왔을 때(게임을 메뉴 배경 상태로). */
  backToMenu(): void;
  /** 일시정지 해제. */
  resume(): void;
  /** Esc로 멈출 수 있는 상태인지(레이스 중). */
  canPause(): boolean;
  pause(): void;
  /** 화면이 바뀔 때: 배경 카메라 구도를 그 화면에 맞춘다. */
  stage(screen: MenuScreen): void;
  /** 레이스 설정에서 시간대·날씨를 고를 때: 배경 장면에 바로 적용한다. */
  previewConditions(timeOfDay: TimeOfDay, weather: Weather): void;
  /** 레이스 설정에서 트랙을 고를 때: 배경 장면을 그 트랙으로 바꾼다(빠르게 넘기면 게임 쪽이 마지막 것만, 가림막 아래서). */
  previewTrack(trackId: string): void;
  /** 지금 진행 중인 레이스 요약(일시정지 화면에 보여 준다). 레이스 중이 아니면 없음. */
  raceInfo?(): RaceInfo | undefined;
  /** 지금(또는 방금 끝난) 판의 종류: 결과 화면의 L과 「트랙·차 바꾸기」로 가는 곳이 다르다. 없으면 레이스. */
  raceKind?(): RaceKind;
  /** 떠 있는 결과 판(HUD) 맨 아래에 이 단추들을 놓는다(결과 화면이 열릴 때마다 — 같은 것이면 그대로 둔다). */
  resultActions?(actions: readonly Prompt[]): void;
  /**
   * 지금 계정의 기록 사본(메인 카드·레이스 설정의 최고 랩, 기록 화면, 기록 도전 설정의 목표 줄·저장 경고).
   * 로그인 전이면 없다 — 손님은 기록을 남기지 않는다(빈 기록으로 보인다).
   */
  records?(): MenuRecords | undefined;
  /**
   * 기록 화면의 「내 기록」 받기(계정 기록 설계 4절 — App: recordsLoadOf): 이 PC에 그 계정의 사본이 아직 없을 때만 값이 있다 — 처음 받는 중(빈 막대) ·
   * 못 받음(한 줄 + 다시 불러오기). 사본이 있으면 undefined(사본을 그대로 보인다). 이 함수가 없으면 늘 사본 그대로.
   */
  recordsLoad?(): RecordsLoad | undefined;
  /**
   * 「내 기록」 받기 상태가 바뀔 수 있을 때마다 부른다(App: RecordSync.subscribe — 같은 값으로 다시 부를 수도 있다). 기록 화면이 recordsLoad를
   * 다시 읽어 그린 것과 다르면 다시 그린다(받는 중 → 채움 · 못 받음 → 다시 불러오기 → 받는 중). 돌려주는 함수로 끊는다.
   */
  onRecordsLoad?(fn: () => void): () => void;
  /**
   * 출발 전 품질 안내: 이 PC에 낮출 단계를 권할 때만 값이 있다. 없으면(또는 이 함수가 없으면) 바로 출발.
   * starting = 지금 출발하려 한다: 아직 다 재지 못했으면 그 자리에서 잠깐 잰다.
   */
  qualityAdvice?(starting?: boolean): QualityAdvice | undefined;
  /** 품질을 낮추고 다시 열어 바로 출발한다(App). kind = 출발하려던 종류(다시 열린 뒤 그것으로 출발). 친구 방에서 물은 것이면 room: 출발하지 않고 그 방으로 돌아온다. */
  applyQuality?(level: QualityLevel, kind: RaceKind | 'room'): void;
  /** 페이지를 다시 연다(게임이 새 버전으로 바뀌어 친구 방에서 나왔을 때의 「새로 고침」). 돌아갈 방이 있으면 다시 열린 뒤 그 방으로 간다. */
  reload?(): void;
  /**
   * 설정에서 메인으로 나왔다(메인을 그린 뒤). 바꾼 그래픽 품질이 있으면 App이 페이지를 다시 열어 적용하고, 다시 열린 메인을 mark(지금 포커스 자리)로 연다.
   */
  leftSettings?(mark: FocusMark | null): void;
  /** 이 브라우저가 전체 화면을 지원하는가(아니면 조작 안내 줄의 F를 숨긴다). */
  canFullscreen?(): boolean;
  /** 지금 전체 화면인가(조작 안내 줄의 F가 「전체 화면」인지 「전체 화면 끄기」인지). */
  isFullscreen?(): boolean;
  /** 전체 화면이 켜지거나 꺼질 때마다 부른다(메뉴가 살아 있는 동안 — 끊지 않는다). */
  onFullscreen?(fn: () => void): void;
  /** 전체 화면 켜고 끄기(F 키와 같은 일). */
  toggleFullscreen?(): void;
  /** 타이틀에서 시작했다(그 키·클릭 안에서 부른다 — 랜딩에서 켜지 못했으면 이때 전체 화면을 켠다). */
  titleStart?(): void;
  /** 게임에서 나가 첫 페이지(랜딩)로 간다. 없으면(시험·옛 경로) 타이틀과 메인에 나가는 길이 없다. */
  leave?(): void;
  /**
   * 자동 주행 실행(주소 autopilot — 시험·데모): 로그인 전 기록 도전도 저장하지 않는 메모리 사본으로 달려(App), 기록 도전 다시 시작(결과·일시정지의 ⌫)이
   * 로그인 문을 지나지 않는다(주행 중 ⌫와 같다).
   */
  readonly autopilot?: boolean;
  /**
   * 온라인 기록판(계정 화면 · 랭킹 화면이 쓴다). 없으면(시험·옛 경로) 두 화면으로 가는 길이 없다(openAccount·openLeaderboard가 아무 일도
   * 하지 않고, 결과 화면 · 기록 도전 설정 · 기록 화면에 L이 없다).
   */
  readonly online?: MenuOnline;
}

/** 메뉴가 읽는 계정 사본(App: AccountRecords.current — 기록 도전 · 레이스). */
export interface MenuRecords {
  readonly ghosts: GhostStore;
  readonly race: Pick<RaceStore, 'best' | 'stats' | 'persistent'>;
}

/** 기록 화면의 「내 기록」 받기 상태(사본이 없을 때): 받는 중 · 못 받음 + 다시 받기. */
export interface RecordsLoad {
  readonly state: 'loading' | 'failed';
  /** 「다시 불러오기」(못 받음 — App: RecordSync.sync). */
  retry(): void;
}

/** 랭킹에서 고른 상대: 그 탭의 요청(코스 · 등급 carClass — 없으면 전체 · 닉네임) + 고른 줄의 랩. */
export interface RivalChoice extends RivalQuery {
  /** 고른 랭킹 줄의 랩(ms). 서버는 그사이 더 빨라진 기록을 줄 수 있다(받은 랩은 RivalView.lapMs). */
  lapMs: number;
}

/** loading = 받는 중 · 되살리는 중, ready = 겨룰 수 있다, failed = 못 받았거나 되살리지 못했다(내 최고 기록과 겨룬다). */
export type RivalState = 'loading' | 'ready' | 'failed';

/** 기록 도전 설정 목표 줄이 그리는 상대. */
export interface RivalView {
  choice: RivalChoice;
  state: RivalState;
  /** 받은 기록의 랩(ms) — 받기 전엔 없다. */
  lapMs?: number;
  /** 받은 기록의 차 — 받기 전엔 없다. */
  carId?: string;
}

/**
 * 온라인 기록판 — 화면은 게임을 모르고 이것만 안다. 계정 화면(로그인·계정 만들기·계정 지우기)이 api·account·loggedIn을,
 * 기록 도전 결과 화면이 resultShown·onResult·challengeCourse(L 키 — 랭킹)를, 랭킹 화면이 api.board·account·onUploaded·rival.choose(줄 고르기)를,
 * 설정 화면의 「계정」 줄이 api.logout·account를, 손님 꼴(레이스 결과의 L 로그인 · 메인의 다음 레이스 카드 · 로그인 문 — isGuest)이 account를 쓴다.
 */
export interface MenuOnline {
  readonly api: Pick<Api, 'nickname' | 'signup' | 'login' | 'logout' | 'deleteAccount' | 'board'>;
  readonly account: Pick<AccountState, 'nickname' | 'id' | 'lastNickname' | 'set' | 'clear' | 'stamp' | 'clearIf' | 'subscribe'>;
  /**
   * 로그인·계정 만들기에 성공한 뒤(account.set 다음): 못 올린 기록을 올린다 — 결과 판의 판이 아직 올라가지 않았으면 그 판부터
   * (App afterLogin: uploader.flush(game.onlineRun())).
   */
  loggedIn(): void;
  /** 계정을 지운 뒤(서버가 지우고 로그인 상태를 지운 다음): 그 계정의 이 PC 사본을 지운다(App: AccountRecords.deleteAccountData). */
  accountDeleted(id: number): void;
  /** 기록 도전 결과 판이 떠 있는지. */
  resultShown(): boolean;
  /** 결과 판이 뜨거나 사라질 때마다 부른다(결과 화면이 조작 안내 줄의 L을 고친다). 돌려주는 함수로 끊는다. */
  onResult(fn: () => void): () => void;
  /**
   * 지금(또는 방금 끝낸) 기록 도전의 코스 — 결과 화면의 「L 랭킹」가 연다. 결과 판의 올림 상태가 아니라 게임의 기록 도전 설정에서 읽는다
   * (저장하지 못한 판 · 올리지 않는 판에서도 맞게). 기록 도전 중이 아니면 undefined.
   */
  challengeCourse(): BoardCourse | undefined;
  /**
   * 기록 도전 기록이 순위표에 올라갈 때마다(올리기 답이 순위 — App: uploader.onRank) 그 판의 코스를 알린다. 랭킹 화면이 보고 있는 코스면
   * 한 번 더 묻는다(로그인 문을 지나 연 랭킹 화면의 첫 답에는 막 올리기 시작한 내 줄이 없을 수 있다). 돌려주는 함수로 끊는다.
   */
  onUploaded(fn: (course: BoardCourse) => void): () => void;
  /**
   * 기록 도전에서 겨룰 상대(남의 기록 — App: Game.rival 그대로): 랭킹에서 줄을 고르면 choose(받기 · 되살리기를 시작한다, undefined = 지움 · 내 최고 기록과
   * 겨룸), 설정 화면의 목표 줄은 view(지금 고른 상대와 그 상태)를 그리고 subscribe로 바뀔 때마다 다시 그린다(돌려준 함수로 끊는다).
   * 지우는 때: 설정 화면에서 사람이 코스(트랙 · 날씨의 노면)를 바꿀 때, 메뉴가 기록 도전 밖(메인 · 타이틀 · 기록 화면)에 닿을 때, 계정이 바뀔 때(App).
   */
  readonly rival: {
    choose(c: RivalChoice | undefined): void;
    view(): RivalView | undefined;
    subscribe(fn: () => void): () => void;
  };
  /** 친구 방 연결(화면이 바뀌어도 이어져 있다). 없으면(시험) 방으로 가는 길이 없다: 메인에 「친구와 레이스」가 없다. */
  readonly room?: MenuRoom;
  /** 방의 AI들을 뽑는다(room.ai의 차례대로, App: lobbyAi). 방은 번호만 알고, 드라이버와 차는 저마다의 PC가 똑같이 뽑는다. room이 있으면 있다. */
  readonly roomAi?: (room: RoomView) => readonly AiRacer[];
}

/** 진행 중인 레이스 요약. */
export interface RaceInfo {
  /** 플레이어 순위와 전체 차 수. */
  position: number;
  total: number;
  /** 지금 랩(1부터)과 전체 랩 수. */
  lap: number;
  laps: number;
  /** 이번 레이스에서 낸 내 최고 랩(ms). */
  bestLapMs?: number;
  /** 기록 도전이면 'challenge'(일시정지 한 줄은 목표 · 지금 차이). 없으면 레이스. */
  kind?: RaceKind;
  /** 기록 도전: 이번 판이 겨루는 기록(ms). 첫 판이면 없음. */
  targetMs?: number;
  /** 기록 도전: 지금 시간 차(ms, 음수 = 앞섬). 출발 전·첫 판이면 없음. */
  gapMs?: number;
}

/** 화면 모듈이 메뉴에게서 받는 것: 저장 데이터·고른 차·화면 전환·게임 동작. */
export interface MenuContext {
  readonly save: SaveStore;
  /** 게임 쪽 동작(대부분은 아래 도우미로 충분하다). */
  readonly on: MenuHandlers;
  /** 포커스 범위: 목록을 다시 그린 뒤 `focus.refresh()`, 특정 항목으로 옮길 때 `focus.focus(el)`. */
  readonly focus: FocusScope;
  /** 지금 고른 차(그 색은 paintFor(save.data, car.id)). */
  readonly car: CarSpec;
  readonly carIndex: number;
  /** 다른 화면으로. 지금 화면과 포커스 자리는 이력에 남아, 뒤로 가면 여기로 돌아온다. */
  go(screen: MenuScreen): void;
  /**
   * 계정 화면을 연다(go와 같이 이력에 남아 닫으면 온 화면으로 — 결과 화면에서 열어도 게임을 메뉴로 돌리지 않는다).
   * login = 로그인(이 기기에서 로그인한 적이 없으면 계정 만들기 탭), delete = 계정 지우기(로그인했을 때만).
   * 온라인 기록판이 없으면(on.online 없음) 또는 로그인 전의 delete면 아무 일도 하지 않는다.
   * 로그인 문(손님이 기록 도전·기록·랭킹·친구 방을 열려 함)은 메뉴가 스스로 연다 — then이 있는 의도.
   */
  openAccount(intent: AccountIntent): void;
  /** 계정 화면이 열린 까닭(마지막 openAccount · 로그인 문). 계정 화면만 읽는다. */
  readonly accountIntent: AccountIntent;
  /**
   * 할 일을 마친 계정 화면을 닫는다(로그인 성공 · 다른 탭 로그인 · 계정 지우기 끝 — Esc는 back): 로그인 문으로 열었으면 가려던 화면으로
   * (계정 화면은 이력에 남지 않는다), 아니면 온 화면으로. 계정 화면만 부른다.
   */
  closeAccount(): void;
  /**
   * 랭킹 화면을 연다(openAccount와 같이 이력에 남아 Esc로 온 화면으로 — 결과 화면에서 열어도 게임을 메뉴로 돌리지 않는다).
   * course = 볼 코스(트랙 × 노면). 온라인 기록판이 없으면(on.online 없음) 아무 일도 하지 않는다.
   */
  openLeaderboard(course: BoardCourse): void;
  /** 랭킹 화면이 볼 코스(마지막 openLeaderboard — 열 때마다 새 객체). 랭킹 화면만 읽는다. 한 번도 열지 않았으면 undefined. */
  readonly boardCourse: BoardCourse | undefined;
  /**
   * 그 코스(트랙 × 노면)의 기록 도전 설정을 연다 — 랭킹에서 줄을 고른 뒤(상대는 화면이 먼저 고른다, 1-c 설계 2-1). 트랙을 그 트랙으로, 날씨를 그 노면에 맞추고
   * (weatherFor) 포커스는 출발. 랭킹 화면은 이력에 남지 않는다(설정이 그 자리를 갈음한다). 결과 화면에서 연 랭킹이면 「M 트랙·차 바꾸기」(toSetup)와 같은 길.
   * 랭킹 화면만 부른다.
   */
  openChallenge(course: BoardCourse): void;
  /** 뒤로(Esc/Backspace와 같다): 온 화면으로 돌아가 떠날 때의 항목에 포커스를 둔다. */
  back(): void;
  /**
   * 지금 화면을 조용히 처음부터 다시 그린다 — 화면의 짜임이나 보이는 값이 통째로 바뀔 때(기록 화면의 「내 기록」 받는 중 → 채움 · 사본에 답이 합쳐짐).
   * 진입 연출 없이(이미 보이던 트랙 지도도 다 그린 꼴로), 이력·스크롤은 그대로, 포커스는 같은 자리(짜임이 같을 때 — 아니면 그 화면의 처음 포커스). 메뉴가 숨어 있으면 아무 일도 없다.
   * 사람이 값 하나를 바꿀 때는 쓰지 않는다(바뀐 곳만 고친다).
   */
  redraw(): void;
  /** 차와 색을 다 골랐다: 온 화면(준비하던 설정 · 대기실)을 그 화면의 처음 포커스로 연다. 차 고르기는 이력에 남지 않는다 — 설정의 뒤로는 설정을 연 화면이다. */
  carDone(): void;
  /** 차를 고른다: 저장 + 배경 미리보기. */
  selectCar(index: number): void;
  /** 지금 고른 차의 색을 고른다(PAINTS의 번호): 저장 + 배경 미리보기. */
  selectPaint(index: number): void;
  /** 출발(메뉴를 숨기고 레이스 시작). 게임이 낮은 품질을 권하면 먼저 품질 안내 화면으로 간다(그 화면에서 부르면 바로 출발). */
  startRace(): void;
  /** 기록 도전 출발. 품질 안내는 startRace와 같다. */
  startChallenge(): void;
  /**
   * 지금 준비 중인 종류: 마지막으로 연 설정 화면이 레이스 설정이면 'race', 기록 도전이면 'challenge'(메인·타이틀에 닿으면 'race').
   * 차를 다 고르면(carDone) 그 설정 화면으로 돌아가고, 품질 안내가 그 종류로 출발한다. 친구 방에 있으면 'room' — 차고도 레이스 설정도 그 방의 것이고
   * 대기실로 돌아간다.
   */
  readonly preparing: RaceKind | 'room';
  /** 다시 시작(결과·일시정지). */
  restart(): void;
  /** 메뉴(메인 화면)로. */
  toMenu(): void;
  /** 일시정지·결과의 「트랙·차 바꾸기」: 게임을 메뉴 배경으로 돌리고 그 종류의 설정 화면을 연다. */
  toSetup(kind: RaceKind): void;
  /** 일시정지 해제. */
  resume(): void;
  /** 조작 안내 줄을 바꾼다(화면 안에서 상태에 따라 달라질 때). */
  setPrompts(prompts: readonly Prompt[]): void;
}

/** 화면 모듈이 돌려주는 것. */
export interface ScreenHandle {
  /** 조작 안내 줄에 보일 키(이 화면에서 쓸 수 있는 것만). */
  prompts: readonly Prompt[];
  /**
   * 처음 포커스할 항목(없으면 화면의 첫 포커스 가능 항목, false면 아무 항목에도 두지 않는다 — 읽는 화면).
   * 뒤로 가기로 돌아온 화면이면 떠날 때의 자리가 먼저다.
   */
  focus?: HTMLElement | null | false;
  /** 공통 처리(포커스 이동·선택·뒤로)보다 먼저 키를 받는다. 처리했으면 true. */
  onKey?(e: KeyboardEvent): boolean;
  /** 화면이 치워질 때(타이머·관찰자 정리). DOM은 메뉴가 지운다. */
  dispose?(): void;
}

/** 화면 모듈: root(화면 전체를 덮는 빈 section) 안에 화면을 그리고 핸들을 돌려준다. */
export type ScreenRender = (ctx: MenuContext, root: HTMLElement) => ScreenHandle;
