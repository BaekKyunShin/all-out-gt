import { AccountState } from '../online/account';
import { httpApi, type Api, type BoardCourse } from '../online/api';
import type { RankState } from '../online/types';
import { Uploader, type RankListener, type RunRef } from '../online/uploader';
import type { QualityLevel } from '../render/core/quality';
import { DeferredWriter } from '../save/deferredWriter';
import { GhostStore } from '../save/ghostStore';
import { SaveStore, browserStorage, type SaveData } from '../save/store';
import { LoadingNote } from '../ui/loadingNote';
import { Menu } from '../ui/menu/Menu';
import { FullscreenControl, StartFullscreen, listenFullscreenKeys, type KeyboardLock } from './fullscreen';
import { Game, type RaceSetup } from './Game';
import type { LaunchParams } from './launchParams';
import { watchPage } from './pageGuard';
import { adviseQuality, mayAsk, planQualityApply, vsyncTimestamps, type AdviceGate } from './qualityAdvice';
import { markQuickStart, sessionStore, takeQuickStart, type QuickStart } from './quickStart';
import { linkSettings } from './settingsLink';

/** URL에 레이스 옵션이 있으면(시험·개발) 메뉴를 건너뛰고 바로 달린다. */
export function skipsMenu(params: LaunchParams, search: string): boolean {
  if (params.autostart || params.autopilot) return true;
  const q = new URLSearchParams(search);
  return ['car', 'paint', 'tod', 'weather', 'laps', 'ai', 'track', 'timescale', 'devmodel', 'mode'].some((k) => q.has(k));
}

/**
 * 이번 실행의 장면 설정: 메뉴로 시작하면 마지막으로 고른 차·차 색·트랙·시간대·날씨로 배경을 띄우고(바로 달리면 주소 그대로),
 * 그래픽 품질은 주소(quality)가 없으면 설정 메뉴에서 저장한 값.
 */
export function launchFor(params: LaunchParams, direct: boolean, save: SaveData): LaunchParams {
  const last = save.last;
  const base: LaunchParams = direct
    ? params
    : { ...params, car: last.carId, paint: last.paint, track: last.trackId, timeOfDay: last.timeOfDay, weather: last.weather, laps: last.laps, opponents: last.opponents };
  return { ...base, quality: params.quality ?? save.settings.quality };
}

/**
 * 시작할 때 온라인 기록판에 맞춘다: 로그인 상태를 서버에 맞추고(account.refresh) 그 뒤 못 올린 기록을 올린다(uploader.flush).
 * 맞추기가 거절돼도(계정 구독자가 던짐) 올리기는 돌고, 어느 쪽 오류도 console.error로 남길 뿐 처리 안 된 거절로 남기지 않는다.
 * 로그인을 기억하지 않으면(로그인 전 — 대부분의 플레이어) 서버에 묻지 않는다: 로그인 전 /api/me는 401이라 열 때마다 요청 하나를 쓰고
 * 브라우저 콘솔에 오류 줄(Failed to load resource)이 남는다(E2E가 콘솔 오류를 실패로 본다). 로그인하면 닉네임을 기억하므로 기억이 없으면
 * 로그인 전으로 친다 — flush도 로그인 전이면 아무것도 하지 않는다.
 */
export function syncOnline(
  account: Pick<AccountState, 'nickname' | 'refresh'>,
  api: Pick<Api, 'me'>,
  uploader: Pick<Uploader, 'flush'>,
): Promise<void> {
  if (account.nickname === undefined) return Promise.resolve();
  return account
    .refresh(api)
    .finally(() => uploader.flush())
    .catch((e: unknown) => console.error('시작할 때 온라인 기록판에 맞추다 오류가 났다', e));
}

/**
 * 계정 화면에서 로그인·계정 만들기에 성공한 뒤(account.set 다음 — 메뉴의 online.loggedIn): 결과 판이 로그인을 권하던 판이면 「확인 중」으로 바꾸고,
 * 그다음에 결과 판의 판부터 못 올린 기록을 올린다(순서: flush가 먼저 답하면 결과 판이 로그인 안내에서 바로 순위로 건너뛴다 — 계획 4부).
 * 올리기는 던지지 않지만, 거절돼도 console.error로만 남긴다.
 */
