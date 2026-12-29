import '../kit/tokens.css';
import './hud.css';
import './race-feedback.css';
import './challenge.css';
import './room.css';
import { LOGO_NAME, SITE_HOST } from '../../core/brand/logo';
import { logoUrl } from '../../core/brand/logoImage';
import type { HoldNoteKind } from '../copy';
import type { Prompt } from '../kit/promptBar';
import { Banner } from './Banner';
import { ChallengeIntro } from './ChallengeIntro';
import { ChallengeResult } from './ChallengeResult';
import { ClassSlot, h } from './dom';
import { DriftMeter } from './DriftMeter';
import { EdgeFlash } from './EdgeFlash';
import { FinishClock } from './FinishClock';
import { GhostTag } from './GhostTag';
import { HoldNote } from './HoldNote';
import { LapPanel } from './LapPanel';
import { Minimap } from './Minimap';
import { NameTags } from './NameTags';
import { OvertakePop } from './OvertakePop';
import { PositionBadge } from './PositionBadge';
import { Results, type ResultInfo, type ResultRow } from './Results';
import { RoomLayer } from './RoomLayer';
import { RoomResults } from './RoomResults';
import type { ResultBoard } from './roomResultsModel';
import { SkillChainMeter } from './SkillChainMeter';
import { SlipstreamTag } from './SlipstreamTag';
import { StartLights } from './StartLights';
import { Standings, type SectorColor, type StandingRow } from './Standings';
import { SpeedCluster } from './SpeedCluster';
import type {
  ChainHudEvent,
  ChainHudLink,
  ChallengeResultView,
  DriftHudEvent,
  GhostTagPlacement,
  HudState,
  MinimapMarker,
  MinimapTrack,
  NotifyKind,
  RankState,
  RoomFinishState,
  RoomHudState,
} from './types';

export type {
  ChainHudEvent,
  ChainHudLink,
  ChainHudState,
  ChallengeOutcomeKind,
  ChallengeResultView,
  DriftHudEvent,
  DriftHudState,
  GhostTagPlacement,
  HudState,
  MinimapMarker,
  MinimapTrack,
  NotifyKind,
  RankState,
  RoomAiFinisher,
  RoomFinisher,
  RoomFinishState,
  RoomHudState,
  RoomRacer,
  ScreenBox,
} from './types';
export { tagPlacement } from './GhostTag';
export type { ResultInfo, ResultRow } from './Results';
export type { SectorColor, StandingRow } from './Standings';

/** 결과 화면의 게임 이름: 찍어 올린 화면만 보고도 무슨 게임인지 알 수 있게 로고와 주소를 둔다. 결과 판이 떠 있는 동안만 보인다(hud.css). */
function resultMark(root: HTMLElement): void {
  const mark = h('div', 'hud-mark', root), logo = h('img', '', mark);
  logo.src = logoUrl();
  logo.alt = LOGO_NAME;
  h('span', 'hud-num', mark, SITE_HOST);
}

/** 레이스 HUD. 부모(위치 지정된 요소)를 가득 채우고 마우스 입력은 통과시킨다. */
export class Hud {
  private readonly root: HTMLDivElement;
  private readonly edges: EdgeFlash;
  private readonly lap: LapPanel;
  private readonly position: PositionBadge;
  private readonly minimap: Minimap;
  private readonly cluster: SpeedCluster;
  private readonly banner: Banner;
  private readonly driftMeter: DriftMeter;
  private readonly chainMeter: SkillChainMeter;
  private readonly overtakePop: OvertakePop;
  private readonly slipTag: SlipstreamTag;
  private readonly lights: StartLights;
  /** 기록 도전 출발 전 신호등을 오래 붙잡을 때 그 자리의 한 줄(「내 기록을 불러오는 중」 · 「상대 기록을 불러오는 중」). */
  private readonly holdNote: HoldNote;
  private readonly finishClock: FinishClock;
  private readonly results: Results;
  private roomResults: RoomResults | undefined;
  private readonly standings: Standings;
  private readonly ghostTag: GhostTag;
  private readonly room: RoomLayer;
  private readonly challengeIntro: ChallengeIntro;
  private readonly challengeResult: ChallengeResult;
  private readonly solo: ClassSlot;
  /** 기록 도전 결과 판이 떠 있다(미니맵·계기·타워를 걷는다). */
  private readonly resultShown: ClassSlot;

