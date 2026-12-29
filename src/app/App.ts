import { AccountState } from '../online/account';
import { httpApi, type Api, type BoardCourse, type RivalQuery } from '../online/api';
import { RecordSync } from '../online/recordSync';
import { Uploader, type RankListener, type RunRef } from '../online/uploader';
import type { QualityLevel } from '../render/core/quality';
import { DeferredWriter } from '../save/deferredWriter';
import type { RaceStore } from '../save/raceStore';
import { SaveStore, browserStorage, paintFor, type SaveData, type StorageLike } from '../save/store';
import { bootScreen } from '../ui/bootScreen';
import { GUEST_RACE_NOTE } from '../ui/copy';
import type { FocusMark } from '../ui/kit/focus';
import { isTyping } from '../ui/kit/focusNav';
import { Menu } from '../ui/menu/Menu';
import { inLobby } from '../ui/menu/roomPlace';
import type { RoomLinkView } from '../ui/online/menuRoom';
import type { RecordsLoad } from '../ui/menu/types';
import { AccountRecords } from './accountRecords';
import { keyboardLock } from './enterFullscreen';
import { FullscreenControl, StartFullscreen, listenFullscreenKeys, markFullscreen, resumeFullscreen, takeFullscreen } from './fullscreen';
import { Game, type RaceSetup } from './Game';
import { graphicsLostNotice, onGraphicsLost } from './graphicsLost';
import { RACE_KEYS, type LaunchParams } from './launchParams';
import { HOME_URL, releaseOnLeave } from './leave';
import { watchPage } from './pageGuard';
import { adviseQuality, mayAsk, planQualityApply, reopensFor, vsyncTimestamps, type AdviceGate } from './qualityAdvice';
import { markQuickStart, sessionStore, takeQuickStart, type QuickStart } from './quickStart';
import { lobbyAi } from './room/lobbyAi';
import { raceGone } from './room/raceGone';
import { RaceDoor } from './room/raceStart';
import { RoomLink } from './room/roomLink';
import { roomToReturn, watchRoom } from './room/roomPage';
import { StrayKeys } from './room/strayKeys';
import { linkSettings } from './settingsLink';

/**
 * URL에 레이스 옵션이 있으면(시험·개발) 메뉴를 건너뛰고 바로 달린다. 단 로그인 전에 사람이 여는 기록 도전(mode=challenge, 자동 주행 아님)은
 * 메뉴부터 — 기록 도전은 로그인해야 한다(계정 기록 설계 4절, 메뉴의 로그인 문이 계정 화면을 연다). 자동 주행이면 저장하지 않는 메모리 사본으로 바로.
 */
export function skipsMenu(params: LaunchParams, search: string, loggedIn: boolean): boolean {
  if (params.autopilot) return true;
  if (params.mode === 'challenge' && !loggedIn) return false;
  if (params.autostart) return true;
  const q = new URLSearchParams(search);
  return RACE_KEYS.some((k) => q.has(k));
}

export type FirstScreen = 'title' | 'main' | 'account' | 'challenge' | 'room';

/**
 * 메뉴로 시작할 때 처음 여는 화면: 보통은 타이틀. 주소로 연 기록 도전이 메뉴로 왔으면(로그인 전 — skipsMenu) 메인 위 기록 도전 —
 * 로그인했는지는 메뉴의 로그인 문이 그때 본다(손님이면 계정 화면, 로그인했으면 설정 그대로). screen=account(랜딩의 로그인 단추)면
 * 메인 위에 계정 화면, 이미 로그인했으면 메인. 들어갈 친구 방(launchRoute의 room)이 있으면 그 방 — 방이 없거나 손님이면 메뉴가 까닭이나 계정 화면으로 바꾼다.
 */
export function firstScreen(params: LaunchParams, loggedIn: boolean, room: string | null): FirstScreen {
  if (room !== null) return 'room';
  if (params.mode === 'challenge') return 'challenge';
  if (params.screen === 'account') return loggedIn ? 'main' : 'account';
  return 'title';
}

/**
 * 처음 화면을 연다(firstScreen). 계정 화면·기록 도전은 메인 위에(배경 구도는 메인, Esc로 메인): 계정 화면은 로그인 탭으로
 * (랜딩의 로그인 단추는 다른 PC에서 온 사람이 누른다), 기록 도전은 메인에서 앞으로 가 메뉴의 로그인 문이 정한다.
 * 친구 방은 메인을 거치지 않고 바로 연다(메인에 닿으면 메뉴가 방에서 나온다). mark = 그 화면에서 포커스를 둘 자리(설정에서 품질을 바꾸고 돌아온 메인).
 */
export function openFirst(menu: Pick<Menu, 'show' | 'go' | 'openAccount'>, screen: FirstScreen, mark?: FocusMark | null): void {
  if (screen === 'title' || screen === 'main' || screen === 'room') {
    menu.show(screen, mark);
    return;
  }
  menu.show('main');
  if (screen === 'challenge') menu.go('challenge');
  else menu.openAccount({ kind: 'login', tab: 'login' });
}

/**
 * 첫 화면 로딩(index.html의 #boot — src/ui/bootScreen.ts)을 언제 걷는가, 이번 실행을 여는 길마다:
 * - now: 곧바로 숨긴다(hud=0 — 소개용 캡처에 남지 않게). 사진도.
 * - frame: 첫 프레임을 그린 뒤 사진과 함께 서서히(주소로 바로 달리기 — 무거운 첫 프레임 동안 로딩 화면이 선다).
 * - reveal: 장면이 밝아지기 시작할 때(타이틀 — 로고는 그 전에 타이틀이 같은 자리에서 넘겨받는다 · 품질을 바꿔 다시 연 바로 출발 — 메뉴 없이
 *   가림막만이라 앞 페이지의 마지막 화면과 같은 로딩 화면이 이어진다).
 * - menu: 메뉴가 서자마자 서서히(타이틀이 아닌 첫 화면 — 메인·계정 화면·기록 도전 설정·친구 방은 로고·막대 자리에 다른 것이 선다).
 * 타이틀을 떠나면(밝아지기 전에 Enter) 그때 걷는다(title.ts). 메뉴로 시작하면(reveal·menu) 사진(#boot-art)은 따로, 장면이 밝아지기
 * 시작할 때 빠진다 — 그 전에 로딩 화면을 걷어도 메뉴 뒤의 가림막으로 남는다.
 */