export function afterLogin(game: { onlineLoggedIn(): void; onlineRun(): RunRef | undefined }, uploader: Pick<Uploader, 'flush'>): void {
  game.onlineLoggedIn();
  uploader.flush(game.onlineRun()).catch((e: unknown) => console.error('로그인한 뒤 기록을 올리다 오류가 났다', e));
}

/**
 * 다른 탭에서 로그인했을 때(storage 이벤트): 이 탭 결과 판이 로그인을 권하던 판(login)이면 계정 화면 성공과 같은 길(afterLogin)을 한 번 탄다 —
 * 결과 판이 「로그인하면 랭킹에 오릅니다」 + 「L 로그인」으로 남지 않게. afterLogin이 결과 판을 확인 중으로 바꾸므로 한 번뿐이다.
 * 결과 판이 login이 아니면(결과 판이 없거나 이미 올렸거나 순위 줄 없는 판) 아무것도 하지 않는다: 올리기를 계정 구독 전체에 묶지 않는다
 * (다른 탭의 로그인에 열린 탭이 모두 같이 올리면 한도를 낭비한다 — 계획 4.5). 이 탭의 로그인(계정 화면의 account.set — here)에는 타지 않는다:
 * 계정 화면이 곧이어 loggedIn으로 afterLogin을 부르니 두 번 타지 않게. 돌려주는 함수로 끊는다.
 */
export function followOtherTabLogin(
  account: Pick<AccountState, 'subscribe'>,
  game: Parameters<typeof afterLogin>[0] & { onlineResult(): { state?: RankState } | undefined },
  uploader: Pick<Uploader, 'flush'>,
): () => void {
  return account.subscribe((now, from) => {
    if (from !== 'otherTab' || now === undefined) return;
    if (game.onlineResult()?.state?.kind !== 'login') return;
    afterLogin(game, uploader);
  });
}

/**
 * 기록 도전 기록이 순위표에 올라갈 때마다(올리기 답이 순위) 그 판의 코스(트랙·노면)를 알린다 — 메뉴의 online.onUploaded.
 * 랭킹 화면이 보고 있는 코스면 한 번 더 묻는다(로그인하고 돌아온 화면의 첫 답에는 막 올리기 시작한 내 줄이 없을 수 있다). 돌려주는 함수로 끊는다.
 */
export function uploadedCourses(uploader: { onRank(fn: RankListener): () => void }, fn: (course: BoardCourse) => void): () => void {
  return uploader.onRank((_key, state, run) => {
    if (state.kind === 'rank') fn({ trackId: run.trackId, surface: run.surface });
  });
}

/**
 * 임시(계획 Task 2.7에서 계정별 사본으로 바꾼다): 계정을 나누지 않는 옛 기록 도전 키 하나에 바로 쓴다(주행 중 미루기 없음).
 * 그때까지는 이 PC의 기록·올림 상태를 모든 계정이 같이 쓴다.
 */
const INTERIM_GHOST_KEY = 'apex-overdrive:ghosts';

/** 품질을 바꿔 다시 여는 동안 가림막 위 안내(앞 페이지의 마지막 화면과 다시 열린 페이지의 첫 화면이 같다). */
const RELOAD_NOTE = '그래픽 품질을 바꿔 다시 불러오는 중';

/**
 * 앱: 저장소 → 게임(3D) → 메뉴. 메뉴에서 고른 설정으로 레이스를 시작하고, 완주하면 기록을 저장한다.
 */