  constructor(parent: HTMLElement) {
    this.root = h('div', 'hud', parent);
    this.solo = new ClassSlot(this.root, 'is-solo');
    this.resultShown = new ClassSlot(this.root, 'is-result');
    // 니어미스 가장자리 번쩍임은 다른 판보다 아래에 깔리도록 먼저 붙인다.
    this.edges = new EdgeFlash(this.root);
    // 이름표도 장면 위 글자라 다른 판들보다 아래에 깐다(타워·알림·결과가 덮는다).
    this.ghostTag = new GhostTag(this.root);
    // 왼쪽 위 타이밍 타워: 내 랩(위)과 섹터·순위표(아래)가 판 하나에 담긴다.
    const tower = h('div', 'hud-tower hud-panel hud-frost');
    const tags = new NameTags(this.root, tower);
    this.root.append(tower);
    this.lap = new LapPanel(tower);
    this.position = new PositionBadge(this.root);
    this.minimap = new Minimap(this.root);
    this.cluster = new SpeedCluster(this.root);
    tags.avoid(this.cluster.root);
    this.banner = new Banner(this.root);
    const nitro = { target: () => this.cluster.nitroRect(), arrive: () => this.cluster.pulseNitro() };
    this.driftMeter = new DriftMeter(this.root, nitro);
    this.chainMeter = new SkillChainMeter(this.root, nitro);
    this.overtakePop = new OvertakePop(this.position.root);
    this.slipTag = new SlipstreamTag(this.root);
    this.lights = new StartLights(this.root);
    this.holdNote = new HoldNote(this.root);
    this.finishClock = new FinishClock(this.root);
    this.results = new Results(this.root);
    this.challengeResult = new ChallengeResult(this.root);
    this.challengeIntro = new ChallengeIntro(this.root);
    resultMark(this.root);
    this.standings = new Standings(tower);
    this.room = new RoomLayer(this.root, { tags, standings: this.standings, pop: this.overtakePop });
  }

  /**
   * 기록 도전(혼자 한 바퀴): 순위표·순위 배지·니어미스·추월 보상·스킬 체인을 숨기고(루트 클래스 is-solo)
   * 타워를 기록 도전 표시로(머리 「기록 도전」, 「최고」 → 「목표」, 「직전」 칸은 뺀다). 속도계·부스트는 그대로.
   * false면 기록 도전에서만 쓰는 것(타워 메모·이름표·안내 카드·결과 판)도 모두 걷는다.
   * 같은 값으로 다시 불러도 DOM을 건드리지 않는다.
   */
  setSolo(on: boolean): void {
    this.solo.set(on);
    this.lap.setChallenge(on);
    if (on) return;
    this.lap.setNote(undefined);
    this.ghostTag.set(null);
    this.holdNote.set(false);
    this.challengeIntro.hide();
    this.challengeResult.hide();
    this.resultShown.set(false);
  }

  /**
   * 타워 차이 딱지 자리 메모(첫 판 「첫 기록」). 있는 동안 차이 숫자는 숨긴다. undefined면 차이 숫자를 보인다.
   * 같은 값이면 DOM을 건드리지 않는다.
   */
  setLapNote(text: string | undefined): void {
    this.lap.setNote(text);
  }

  /** 반투명한 차 이름표: HUD 안 화면 좌표(px, 꼬리 끝)·크기(`tagPlacement`). null이면 숨김. 매 프레임 불러도 된다. */
  setGhostTag(p: GhostTagPlacement | null): void {
    this.ghostTag.set(p);
  }

  /**
   * 이번 판 상대의 이름: 상대 닉네임, undefined면 내 최고 기록과 겨룬다 — 반투명한 차 이름표(「내 최고 기록」 `MY_BEST_LABEL` — 처음 값)와
   * 기록 도전 타워 아래 줄 이름표(「목표」)를 함께 바꾼다. 같은 값이면 DOM을 건드리지 않는다.
   */
  setOpponentName(name: string | undefined): void {
    this.ghostTag.setLabel(name);
    this.lap.setTargetName(name);
  }

  /**
   * 처음 안내 카드(화면 가운데). retryKey = 다시 시작 키캡 글자(`retryKeyLabel()`).
   * Enter는 Game이 듣고 hideChallengeIntro()를 부른다. onClose는 카드를 마우스로 눌러 닫을 때 한 번 불린다.
   */
  showChallengeIntro(retryKey: string, onClose: () => void): void {
    this.challengeIntro.show(retryKey, onClose);
  }