export type BootEnd = 'now' | 'frame' | 'reveal' | 'menu';

export function bootEnd(route: { hud: boolean; direct: boolean; quick: boolean; first: FirstScreen }): BootEnd {
  if (!route.hud) return 'now';
  if (route.direct) return 'frame';
  if (route.quick || route.first === 'title') return 'reveal';
  return 'menu';
}

/**
 * 이번 실행을 여는 길: 품질을 바꿔 다시 열린 실행이면(바로 출발 표시 — 꺼내면서 지운다) 주소와 상관없이 메뉴 배경에서 마지막 설정으로
 * 바로 출발(quick), 아니면 주소가 메뉴를 건너뛰는지(direct). 표시는 늘 먼저 꺼낸다 — 주소로 연 손님 기록 도전이 로그인 뒤 품질을 낮춰
 * 다시 열리면 주소가 메뉴를 건너뛴다(그대로 두면 고른 설정 대신 주소 설정으로 달리고, 남은 표시가 이 탭의 다음 메뉴 출발을 가로챈다).
 * room = 들어갈 친구 방: 표시에 남긴 방(방에서 품질을 바꿨다)이 먼저, 없으면 메뉴로 여는 실행에서 주소의 초대 코드.
 * main = 설정에서 품질을 바꾸고 나와 돌아갈 메인의 포커스 자리(그런 실행이 아니면 없다).
 */
export function launchRoute(
  params: LaunchParams,
  search: string,
  loggedIn: boolean,
  session: StorageLike | null,
): { direct: boolean; quick: QuickStart | null; room: string | null; main?: FocusMark | null } {
  const mark = takeQuickStart(session);
  if (typeof mark === 'string') return { direct: false, quick: mark, room: null };
  if (mark && 'main' in mark) return { direct: false, quick: null, room: null, main: mark.main };
  if (mark) return { direct: false, quick: null, room: mark.room };
  const direct = skipsMenu(params, search, loggedIn);
  return { direct, quick: null, room: direct ? null : (params.room ?? null) };
}

/**
 * 메뉴로 여는 실행에서 첫 화면이 밝아지기 시작할 때 「내 기록」 맞추기를 바로 잇는가(quick = 품질을 바꿔 다시 연 바로 출발의 종류, menuVisible =
 * 그 출발 뒤 메뉴가 떠 있나). 메뉴로 시작했으면 늘. 바로 출발이 로그인 문에 걸려 메뉴가 떴으면(그사이 다른 탭에서 로그아웃) 메뉴로 시작한 것처럼
 * (로그인하면 받게). 바로 출발한 종류가 기록 도전이면 잇는다 — 시네마틱이 없고, 아직 받지 않은 사본이면 어차피 출발 전에 답을 기다리는 판이다
 * (잇지 않으면 받지도 않으면서 판마다 8초를 기다린다). 레이스 바로 출발은 첫 결승·메뉴로 돌아갈 때 — 느린 PC의 시네마틱·카운트다운에
 * 받기(JSON 풀기)·합치기·올리기가 돌지 않게.
 */
export function syncAtReveal(quick: QuickStart | null, menuVisible: boolean): boolean {
  return !quick || menuVisible || quick === 'challenge';
}

/**
 * 이번 실행의 장면 설정: 메뉴로 시작하면 마지막으로 고른 차·차 색·트랙·시간대·날씨로 배경을 띄우고(바로 달리면 주소 그대로),
 * 그래픽 품질은 주소(quality)가 없으면 설정 메뉴에서 저장한 값. 메뉴로 시작하면 달리는 종류는 레이스 — 주소의 mode=challenge(손님)는
 * 메뉴에서 출발할 때 정해진다(넘기면 Game이 상대 차 없이 지었다가 메뉴 배경으로 다시 짓는다).
 */
export function launchFor(params: LaunchParams, direct: boolean, save: SaveData): LaunchParams {
  const last = save.last;
  const base: LaunchParams = direct
    ? params
    : { ...params, mode: 'race', car: last.carId, paint: paintFor(save, last.carId), track: last.trackId, timeOfDay: last.timeOfDay, weather: last.weather, laps: last.laps, opponents: last.opponents };
  return { ...base, quality: params.quality ?? save.settings.quality };
}

/**
 * 「내 기록」 맞추기를 잇는 함수: 처음 부를 때 한 번 받고, 그 뒤로는 계정 사본이 바뀔 때마다(로그인 · 다른 탭 로그인 · 로그아웃 — 로그아웃이면
 * 상태만 idle). 두 번째부터는 아무 일도 없다 — 부르는 곳이 여럿이라 먼저 온 계기에 잇는다(설계 9-2 「첫 화면을 늦추지 않는다」: 메뉴로 시작하면
 * 첫 화면 공개가 시작될 때, 주소로 바로 달리면 첫 프레임 뒤, 품질을 바꿔 다시 연 바로 출발이면 첫 결승·메뉴로 돌아갈 때).
 * 로그인 전이면 요청하지 않는다(RecordSync). sync는 던지지 않는다. 부를 때마다 첫 받기(끝나면 풀리는 약속)를 돌려준다(openLoginIfSignedOut).
 */
export function recordSyncStarter(sync: Pick<RecordSync, 'sync'>, records: Pick<AccountRecords, 'onChange'>): () => Promise<void> {
  let first: Promise<void> | undefined;
  return () => {
    if (first) return first;
    first = sync.sync();
    records.onChange(() => void sync.sync());
    return first;
  };
}