export class App {
  readonly game: Game;
  readonly menu: Menu;
  readonly save: SaveStore;
  /** 기록 도전 기록(메인 저장과 나눈 키 — 크기·손상을 격리). 저장소가 없으면 메모리에만(persistent 거짓). */
  readonly ghosts: GhostStore;
  private readonly params: LaunchParams;
  /** 메뉴로 시작했다(주소로 바로 달리거나 '바로 출발'로 다시 열린 실행이 아니다). */
  private readonly menuStart: boolean;
  /** 이번 실행의 그래픽 품질(시작할 때 고정). */
  private readonly quality: QualityLevel;
  private readonly uiRoot: HTMLElement;
  /** 전체 화면(F 키 · 메뉴 조작 안내 줄의 F). */
  readonly fullscreen: FullscreenControl;
  /** 랜딩의 게임 시작 버튼으로 왔으면 타이틀에서 시작할 때 한 번 전체 화면을 켠다. */
  private readonly startFullscreen: StartFullscreen;
  /** 온라인 기록판 서버(같은 출처의 /api). */
  readonly api: Api;
  /** 이 브라우저의 로그인 상태(한 탭에 하나 — 다른 탭의 로그인·로그아웃을 따라간다). */
  readonly account: AccountState;
  /** 기록 도전 기록 올리기(결승한 판은 Game이, 시작할 때 밀린 기록은 start가). 로그인 성공 뒤의 올리기는 계정 화면이 부른다. */
  readonly uploader: Uploader;

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement, params: LaunchParams, search: string) {
    const storage = browserStorage();
    this.save = new SaveStore(storage);
    // 저장소가 아예 없으면(사이트 데이터 차단·저장소 꺼짐) SaveStore는 메모리에만 두면서도 persistent가 참이다
    // (시험이 SaveStore(null)을 메모리 저장소로 쓴다). 이 실행에서는 아무것도 남지 않으므로 거짓으로 둔다(품질 안내를 묻지 않는다).
    if (!storage) this.save.persistent = false;
    this.params = params;
    this.uiRoot = uiRoot;
    // 캡처용(hud=0): 캔버스 위 UI를 통째로 숨긴다. 크기는 그대로 두어야 Game이 읽는 화면 크기가 맞다(display 대신 visibility).
    if (!params.hud) uiRoot.style.visibility = 'hidden';
    const direct = skipsMenu(params, search);
    // 품질을 낮추고 다시 열린 실행: 메뉴 없이 마지막 설정으로 바로 출발한다(한 번만, 출발하려던 종류 그대로).
    const quick = direct ? null : takeQuickStart(sessionStore());
    this.menuStart = !direct && !quick;
    const launch = launchFor(params, direct, this.save.data);
    this.quality = launch.quality ?? 'high';
    // 키 리스너 순서: Game이 만드는 KeyboardInput(window keydown)이 아래 Menu 것보다 먼저 등록돼야 한다.
    // 그래야 한 번의 keydown이 키 기록 → 메뉴 처리(출발·계속하기·다시 시작) → Game.leaveMenu·setPaused(false)의 눌림 지우기 순서로 돈다.
    // 순서가 바뀌면 메뉴에서 누른 Enter·⌫가 첫 주행 프레임에 기록 도전 안내 카드 닫기·다시 시작으로 샌다(App.browser.slow.test.ts).
    this.game = new Game(canvas, uiRoot, launch);
    this.ghosts = new GhostStore(storage, INTERIM_GHOST_KEY, new DeferredWriter(() => false));
    // 다른 탭이 기록 도전 기록을 쓰면 받아 합친다(R-8 — 이 탭이 쓸 때도 저장소의 최신을 먼저 합친다).
    this.ghosts.listen(window);
    this.game.ghosts = this.ghosts;
    // 온라인 기록판(설계 2-2): 로그인 상태는 기록 도전 저장과 같은 저장소에 닉네임만 기억한다.
    this.api = httpApi();
    this.account = new AccountState(storage);
    this.account.listen(window);
    this.uploader = new Uploader(this.api, () => this.ghosts, this.account);
    this.game.connectUploader(this.uploader);
    // 다른 탭에서 로그인하면: 이 탭 결과 판이 로그인을 권하던 판일 때만 그 판을 올린다(나머지 탭은 아무것도 하지 않는다).
    followOtherTabLogin(this.account, this.game, this.uploader);
    this.game.introSeen = this.save.data.seen.challengeIntro;
    this.game.onIntroSeen = () =>
      this.save.update((d) => {
        d.seen.challengeIntro = true;
      });
    this.fullscreen = new FullscreenControl(document, (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard);
    this.startFullscreen = new StartFullscreen(this.fullscreen, params.fullscreen && this.menuStart);
    listenFullscreenKeys(window, this.fullscreen, () => this.toggleFullscreen());
    // 설정의 소리 크기·주행 보조: 지금 값을 적용하고, 설정 화면에서 바꾸면 그 즉시 따라간다.
    linkSettings(this.save, this.game);
    this.menu = new Menu(uiRoot, this.save, {
      preview: (carId, paint) => this.game.previewCar(carId, paint),
      start: () => this.beginSavedRace(),
      startChallenge: () => this.beginChallenge(this.savedSetup()),
      restart: () => this.game.restartRace(),
      backToMenu: () => this.game.showMenu(),
      resume: () => this.game.setPaused(false),
      canPause: () => this.game.racing,
      pause: () => this.game.setPaused(true),
      stage: (screen) => this.game.setMenuStage(screen),
      previewConditions: (timeOfDay, weather) => this.game.previewConditions(timeOfDay, weather),
      previewTrack: (id) => this.game.previewTrack(id),
      raceInfo: () => this.game.raceSnapshot(),
      raceKind: () => this.game.raceKind,
      ghosts: this.ghosts,
      qualityAdvice: () => {
        const advice = adviseQuality(this.adviceGate(), this.game.perfReading());
        return advice ? { current: this.quality, advice } : undefined;
      },
      applyQuality: (level, kind) => this.applyQuality(level, kind),
      canFullscreen: () => this.fullscreen.supported,
      toggleFullscreen: () => this.toggleFullscreen(),
      titleStart: () => this.startFullscreen.onStart(),
      // 계정 화면(로그인·계정 만들기·계정 지우기): 화면은 게임을 모르고 이것만 안다.
      online: {
        api: this.api,
        account: this.account,
        loggedIn: () => afterLogin(this.game, this.uploader),
        result: () => this.game.onlineResult(),
        onResult: (fn) => this.game.onOnlineResult(fn),
        challengeCourse: () => this.game.challengeCourse(),
        onUploaded: (fn) => uploadedCourses(this.uploader, fn),
      },
    });
    this.game.onRaceFinished = (r) => {
      if (r.bestLapMs !== undefined) this.save.recordLap(r.trackId, r.bestLapMs, { carId: r.carId, timeOfDay: r.timeOfDay, weather: r.weather });
      this.save.recordRace({ position: r.position, distanceM: r.distanceM });
      this.menu.show('results');
    };
    // 기록 도전은 Game이 기록을 저장하고 결과 판을 띄운 뒤 부른다: 결과 화면(⌫ 다시 시작 · M 트랙·차 바꾸기) 키를 받는다.
    this.game.onChallengeFinished = () => this.menu.show('results');
    if (!direct) {
      // 첫 화면: 차·하늘이 자리 잡을 때까지 장면을 가렸다가 서서히 밝힌다(바뀌는 장면을 보이지 않는다).
      this.game.revealFirst();
      this.game.showMenu();
      if (quick) {
        // 다시 열린 뒤 장면이 밝아질 때까지(느린 PC는 길다) 가림막만 보이지 않게 안내 한 줄을 둔다.
        const note = new LoadingNote(uiRoot, RELOAD_NOTE);
        this.game.onRevealBegin = () => {
          note.remove();
          this.beginSaved(quick);
        };
      } else this.menu.show('title');
    }
    // 주소로 기록 도전(mode=challenge): 주소의 차·트랙·조건(없으면 게임 기본값) 그대로 메뉴 없이 시작한다.
    if (direct && params.mode === 'challenge') this.beginChallenge(this.game.setup);
    // 출발 전 품질 안내: 물어볼 수 있는 실행이면 메뉴 배경에서 성능을 잰다(화면 주기는 첫 화면 가림막 아래에서).
    if (this.params.perfCheck === 'auto' && mayAsk(this.adviceGate())) this.game.measurePerformance();
    // 탭을 떠나거나 창이 포커스를 잃거나 브라우저가 전체 화면을 끄면(사파리·파이어폭스의 Esc) 자동 일시정지,
    // 달리는 중에 페이지를 떠나려 하면 확인(자동 주행·배속 시험은 제외).
    const automated = params.autopilot || params.timeScale > 1;
    watchPage(document, window, {
      state: () => ({ racing: this.game.racing, underway: this.game.underway, menuOpen: this.menu.visible, automated }),
      pause: () => {
        this.game.setPaused(true);
        this.menu.show('pause');
      },
    }, this.fullscreen);
  }

  /** F 키·조작 안내 줄의 「F 전체 화면」: 사람이 직접 고른 뜻을 따른다(시작할 때 따로 켜지 않는다). */
  private toggleFullscreen(): void {
    this.startFullscreen.cancel();
    void this.fullscreen.toggle();
  }

  start(): void {
    this.game.start();
    // 계정 구독(subscribe)에 묶지 않는다: 다른 탭의 로그인(storage 이벤트)에 열린 탭이 모두 같이 올리면 한도(선수당 한 시간 100번)를 낭비한다.
    void syncOnline(this.account, this.api, this.uploader);
  }

  /** 마지막으로 고른 설정(save.last)으로 출발(메뉴의 출발 · 다시 열린 바로 출발). */
  private beginSavedRace(): void {
    this.game.beginRace(this.savedSetup());
  }

  /** 마지막으로 고른 설정으로 그 종류를 출발(품질을 바꾼 뒤). */
  private beginSaved(kind: QuickStart): void {
    if (kind === 'challenge') this.beginChallenge(this.savedSetup());
    else this.beginSavedRace();
  }

  /** 마지막으로 고른 설정(save.last). */
  private savedSetup(): RaceSetup {
    const l = this.save.data.last;
    return { carId: l.carId, paint: l.paint, trackId: l.trackId, timeOfDay: l.timeOfDay, weather: l.weather, laps: l.laps, opponents: l.opponents };
  }

  /**
   * 기록 도전 출발(혼자 한 바퀴 — 랩·상대 수는 쓰지 않는다). 차 색은 그대로 넘긴다: 기본 색(없음)은 Game이 기록에 STOCK_PAINT로 남긴다.
   * 메뉴의 기록 도전 출발은 savedSetup()으로 부른다(기록 도전 설정 화면이 고른 트랙·조건을 save.last에 남긴다).
   */
  private beginChallenge(base: RaceSetup): void {
    this.game.beginRace({ ...base, kind: 'challenge' });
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

  /** 품질을 낮추고 다시 연다(품질은 시작할 때 고정 — 셰이더 재컴파일 방지). 다시 열리면 메뉴 없이 바로 출발(kind 그대로). */
  private applyQuality(level: QualityLevel, kind: QuickStart): void {
    if (this.save.persistent) {
      this.save.update((d) => {
        d.settings.quality = level;
        d.settings.qualityCheck = 'answered';
      });
    }
    // persistent는 쓴 뒤에 다시 본다: 쓰기 자체가 실패하면(용량 초과·도중에 막힘) update 안에서 거짓으로 바뀐다.
    // (처음부터 저장소를 못 쓰면 adviceGate의 canApply가 거짓이라 묻지도 않는다 — 여기는 쓰다가 실패한 경우를 지킨다.)
    const plan = planQualityApply(level, this.quality, this.save.persistent);
    if (!plan.reload) {
      // 다시 열어도 품질이 남지 않는다: 이번 실행에서 답한 것으로만 치고 지금 품질로 출발한다.
      this.save.update((d) => {
        d.settings.quality = plan.quality;
        d.settings.qualityCheck = 'answered';
      });
      this.menu.hide();
      this.beginSaved(kind);
      return;
    }
    markQuickStart(sessionStore(), kind);
    this.menu.hide();
    this.game.coverScene();
    new LoadingNote(this.uiRoot, RELOAD_NOTE);
    location.reload();
  }
}