  /** 안내 카드를 숨긴다(onClose는 부르지 않는다). */
  hideChallengeIntro(): void {
    this.challengeIntro.hide();
  }

  /**
   * 기록 도전 결과 판(`outcomeView`의 결과를 그대로). 연출 중(setCinema)에도 남고 hideResults()가 같이 숨긴다.
   * 아래 키 안내는 메뉴 결과 화면이 그린다. 떠 있는 동안 미니맵·속도계·타워를 걷는다(루트 클래스 is-result):
   * 노트북 크기 창(1366×657·1280×650)에서는 --u가 더 줄지 않아 판이 계기를 덮고, 메뉴 결과 화면의 안내 줄이 미니맵 자리에 놓인다.
   * 타워를 남기면 같은 숫자(이번·목표·차이)가 결과 판과 두 번 보인다.
   */
  showChallengeResult(view: ChallengeResultView): void {
    this.challengeResult.show(view);
    this.resultShown.set(true);
  }

  /**
   * 기록 도전 결과 판의 온라인 순위 상태만 바꾼다(올린 판의 답이 늦게 왔을 때 — 첫 상태는 view.online).
   * 결과 판을 다시 그리지 않고 순위 줄만 고친다(들어오는 연출도 다시 하지 않는다 — ChallengeResult.setRank).
   */
  setChallengeRank(state: RankState): void {
    this.challengeResult.setRank(state);
  }

  /** 지금 로그인 상태인가: 기록 도전 결과 판의 못 올림 줄 문구만 가른다(떠 있으면 그 줄만 다시 쓴다 — ChallengeResult.setSignedIn). */
  setSignedIn(signedIn: boolean): void {
    this.challengeResult.setSignedIn(signedIn);
  }

  /** 순위표와 이번 랩 섹터 색. */
  setStandings(rows: readonly StandingRow[], sectors: readonly SectorColor[]): void {
    this.standings.update(rows, sectors);
  }

  /** 이번 랩 섹터 색만(친구 방 — 순위표는 update의 room이 그린다). */
  setSectors(sectors: readonly SectorColor[]): void {
    this.standings.setSectors(sectors);
  }

  /** 출발 신호등: 켜진 등 수, 카운트다운 중인지, 3D 갠트리 신호등이 화면에 잘 보이는지(그러면 HUD 쪽은 숨김). */
  setStart(lightsOn: number, counting: boolean, dt: number, gantryInView = false): void {
    this.lights.update(lightsOn, counting, dt, gantryInView);
  }

  /**
   * 기록 도전 출발 전 신호등을 붙잡은 동안의 한 줄(붙잡는 동안 숨는 신호등 판 자리). Game이 1초 넘게 붙잡을 때만 켠다.
   * kind = 무엇을 기다리는지(HOLD_NOTE — 「내 기록을 불러오는 중」(기본) · 「상대 기록을 불러오는 중」). 같은 값이면 DOM을 건드리지 않는다.
   */
  setHoldNote(show: boolean, kind?: HoldNoteKind): void {
    this.holdNote.set(show, kind);
  }

  /** 새 레이스: 남은 GO 글자 등을 지운다. */
  resetStart(): void {
    this.lights.reset();
  }

  /** 결과표. title을 주지 않으면 기본 제목 "레이스 결과". 떠 있는 동안에는 연출 층의 레터박스가 걷힌다(cinema.css). */
  showResults(rows: readonly ResultRow[], title?: string, info?: ResultInfo): void {
    this.results.show(rows, title, info);
  }

  /** 떠 있는 레이스 결과표의 아래 한 줄만 바꾼다(숨어 있으면 아무 일도 없다 — Results.setNote). */
  setResultNote(note: string | undefined): void {
    this.results.setNote(note);
  }

  /** 떠 있는 결과 판(레이스 · 기록 도전)의 맨 아래에 다음 할 일을 단추로 놓는다(메뉴의 결과 화면이 정한다 — resultActions.ts). */
  setResultActions(actions: readonly Prompt[]): void {
    this.results.setActions(actions);
    this.challengeResult.setActions(actions);
  }

  /** 친구 방의 결과표(`resultBoard`의 결과를 그대로, 매 프레임 — 들어오는 대로 줄이 채워진다). 없으면 걷는다. hideResults()도 걷는다. */
  setRoomResults(board: ResultBoard | undefined): void {
    if (board) this.roomResults ??= new RoomResults(this.root);
    this.roomResults?.update(board);
  }