/**
 * 랜딩의 로그인 단추(screen=account)로 왔는데 이 PC에 로그인 기억만 남고 서버 로그인은 풀려 있을 때(다른 PC에서 계정을 지움 · 열쇠 만료):
 * firstScreen은 기억을 보고 메인을 열고, 첫 「내 기록」 받기가 로그인 풀림(auth)으로 로그아웃시킨다 — 그러면 계정 화면(로그인 탭, openFirst와
 * 같은 카드)을 연다. 그 사람은 로그인하러 왔다. 첫 받기가 끝나거나 로그인 상태가 한 번 바뀌면 그만 본다(나중에 직접 로그아웃했을 때 카드를
 * 띄우지 않게). 메뉴가 닫혀 있으면(그사이 출발했다) 열지 않는다. 카드는 로그아웃 알림이 다 돈 뒤에 연다(계정 화면이 같은 알림 목록에 끼지 않게).
 */
export function openLoginIfSignedOut(account: Pick<AccountState, 'subscribe'>, firstSync: Promise<void>, menu: Pick<Menu, 'visible' | 'openAccount'>): void {
  const stop = account.subscribe((now) => {
    stop();
    if (now) return;
    queueMicrotask(() => {
      if (menu.visible) menu.openAccount({ kind: 'login', tab: 'login' });
    });
  });
  void firstSync.then(stop, stop);
}

/**
 * 기록 화면의 「내 기록」 받기 상태(계정 기록 설계 4절 — 메뉴의 recordsLoad): 이 PC에 지금 계정의 사본이 없을 때만 — 서버 답을 한 번도 받지 못한
 * 사본(RaceStore.fetched — 받은 답은 사본에 남고 다른 탭이 받은 답도 합쳐진다)이 받는 중이면 loading, 못 받았으면 failed(다시 불러오기 = sync).
 * 한 번이라도 받았으면 받는 중·못 받음이어도 없음(사본을 그대로 보이고 답이 오면 사본에 합쳐진다). 로그인 전이면 없음.
 */
export function recordsLoadOf(copy: { readonly race: Pick<RaceStore, 'fetched'> } | undefined, sync: Pick<RecordSync, 'status' | 'sync'>): RecordsLoad | undefined {
  const state = loadState(copy, sync);
  return state && { state, retry: () => void sync.sync() };
}

/**
 * recordsLoadOf의 상태만(다시 불러오기 없이 — 출발 전 프레임마다 묻는 recordsLoadFor도 쓴다). 아직 받지 않은 사본의 받기가 아직 시작되지 않았으면
 * (idle — 메뉴로 시작하면 첫 화면이 밝아질 때, 주소로 바로 열면 첫 프레임 뒤, 품질을 바꿔 다시 연 바로 출발은 첫 결승·메뉴로 돌아갈 때 잇는다)
 * 곧 받을 것이니 받는 중으로 본다: 모르는 기록을 「기록 없음」으로 그렸다가 받기가 시작되면 빈 막대로 바꾸지 않게(그사이 옮긴 포커스를 잃는다).
 */
function loadState(copy: { readonly race: Pick<RaceStore, 'fetched'> } | undefined, sync: Pick<RecordSync, 'status'>): RecordsLoad['state'] | undefined {
  if (!copy || copy.race.fetched) return undefined;
  const state = sync.status;
  return state === 'failed' ? 'failed' : state === 'ready' ? undefined : 'loading';
}

/**
 * 기록 도전 판의 사본(store)의 「내 기록」 받기 상태(Game.recordsLoad): 그 사본이 지금 계정 사본일 때만 recordsLoadOf의 상태 — 다른 사본이면 없음
 * (카운트다운 중 다른 탭에서 다른 계정으로 로그인하면 답은 새 사본에 오고 이 판은 자기 사본을 읽는다 · 손님 메모리 사본은 받지 않는다).
 * 아직 받지 않은 사본의 받기가 아직 시작되지 않았으면(idle) 받는 중이다(loadState): 주소로 바로 연 판은 받기를 첫 프레임 뒤에 잇는다(App.start) —
 * 그 사이 한두 프레임 타워에 「첫 기록」이 비치지 않게(품질을 바꿔 다시 연 기록 도전 바로 출발도 밝아질 때 잇는다 — syncAtReveal). 그래도 받기가
 * 끝내 시작하지 않으면 출발 전 기다림의 상한(RECORDS_WAIT_MS)이 막고, 그 판은 목표를 모르는 판이 된다.
 */
export function recordsLoadFor(
  store: unknown,
  copy: { readonly ghosts: unknown; readonly race: Pick<RaceStore, 'fetched'> } | undefined,
  sync: Pick<RecordSync, 'status'>,
): RecordsLoad['state'] | undefined {
  if (copy === undefined || copy.ghosts !== store) return undefined;
  return loadState(copy, sync);
}

/**
 * 코스 최고 받기(Game.courseBest — 다른 PC에서 받은 칸 최고를 되살리기 전에 그 코스의 조작 기록을): 그 사본(store)이 지금 계정 사본일 때만 그 계정
 * 번호를 실어 묻는다(쿠키가 다른 계정이면 서버가 account로 답하지 않는다 — 다른 계정의 조작 기록이 이 사본에 섞이지 않게). 다른 사본(손님 메모리 ·
 * 달리는 사이 바뀐 계정의 옛 사본)이거나 로그인 전이면 undefined — 묻지 않는다.
 */
export function courseBestFor(
  api: Pick<Api, 'courseBest'>,
  copy: { readonly id: number; readonly ghosts: unknown } | undefined,
  store: unknown,
  course: BoardCourse,
): ReturnType<Api['courseBest']> | undefined {
  return copy !== undefined && copy.ghosts === store ? api.courseBest(course, copy.id) : undefined;
}

/**
 * 상대 기록 받기(Game.fetchRival — 랭킹에서 고른 남의 기록의 조작 기록): 로그인했을 때만 지금 계정 번호를 실어 묻는다(courseBestFor와 같은 까닭 —
 * 쿠키가 다른 계정이면 서버가 account로 답해 쓰지 않는다). 로그인 전이면 undefined — 묻지 않는다(그 상대는 못 받음).
 */
export function rivalFor(api: Pick<Api, 'rival'>, copy: { readonly id: number } | undefined, q: RivalQuery): ReturnType<Api['rival']> | undefined {
  return copy === undefined ? undefined : api.rival(q, copy.id);
}

/**
 * 계정 화면에서 로그인·계정 만들기에 성공한 뒤(account.set 다음 — 메뉴의 online.loggedIn): 못 올린 기록을 올린다 — 결과 판의 판이 아직
 * 올라가지 않았으면(달리는 사이 로그아웃·로그인 풀림으로 못 올린 판 — 결과 화면의 L 랭킹이 로그인 문에 걸려 다시 로그인했다) 그 판부터.
 * 계정 사본이 바뀌어 동기화(recordSyncStarter → RecordSync.sync)도 올리지만 「내 기록」 받기가 끝난 뒤라 결과 판의 판이 늦게 오른다.
 * 같은 판을 두 번 보내지는 않는다(Uploader). 다른 탭의 로그인에는 이 탭이 타지 않는다: 그 탭의 afterLogin → flush가 같은 계정 사본에서 먼저 올리면
 * 이 탭 결과 판은 「못 올림」으로 남을 수 있다(알려진 한계 — 기록은 랭킹에 올라가 있다).
 * 올리기는 던지지 않지만, 거절돼도 console.error로만 남긴다.
 */
export function afterLogin(game: { onlineRun(): RunRef | undefined }, uploader: Pick<Uploader, 'flush'>): void {
  uploader.flush(game.onlineRun()).catch((e: unknown) => console.error('로그인한 뒤 기록을 올리다 오류가 났다', e));
}

/**
 * 기록 도전 기록이 순위표에 올라갈 때마다(올리기 답이 순위) 그 판의 코스(트랙·노면)를 알린다 — 메뉴의 online.onUploaded.
 * 랭킹 화면이 보고 있는 코스면 한 번 더 묻는다(로그인 문을 지나 연 화면의 첫 답에는 막 올리기 시작한 내 줄이 없을 수 있다). 돌려주는 함수로 끊는다.
 */
export function uploadedCourses(uploader: { onRank(fn: RankListener): () => void }, fn: (course: BoardCourse) => void): () => void {
  return uploader.onRank((_key, state, run) => {
    if (state.kind === 'rank') fn({ trackId: run.trackId, surface: run.surface });
  });
}

/** 계정별 사본 전의 공용 기록 도전 키와 그 백업(이번 업데이트에서 버린다 — 계정 키가 아니라 자리 내기(freeSpace)가 지우지 못한다). */
const SHARED_GHOST_KEYS = ['apex-overdrive:ghosts', 'apex-overdrive:ghosts:backup'];

/** 옛 공용 기록 도전 키를 지운다(시작할 때마다 — 이미 없으면 아무 일도 없다). 저장소가 막혀 있어도 던지지 않는다. */
export function dropSharedGhosts(storage: Pick<StorageLike, 'removeItem'> | null): void {
  try {
    for (const key of SHARED_GHOST_KEYS) storage?.removeItem(key);
  } catch {
    // 막힌 저장소 — 다음 시작에 다시
  }
}

/**
 * 앱: 저장소 → 게임(3D) → 메뉴. 메뉴에서 고른 설정으로 레이스를 시작하고, 완주하면 기록을 저장한다.
 */