  /** 연출 중(결승 슬로모션·결과표): 주행 HUD를 걷고 결과표만 남긴다. */
  setCinema(on: boolean): void {
    this.root.classList.toggle('is-cinema', on);
  }

  hideResults(): void {
    this.results.hide();
    this.roomResults?.update(undefined);
    this.challengeResult.hide();
    this.resultShown.set(false);
  }

  /** 트랙 중심선을 미니맵에 한 번 그린다. startIndex = 출발선 점 번호. */
  setTrack(track: MinimapTrack, startIndex: number): void {
    this.minimap.setTrack(track, startIndex);
  }

  /**
   * 매 프레임 호출. 바뀐 값만 DOM에 쓴다.
   * room = 친구 방 레이스: 순위표 · 이름표 · 미니맵의 친구 점을 이것으로 그리고(setStandings는 부르지 않는다) 추월당한 순간도 여기서 읽는다. 없으면 모두 걷는다.
   */
  update(state: HudState, markers: readonly MinimapMarker[], dt: number, room?: RoomHudState): void {
    const quiet = this.room.update(room, dt);
    this.finishClock.setOffline(!!room?.offline && !room.grid);
    const mine = room?.racers[room.me]?.state;
    this.lap.update(state, mine);
    this.position.update(state, quiet, mine === 'left');
    this.cluster.update(state, dt);
    this.minimap.update(markers, room);
    this.driftMeter.update(state.drift, state.driftAngleDeg, dt);
    this.chainMeter.update(state.chain, dt);
    this.slipTag.update(state.slipstream, dt);
  }

  /** 친구 방: 종료 시계(매 프레임 — 마감이 정해지면 뜬다). 결승 연출(setCinema)이 걷는다. */
  setFinishClock(s: RoomFinishState | undefined): void {
    this.finishClock.update(s);
  }

  /** 친구 방에서 Esc를 한 번 눌렀다: 포기를 되묻는 한 줄. left = 남은 시간의 몫(1 → 0), 없으면 걷는다. */
  setQuitNote(left: number | undefined): void {
    this.finishClock.setQuit(left);
  }

  /** 드리프트가 끝난 순간: 확정이면 +점수가 니트로 게이지로 날아가고, 실패면 빨간 DRIFT FAILED. */
  driftEvent(e: DriftHudEvent): void {
    this.driftMeter.event(e);
  }

  /** 스킬 체인에 기술 하나를 이었다(NEAR MISS +620 같은 줄). */
  chainLink(link: ChainHudLink): void {
    this.chainMeter.link(link);
  }

  /** 스킬 체인이 끝난 순간: 확정이면 +총점이 니트로 게이지로, 끊기면 빨간 CHAIN BROKEN. */
  chainEvent(e: ChainHudEvent): void {
    this.chainMeter.event(e);
  }

  /** 니어미스: 스친 쪽 화면 가장자리가 번쩍이고 니트로 게이지가 빛난다(보너스가 찼다). closeness 0~1. */
  nearMiss(side: 'left' | 'right', closeness = 1): void {
    this.edges.flash(side, closeness);
    this.cluster.pulseNitro();
  }

  /** 추월: 순위 배지 옆에 OVERTAKE(슬립스트림을 타다 추월하면 SLIPSTREAM PASS)와 앞지른 차 이름. 친구 방에서는 잇단 추월을 한 판에 모은다(OVERTAKE ×2). */
  overtake(name: string, slipstream: boolean): void {
    this.overtakePop.show(name, slipstream, this.room.active);
  }

  /** 가운데 알림 판(약 1.8초 뒤 사라짐). info = 흰 판, record = 보라, warning = 깜박이는 빨강. */
  notify(text: string, kind: NotifyKind = 'info'): void {
    this.banner.show(text, kind);
  }

  /** 풀릴 때까지 떠 있는 빨간 경고(거꾸로 달리는 동안의 WRONG WAY). null이면 바로 걷는다. 매 프레임 불러도 된다. */
  setWarning(text: string | null): void {
    this.banner.hold(text);
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('is-hidden', !v);
  }

  dispose(): void {
    this.banner.dispose();
    this.driftMeter.dispose();
    this.chainMeter.dispose();
    this.overtakePop.dispose();
    this.room.dispose();
    this.root.remove();
  }
}