export class App {
  readonly game: Game;
  readonly menu: Menu;
  readonly save: SaveStore;
  private readonly params: LaunchParams;
  /** 주소로 바로 달린다(메뉴 없이 — 첫 화면 공개가 없다). */
  private readonly direct: boolean;
  /** 첫 화면 로딩(#boot)을 걷는 때(bootEnd). */
  private readonly bootEnd: BootEnd;
  /** 메뉴로 시작했다(주소로 바로 달리거나 '바로 출발'로 다시 열린 실행이 아니다). */
  private readonly menuStart: boolean;
  /** 이번 실행의 그래픽 품질(시작할 때 고정). */
  private readonly quality: QualityLevel;
  /** 출발하려는 순간에 재 보니 확실히 느렸다(advise). */
  private surelySlow = false;
  /** 전체 화면(F 키 · 메뉴 조작 안내 줄의 F). */
  readonly fullscreen: FullscreenControl;
  /** 랜딩의 「게임 시작」이 전체 화면을 켜지 못했으면 타이틀에서 시작할 때 한 번 켠다. */
  private readonly startFullscreen: StartFullscreen;
  /** 온라인 기록판 서버(같은 출처의 /api). */
  readonly api: Api;
  /** 이 브라우저의 로그인 상태(한 탭에 하나 — 다른 탭의 로그인·로그아웃을 따라간다). */
  readonly account: AccountState;
  /** 계정 사본 쓰기(주행 중 — 카운트다운·경주 — 에는 미뤘다가 주행이 끝날 때 · 페이지를 떠날 때 한 번에, 설계 9-2). */
  private readonly writer: DeferredWriter;
  /** 지금 계정의 이 PC 사본(기록 도전 · 레이스 — 로그인 전이면 없다, 손님은 기록을 남기지 않는다). */
  readonly records: AccountRecords;
  /** 기록 도전 기록 올리기(결승한 판은 Game이, 밀린 기록은 동기화가). 로그인 성공 뒤의 올리기는 계정 화면이 부른다. */
  readonly uploader: Uploader;
  /** 지금 계정 사본을 서버(원본)와 맞춘다(첫 화면 뒤 · 계정이 바뀔 때 · 레이스 결승). */
  readonly sync: RecordSync;
  /** 친구 방 연결(한 탭에 하나 — 화면이 바뀌어도 이어져 있다). */
  readonly room: RoomLink;
  /** 방이 출발하면 나갈 판을 고른다. */
  private readonly raceDoor = new RaceDoor();
  /** 방의 판에서 나가느라 어두워지는 중이다. */
  private leaving = false;
  /** 새 판에 들어서는 중(어두워지는 사이). */
  private entering = false;
  /** 채팅을 치던 중에 출발했을 때 이어 치는 글을 막는다. */
  private readonly strayKeys = new StrayKeys();
  /** 「내 기록」 맞추기를 잇는다(처음 부를 때 한 번 — recordSyncStarter). */
  private readonly startSync: () => Promise<void>;

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement, params: LaunchParams, search: string) {
    const storage = browserStorage();
    this.save = new SaveStore(storage);
    this.save.listen(window);
    // 저장소가 아예 없으면(사이트 데이터 차단·저장소 꺼짐) SaveStore는 메모리에만 두면서도 persistent가 참이다
    // (시험이 SaveStore(null)을 메모리 저장소로 쓴다). 이 실행에서는 아무것도 남지 않으므로 거짓으로 둔다(품질 안내를 묻지 않는다).
    if (!storage) this.save.persistent = false;
    dropSharedGhosts(storage);
    this.params = params;
    // 캡처용(hud=0): 캔버스 위 UI를 통째로 숨긴다. 크기는 그대로 두어야 Game이 읽는 화면 크기가 맞다(display 대신 visibility).
    if (!params.hud) uiRoot.style.visibility = 'hidden';
    // 온라인 기록판(설계 2-2): 로그인 상태는 계정 번호·닉네임만 기억한다. 기록은 계정마다 이 PC 사본(서버가 원본).
    this.api = httpApi();
    this.account = new AccountState(storage);
    this.account.listen(window);
    const loggedIn = this.account.nickname !== undefined;
    // 품질을 낮추고 다시 열린 실행(quick): 메뉴 없이 마지막 설정으로 바로 출발한다(한 번만, 출발하려던 종류 그대로 — 주소보다 먼저).
    const { direct, quick, room, main: back } = launchRoute(params, search, loggedIn, sessionStore());
    this.direct = direct;
    this.menuStart = !direct && !quick;
    const first = back === undefined ? firstScreen(params, loggedIn, room) : 'main';
    this.bootEnd = bootEnd({ hud: params.hud, direct, quick: quick !== null, first });
    if (this.bootEnd === 'now') bootScreen()?.drop();
    // 방에는 게임을 짓기 전에 들어가기 시작한다: 짓는 동안(1~3초) 주 스레드가 멈춰 있어도 서버의 답은 온다.
    this.room = new RoomLink(this.api, this.account, this.save);
    watchRoom(this.room, window, () => void this.sync.sync());
    if (room !== null) this.room.enter(room);
    const launch = launchFor(params, direct, this.save.data);
    this.quality = launch.quality ?? 'high';
    // 키 리스너 순서: Game이 만드는 KeyboardInput(window keydown)이 아래 Menu 것보다 먼저 등록돼야 한다.
    // 그래야 한 번의 keydown이 키 기록 → 메뉴 처리(출발·계속하기·다시 시작) → Game.leaveMenu·setPaused(false)의 눌림 지우기 순서로 돈다.
    // 순서가 바뀌면 메뉴에서 누른 Enter·⌫가 첫 주행 프레임에 기록 도전 안내 카드 닫기·다시 시작으로 샌다(App.browser.slow.test.ts).
    this.game = new Game(canvas, uiRoot, launch);
    this.game.onLoading = (on, pct) => this.room.setLoading(on, pct);
    // 출발은 대기실의 장면보다 먼저 듣는다: 달리러 나간 사람의 차가 자리에서 치워지기 전에, 서 있는 그대로 이어받는다.
    this.room.subscribe((view) => this.joinRace(view));
    // 대기실의 장면은 메뉴보다 먼저 듣는다: 방이 끝나면 메뉴가 곧바로 옮긴 화면의 구도를 부르는데, 그때는 이미 방이 없어야 한다.
    this.room.subscribe((view) => this.game.setLobby(view && inLobby(view) ? view.room : null, view?.you ?? 0));
    this.writer = new DeferredWriter(() => this.game.racing);
    this.writer.listen(document, window);
    this.records = new AccountRecords(storage, this.account, this.writer, window);
    // 로그인 전 기록 도전(자동 주행 시험 — 사람은 로그인 문을 거친다)은 저장·올리기 없는 메모리 사본으로.
    this.game.ghosts = () => this.records.current?.ghosts ?? this.records.memory();
    // 기록 도전 출발 전: 그 판의 사본이 아직 답을 받지 못했고 받는 중이면 답을 기다린다(목표 없이 달려 거짓 「첫 기록」이 되지 않게).
    this.game.recordsLoad = (store) => recordsLoadFor(store, this.records.current, this.sync);
    // 다른 PC에서 받은 칸 최고(랩만)를 되살리기 전에 그 코스의 조작 기록을 받는다(지금 계정 사본일 때만).
    this.game.courseBest = (store, course) => courseBestFor(this.api, this.records.current, store, course);
    // 랭킹에서 고른 상대의 기록을 받는다(지금 계정으로). 계정이 바뀌면(로그인 · 로그아웃 · 다른 탭) 고른 상대를 지운다 — 그 계정으로 고른 상대다.
    this.game.fetchRival = (q) => rivalFor(this.api, this.records.current, q);
    this.records.onChange(() => this.game.rival.reset());
    this.uploader = new Uploader(this.api, () => this.records.current?.ghosts, this.account);
    this.sync = new RecordSync(this.api, this.account, this.records, this.uploader);
    this.startSync = recordSyncStarter(this.sync, this.records);
    this.game.connectUploader(this.uploader);
    this.game.introSeen = this.save.data.seen.challengeIntro;
    this.game.onIntroSeen = () =>
      this.save.update((d) => {
        d.seen.challengeIntro = true;
      });
    this.fullscreen = new FullscreenControl(document, keyboardLock());
    this.startFullscreen = new StartFullscreen(this.fullscreen, params.fullscreen && this.menuStart && document.documentElement.dataset.fullscreen !== 'on');
    if (takeFullscreen(sessionStore())) resumeFullscreen(window, this.fullscreen, () => !this.game.underway);
    // 레이스 조작 안내의 F 이름(메뉴 안내 줄은 메뉴가 따로 듣는다). 랜딩의 「게임 시작」으로 왔으면 처음부터 켜져 있다.
    const nameF = (): void => this.game.setFullscreen(this.fullscreen.active);
    this.fullscreen.addEventListener('change', nameF);
    nameF();
    this.strayKeys.listen(window); // 전체 화면의 F보다 먼저
    listenFullscreenKeys(window, this.fullscreen, () => this.toggleFullscreen());
    // 설정의 소리 크기·주행 보조: 지금 값을 적용하고, 설정 화면에서 바꾸면 그 즉시 따라간다.
    linkSettings(this.save, this.game);
    this.menu = new Menu(uiRoot, this.save, {
      preview: (carId, paint) => this.game.previewCar(carId, paint),
      start: () => this.beginSavedRace(),
      startChallenge: () => this.beginChallenge(this.savedSetup()),
      restart: () => this.game.restartRace(),
      backToMenu: () => {
        this.game.showMenu();
        this.writer.flush();
        this.startSync();
      },
      resume: () => this.game.setPaused(false),
      canPause: () => this.game.racing && !this.game.room,
      pause: () => this.game.setPaused(true),
      stage: (screen) => this.game.setMenuStage(screen),
      previewConditions: (timeOfDay, weather) => this.game.previewConditions(timeOfDay, weather),
      previewTrack: (id) => this.game.previewTrack(id),
      raceInfo: () => this.game.raceSnapshot(),
      raceKind: () => this.game.raceKind,
      resultActions: (actions) => this.game.setResultActions(actions),
      records: () => this.records.current,
      recordsLoad: () => recordsLoadOf(this.records.current, this.sync),
      onRecordsLoad: (fn) => this.sync.subscribe(() => fn()),
      qualityAdvice: (starting) => {
        const advice = this.advise(starting === true);
        return advice ? { current: this.quality, advice } : undefined;
      },
      applyQuality: (level, kind) => this.applyQuality(level, kind),
      reload: () => {
        const code = roomToReturn(this.room.view());
        if (code !== null) markQuickStart(sessionStore(), { room: code });
        this.reopen();
      },
      leftSettings: (mark) => this.applySettings(mark),
      canFullscreen: () => this.fullscreen.supported,
      isFullscreen: () => this.fullscreen.active,
      onFullscreen: (fn) => this.fullscreen.addEventListener('change', fn),
      toggleFullscreen: () => this.toggleFullscreen(),
      titleStart: () => this.startFullscreen.onStart(),
      // 메뉴는 그대로 둔다: 창 모드에서 Esc를 또 누르면 브라우저가 옮기기를 멈추는데, 메뉴가 없으면 갇힌다.
      leave: () => location.assign(HOME_URL),
      autopilot: params.autopilot,
      // 계정 화면(로그인·계정 만들기·계정 지우기): 화면은 게임을 모르고 이것만 안다.
      online: {
        api: this.api,
        account: this.account,
        loggedIn: () => afterLogin(this.game, this.uploader),
        accountDeleted: (id) => this.records.deleteAccountData(id),
        resultShown: () => this.game.onlineResultShown(),
        onResult: (fn) => this.game.onOnlineResult(fn),
        challengeCourse: () => this.game.challengeCourse(),
        onUploaded: (fn) => uploadedCourses(this.uploader, fn),
        rival: this.game.rival,
        room: this.room,
        roomAi: lobbyAi,
      },
    });
    // 주행이 끝나면(결과 · 메뉴로) 미룬 사본 쓰기를 하고, 아직이면 「내 기록」 맞추기를 잇는다(다시 열린 바로 출발).
    // 레이스 판은 로그인했으면 계정 사본에 남기고 보낸다(손님은 남기지 않는다 — 결과표 아래 한 줄로 알리고, 결과 화면이 「L 로그인」).
    // 결과 화면에서 로그인하면(계정 화면 · 다른 탭) 그 한 줄도 사라진다(결과 화면의 L과 같이 — 설계 4절 「로그인하면 둘 다 없다」).
    // 기록 도전 결과 판의 「못 올림」 줄도 로그인 여부로 문구를 고른다(로그아웃 상태면 다시 로그인하면 올린다고).
    const signedIn = (): boolean => this.account.nickname !== undefined;
    this.game.resultNote = () => (signedIn() ? undefined : GUEST_RACE_NOTE);
    this.game.setSignedIn(signedIn());
    this.account.subscribe(() => {
      this.game.refreshResultNote();
      this.game.setSignedIn(signedIn());
    });
    this.game.onRaceFinished = (r) => {
      this.writer.flush();
      this.startSync();
      void this.sync.raceFinished(r);
      this.menu.show('results');
    };
    // 기록 도전은 Game이 기록을 저장하고 결과 판을 띄운 뒤 부른다: 결과 화면(⌫ 다시 시작 · M 트랙·차 바꾸기) 키를 받는다.
    this.game.onChallengeFinished = () => {
      this.writer.flush();
      this.startSync();
      this.menu.show('results');
    };
    if (!direct) {
      // 첫 화면: 차·하늘이 자리 잡을 때까지 장면을 가렸다가 서서히 밝힌다(바뀌는 장면을 보이지 않는다).
      this.game.revealFirst();
      this.game.showMenu();
      // 밝아지기 시작하면 첫 화면 로딩(#boot — 다시 열린 바로 출발이면 앞 페이지에서 이어진 같은 화면)과 사진을 걷고
      // (사진 → 어두운 가림막 → 장면: 길게 겹치면 구도가 다른 차 두 대가 이중 노출처럼 보인다),
      // 「내 기록」 맞추기를 잇는다(첫 화면을 늦추지 않게 그 뒤에 — 다시 열린 바로 출발은 syncAtReveal).
      this.game.onRevealBegin = () => {
        if (this.bootEnd === 'reveal') bootScreen()?.finish();
        bootScreen()?.releaseArt();
        if (quick) this.beginSaved(quick);
        if (syncAtReveal(quick, this.menu.visible)) {
          const firstSync = this.startSync();
          // 랜딩의 로그인 단추로 왔는데 기억만 남은 로그인이었으면(첫 받기가 로그아웃시키면) 메인 대신 계정 화면으로
          if (!quick && params.screen === 'account' && loggedIn) openLoginIfSignedOut(this.account, firstSync, this.menu);
        }
      };
      if (!quick) openFirst(this.menu, first, back);
      if (this.bootEnd === 'menu') bootScreen()?.finish();
    }
    // 주소로 기록 도전(mode=challenge — 로그인했거나 자동 주행): 주소의 차·트랙·조건(없으면 게임 기본값) 그대로 메뉴 없이 시작한다.
    if (direct && params.mode === 'challenge') this.beginChallenge(this.game.setup);
    // 출발 전 품질 안내: 물어볼 수 있는 실행이면 메뉴 배경에서 성능을 잰다(화면 주기는 첫 화면 가림막 아래에서).
    if (this.params.perfCheck === 'auto' && mayAsk(this.adviceGate())) this.game.measurePerformance();
    // 탭을 떠나거나 창이 포커스를 잃거나 브라우저가 전체 화면을 끄면(사파리·파이어폭스의 Esc) 자동 일시정지,
    // 달리는 중에 페이지를 떠나려 하면 확인(자동 주행·배속 시험은 제외). 친구 방의 판은 멈추지 않고 이어진다.
    const automated = params.autopilot || params.timeScale > 1;
    watchPage(document, window, {
      state: () => ({ racing: this.game.racing, underway: this.game.underway, menuOpen: this.menu.visible, automated, room: this.game.room !== undefined }),
      pause: () => {
        this.game.setPaused(true);
        this.menu.show('pause');
      },
      presence: (at) => this.game.setPresence(at),
    }, this.fullscreen);
    releaseOnLeave(window, () => this.game.release(), () => location.reload());
    // 전체 화면을 끈 Esc는 레이스 포기의 첫 번째가 아니다(뒤따라 오는 Esc는 listenFullscreenKeys가 삼킨다).
    this.fullscreen.addEventListener('browserexit', () => this.game.forgetEsc());
    this.game.onRoomQuit = () => this.leaveRoomRace();
    this.room.subscribe(() => this.checkRoomRace());
    onGraphicsLost(canvas, window, () => this.graphicsLost(uiRoot));
  }

  /**
   * 그래픽 장치가 멈췄다(드라이버 재시작 등 — 두면 하얀 화면에 계기판만 남고 시계는 계속 간다): 미룬 기록을 쓰고, 로딩 화면의 틀로 새로 고침을 알린다.
   * 새로 연 페이지는 전체 화면을 첫 누름에 되살리고, 친구 방에 있었으면 주소를 따라 그 방으로 돌아간다.
   */
  private graphicsLost(ui: HTMLElement): void {
    this.game.halt();
    this.writer.flush();
    this.menu.hide();
    ui.style.visibility = 'hidden';
    markFullscreen(sessionStore(), this.fullscreen.active);
    bootScreen()?.tell(graphicsLostNotice());
  }

  /** 달리던 판이 사라졌으면 떠난다. */
  private checkRoomRace(): void {
    const race = this.game.room;
    if (race && raceGone(this.room.view(), race.goAt)) this.leaveRoomRace();
  }

  /**
   * 친구 방의 판을 떠나 방 화면으로 간다: 방이 있으면 대기실, 끝났으면 그 까닭(메뉴가 고른다).
   * 아직 달리는 중이었으면 그만둔 것으로 방에 알린다 — 끊겨 있으면 다시 이어질 때 닿는다.
   */
  private leaveRoomRace(): void {
    if (this.leaving) return;
    this.leaving = true;
    const race = this.game.room;
    this.game.leaveRoom(() => {
      this.leaving = false;
      if (this.entering || this.game.room !== race) return; // 그사이 다음 판으로 나갔다: 메뉴를 거치지 않는다
      this.game.showMenu();
      this.writer.flush();
      this.menu.show('room');
    });
  }

  /** 방이 출발했고 내가 달리는 판이면 나간다(한 판에 한 번). */
  private joinRace(view: RoomLinkView | null): void {
    const { client } = this.room, race = this.raceDoor.next(view, client);
    if (!client || !race || this.game.halted) return;
    if (isTyping({ target: document.activeElement })) this.strayKeys.arm(performance.now());
    this.menu.hide({ fade: true });
    this.entering = true;
    this.game.enterRoom(race, client, () => {
      this.entering = false;
      this.checkRoomRace(); // 어두워지는 사이에 방이 끝났을 수 있다
    });
  }

  /** F 키·조작 안내 줄의 「F 전체 화면」: 사람이 직접 고른 뜻을 따른다(시작할 때 따로 켜지 않는다). */
  private toggleFullscreen(): void {
    this.startFullscreen.cancel();
    void this.fullscreen.toggle();
  }

  start(): void {
    this.game.start();
    // 바로 달리면 첫 프레임(Game이 장면을 미리 컴파일한 뒤 그린다 — firstFrame은 그 프레임 안에서 풀린다)과 함께 첫 화면 로딩과 사진을 걷기 시작한다.
    if (this.bootEnd === 'frame')
      void this.game.firstFrame.then(() => {
        bootScreen()?.finish();
        bootScreen()?.releaseArt();
      });
    // 메뉴 없이 바로 달리면 첫 프레임 뒤에 「내 기록」 맞추기를 잇는다(메뉴로 시작하면 첫 화면이 밝아지기 시작할 때 — 생성자).
    if (this.direct) void this.game.firstFrame.then(() => setTimeout(this.startSync, 0));
  }

  /** 마지막으로 고른 설정(save.last)으로 출발(메뉴의 출발 · 다시 열린 바로 출발). */
  private beginSavedRace(): void {
    this.game.beginRace(this.savedSetup());
  }

  /**
   * 마지막으로 고른 설정으로 그 종류를 출발(품질을 바꾼 뒤): 메뉴의 출발과 같은 길(menu.start → startChallenge·start) —
   * 기록 도전은 로그인 문을 지난다(그사이 다른 탭에서 로그아웃했으면 메인 위 계정 화면).
   */
  private beginSaved(kind: QuickStart): void {
    this.menu.start(kind);
  }

  /** 마지막으로 고른 설정(save.last). */
  private savedSetup(): RaceSetup {
    const { data } = this.save, l = data.last;
    return { carId: l.carId, paint: paintFor(data, l.carId), trackId: l.trackId, timeOfDay: l.timeOfDay, weather: l.weather, laps: l.laps, opponents: l.opponents };
  }

  /**
   * 기록 도전 출발(혼자 한 바퀴 — 랩·상대 수는 쓰지 않는다). 차 색은 그대로 넘긴다: 기본 색(없음)은 Game이 기록에 STOCK_PAINT로 남긴다.
   * 메뉴의 기록 도전 출발은 savedSetup()으로 부른다(기록 도전 설정 화면이 고른 트랙·조건을 save.last에 남긴다).
   */
  private beginChallenge(base: RaceSetup): void {
    this.game.beginRace({ ...base, kind: 'challenge' });
  }

  /** 출발 전에 권할 낮은 품질. starting = 지금 출발하려 한다: 다 재지 못했으면 그 자리에서 재 본다. */
  private advise(starting: boolean): QualityLevel | undefined {
    const gate = this.adviceGate(), measured = this.game.perfReading();
    if (starting && !measured && gate.perfCheck === 'auto' && mayAsk(gate)) this.surelySlow ||= this.game.drawsSlowly();
    return adviseQuality(gate, measured, this.surelySlow);
  }

  private adviceGate(): AdviceGate {
    return {
      menu: this.menuStart,
      perfCheck: this.params.perfCheck,
      urlQuality: this.params.quality !== undefined,
      answered: this.save.data.settings.qualityCheck === 'answered',
      current: this.quality,
      canApply: this.save.persistent,
      vsyncClock: vsyncTimestamps(navigator.userAgent),
    };
  }

  /**
   * 품질을 낮추고 다시 연다(품질은 시작할 때 고정 — 셰이더 재컴파일 방지). 다시 열리면 메뉴 없이 바로 출발(kind 그대로) —
   * 친구 방에서 물은 것이면(room) 출발하지 않고 그 방으로 돌아온다. 그사이 방이 없어졌으면 메뉴로 열 뿐 혼자 하는 레이스를 시작하지 않는다.
   */
  private applyQuality(level: QualityLevel, kind: QuickStart | 'room'): void {
    if (this.save.persistent) {
      this.save.update((d) => {
        d.settings.quality = level;
        d.settings.qualityCheck = 'answered';
      });
    }
    // persistent는 쓴 뒤에 다시 본다: 쓰기 자체가 실패하면(용량 초과·도중에 막힘) update 안에서 거짓으로 바뀐다.
    // (처음부터 저장소를 못 쓰면 adviceGate의 canApply가 거짓이라 묻지도 않는다 — 여기는 쓰다가 실패한 경우를 지킨다.)
    const room = roomToReturn(this.room.view());
    const plan = planQualityApply(level, this.quality, this.save.persistent);
    if (!plan.reload) {
      // 다시 열어도 품질이 남지 않는다: 이번 실행에서 답한 것으로만 치고 지금 품질로 출발한다.
      this.save.update((d) => {
        d.settings.quality = plan.quality;
        d.settings.qualityCheck = 'answered';
      });
      if (kind === 'room') return this.menu.show('room');
      this.menu.hide();
      this.beginSaved(kind);
      return;
    }
    if (kind !== 'room') markQuickStart(sessionStore(), kind);
    else if (room !== null) markQuickStart(sessionStore(), { room });
    this.reopen();
  }

  /** 설정에서 메인으로 나왔다: 바꾼 품질이 있으면 다시 열어 적용하고 메인의 그 자리로 돌아온다. */
  private applySettings(mark: FocusMark | null): void {
    const { quality: chosen } = this.save.data.settings, { persistent: canApply } = this.save;
    if (!reopensFor({ chosen, current: this.quality, urlQuality: this.params.quality !== undefined, canApply, inRoom: this.room.view() !== null })) return;
    markQuickStart(sessionStore(), { main: mark });
    this.reopen();
  }

  /** 페이지를 다시 연다. 다시 열린 페이지의 첫 그림(index.html의 로딩 화면)과 같은 화면을 먼저 세워, 다시 여는 동안 화면이 바뀌지 않는다. */
  private reopen(): void {
    markFullscreen(sessionStore(), this.fullscreen.active);
    this.menu.hide();
    this.game.coverScene();
    bootScreen()?.show();
    location.reload();
  }
}
