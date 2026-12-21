import { toBase64 } from '../core/base64';
import { surfaceOf, type Surface } from '../data/challenge';
import type { TimeOfDay, Weather } from '../data/conditions';
import { carShownMs, needsRebuild, playbackOf, type GhostEntry, type GhostStore, type SubmitResult } from '../save/ghostStore';
import { encodeInputs, encodeMarks, encodeMotion } from '../sim/race/ghostCodec';
import { GhostPlayback } from '../sim/race/ghostPlayback';
import { GhostRecorder } from '../sim/race/ghostRecorder';
import type { SoloRun, SoloTick } from '../sim/race/soloRun';
import { soloStart, startSoloRun, type SoloStart } from '../sim/race/soloStart';
import type { Track } from '../sim/track/track';
import type { AssistLevel } from '../sim/vehicle/assistLevels';
import type { DriverInput } from '../sim/vehicle/types';
import type { Vehicle } from '../sim/vehicle/vehicle';
import { SIM_VERSION } from '../sim/version';
import { outcomeView, rivalOutcomeView, tooLongView, type OutcomeView } from './challengeOutcome';
import type { ReadyRival } from './rivalGhost';

/** 기록 도전 한 판의 조건(기록에 그대로 남는다). 물리의 그립·보조도 이것(날씨·보조 단계)에서 정한다. */
export interface ChallengeSetup {
  carId: string;
  paint: number;
  trackId: string;
  timeOfDay: TimeOfDay;
  weather: Weather;
  assists: AssistLevel;
}

export interface ChallengeOptions {
  /** 조작 기록을 남기는가(기본 참). 자동 주행 판은 매 틱 조작이 바뀌어 한 바퀴 30만 자가 넘는다 → 거짓(빈 문자열 = 검증 불가 기록). */
  keepInputs?: boolean;
}

export interface ChallengeFinish {
  result: SubmitResult;
  view: OutcomeView;
  /** 이번 판의 기록. 기록 한도(10분)를 넘긴 판은 만들지 않는다(undefined). */
  entry: GhostEntry | undefined;
  /**
   * 저장소가 기록을 받았는지(저장소를 못 쓰면 메모리에만 둔 경우도 참 — `store.persistent`).
   * 거짓이면 모양이 틀린 기록이라 버렸거나, 기록 한도를 넘겨 내지 않았다.
   */
  saved: boolean;
}

/**
 * 기록 도전 한 판 묶음: SoloRun(이번 판) · 기록기 · 목표 재생 · 저장을 묶는다. Game이 부르는 접착부(three 없음).
 * 다시 시작은 장면을 다시 짓지 않고 reset으로 차와 판만 새로 한다.
 * 판의 상대는 고른 상대(남의 기록 — setRival)가 있으면 그것, 없으면 내 칸 최고(target). 내 판은 상대와 상관없이 내 사본에 낸다.
 */
export class ChallengeSession {
  /** 이번 판(다시 시작마다 새로). */
  run: SoloRun;
  /**
   * 내 칸 최고(지금까지의 최고 기록, 없으면 첫 판) — 고른 상대가 없을 때 다음 판의 상대. 신기록을 내면 finish가 바로 이번 주행으로 바꾼다
   * (상대가 있어도 — 상대는 그대로다).
   * 이번 판(달리는 중·결승 뒤 감속 주행)의 반투명한 차·타워 「목표」·일시정지 줄은 opponent를 읽는다.
   */
  target: GhostPlayback | undefined;
  targetEntry: GhostEntry | undefined;
  /**
   * 이 묶음에서 바로 전에 끝낸 판의 시각(없으면 undefined). 못 깬 판이 이보다 빨랐으면 결과 판이 「직전보다 …초 빨라졌습니다」를 쓴다
   * (타워의 「직전」 칸은 없다).
   */
  previousMs: number | undefined;
  /**
   * 이번 판이 목표를 모르고 출발했다(Game이 출발 전 프레임마다 정하고 첫 틱부터는 그대로): 이 PC 사본이 아직 서버 「내 기록」을 받지 못한 채
   * (못 받음 · 기다리다 RECORDS_WAIT_MS를 넘김) 출발한 판 — 칸 최고가 없어 보여도 서버에는 있을 수 있다. 타워는 「첫 기록」 메모를 띄우지 않는다.
   * 결과도 「첫 기록」이라 단정하지 않는다(finish → outcomeView의 unknown). 판을 준비할 때마다(prepare) 거짓으로 돌아간다.
   */
  targetUnknown = false;
  /**
   * 이번 판이 그 코스의 첫 판이다(판을 준비할 때 · 출발 전 retarget 때 칸 최고가 없었다): 타워의 「첫 기록」 메모는 이때만(Game).
   * 칸 최고가 있는데 반투명한 차로 풀지 못한 판(조작 기록을 받지 못함 · 시간을 넘김 · 되살리지 못함)은 첫 판이 아니다 — 결과도 그 랩과 견준다.
   */
  firstRun = true;
  /** 이 묶음의 기록 도전 사본(만들 때의 계정 사본 — 달리는 사이 계정이 바뀌어도 판은 여기에 낸다). */
  readonly store: GhostStore;
  private readonly setup: ChallengeSetup;
  /** 판마다 차를 세울 시작 상태(soloStart — 검증 서버도 기록의 칸으로 같은 것을 낸다). */
  private readonly start: SoloStart;
  private readonly vehicle: Vehicle;
  private readonly keepInputs: boolean;
  private readonly recorder = new GhostRecorder();
  /** 이번 판이 겨루는 기록(판을 준비할 때의 상대 — faceOpponent). finish가 target을 바꿔도 끝난 판은 이것과 견준다. */
  private against: GhostPlayback | undefined;
  private againstEntry: GhostEntry | undefined;
  /** 이번 판 상대가 고른 상대면 그 닉네임 · 랩(opponentName — 결과도 상대 판 규칙). */
  private againstRival: { name: string; lapMs: number } | undefined;
  /** 고른 상대(setRival). playback이 없으면 풀 수 없는 기록이라 내 칸 최고와 겨룬다(같은 기록을 다시 받아도 다시 풀지 않게 기억만). */
  private rival: (ReadyRival & { playback: GhostPlayback | undefined }) | undefined;
  /** 이번 판을 낸 결과(같은 판에 두 번 내지 않는다). */
  private outcome: ChallengeFinish | undefined;

  /**
   * 저장소에서 칸(트랙 × 노면)의 최고 기록을 목표로 풀고, 첫 판을 준비한다(차를 출발 자리에 세운다). 최고 기록이 아직 움직임을 만들지 않은
   * 서버 기록(needsRebuild — 조작 기록을 아직 받지 않은 것 포함)이면 목표 없이 시작한다 — 버리지 않는다(Game이 출발 전에 조작 기록을 받고 되살려
   * retarget한다).
   * 출발선·시작 자리·그립·보조·부스트는 기록 조건(트랙·차·노면·보조 단계)에서 soloStart로 정해 기록과 물리가 어긋날 수 없다.
   * track = Game이 setup.trackId의 정의로 지은 트랙, vehicle = setup.carId로 보정한 플레이어 차(판마다 다시 쓴다).
   */
  constructor(store: GhostStore, setup: ChallengeSetup, track: Track, vehicle: Vehicle, options: ChallengeOptions = {}) {
    this.store = store;
    this.setup = { ...setup };
    const surface = surfaceOf(setup.weather);
    this.start = soloStart({ trackId: setup.trackId, carId: setup.carId, surface, assists: setup.assists }, track);
    this.vehicle = vehicle;
    this.keepInputs = options.keepInputs ?? true;
    this.loadTarget();
    this.run = this.prepare();
  }

  /**
   * 칸 최고를 다시 읽어 이번 판 목표로 삼는다: 움직임 없는 기록을 Game이 되살린 뒤, 신호등을 붙잡아 둔 출발 전에만 부른다.
   * 되살리지 못했으면(아직 움직임 없음) 그대로. 고른 상대가 있으면 상대는 그대로다(내 칸 최고 target · firstRun만 다시 읽는다). 이미 출발한 판이면 상대는 그대로 두고 다음 판부터 — 시간 차·반투명한 차가 판 도중 바뀌지 않게
   * (던지지 않는다: Game 프레임 안에서 부르므로 그 프레임의 나머지를 건너뛰게 된다).
   */
  retarget(): void {
    this.loadTarget();
    if (this.run.ticks !== 0) return;
    this.faceOpponent();
    this.firstRun = this.courseEmpty();
  }

  /**
   * 고른 상대(남의 기록 — RivalGhost.ready, undefined = 지움 · 내 최고 기록과 겨룸): 다음 판부터, 아직 첫 틱 전이면 이번 판부터의 상대(retarget과 같은 규칙 —
   * 출발한 판은 결과까지 겨루던 상대 그대로). 신기록을 내도 바뀌지 않는다. firstRun · targetUnknown · 내 판 저장은 상대와 상관없다(내 사본 칸 최고 기준).
   * 같은 기록 · 같은 이름이면 아무 일도 하지 않는다(Game이 프레임마다 불러도 다시 풀지 않는다). 풀 수 없는 기록이면 경고 한 번 남기고 내 최고 기록과
   * 겨룬다(던지지 않는다 — Game 프레임 안에서 부른다). 이 묶음과 다른 코스(트랙 · 노면)의 기록이면 경고 한 줄 남기고 무시한다(대비용 — RivalGhost.ready가 코스로 거른다).
   */
  setRival(r: ReadyRival | undefined): void {
    const now = this.rival;
    if (r?.entry === now?.entry && r?.name === now?.name) return;
    const { trackId, surface } = this.course;
    if (r && (r.entry.trackId !== trackId || r.entry.surface !== surface)) {
      console.warn('다른 코스의 상대 기록이라 겨루지 않는다', { trackId, surface, got: { trackId: r.entry.trackId, surface: r.entry.surface }, name: r.name });
      return;
    }
    this.rival = r && { entry: r.entry, name: r.name, playback: rivalPlayback(r.entry) };
    if (this.run.ticks === 0) this.faceOpponent();
  }

  /** 판을 준비할 때(첫 틱 전)의 상대를 세운다: 풀린 고른 상대가 있으면 그것, 없으면 내 칸 최고. */
  private faceOpponent(): void {
    const r = this.rival;
    if (r?.playback) {
      this.against = r.playback;
      this.againstEntry = r.entry;
      this.againstRival = { name: r.name, lapMs: r.entry.lapMs };
    } else {
      this.against = this.target;
      this.againstEntry = this.targetEntry;
      this.againstRival = undefined;
    }
  }

  /** 지금 사본의 이 코스에 칸 최고가 없는가(움직임 없는 기록이어도 있다). */
  private courseEmpty(): boolean {
    const { trackId, surface } = this.course;
    return this.store.slot(trackId, surface)?.best === undefined;
  }

  /** 칸 최고를 목표로 푼다. 없거나 아직 움직임 없는 기록이면 그대로 둔다 — 지금 목표와 같은 기록이면 다시 풀지 않는다. */
  private loadTarget(): void {
    const { trackId, surface } = this.course;
    const best = this.store.slot(trackId, surface)?.best;
    if (!best || needsRebuild(best) || best === this.targetEntry) return;
    try {
      this.target = playbackOf(best);
      this.targetEntry = best;
    } catch {
      // 대비용(저장소가 읽을 때·받을 때 이미 풀어 본다): 풀리지 않으면 저장소에서도 버리고(차별 최고는 남는다) 목표 없이 겨룬다.
      this.store.discardBest(trackId, surface);
    }
  }

  /** 이 묶음의 코스(트랙 × 노면 — 기록 칸이자 온라인 순위표 단위). 결과 화면의 「L 랭킹」가 연다(저장하지 못한 판에서도 맞게). */
  get course(): { trackId: string; surface: Surface } {
    return { trackId: this.setup.trackId, surface: surfaceOf(this.setup.weather) };
  }

  /** 이번 판이 겨루는 기록(반투명한 차·타워 「목표」·일시정지 줄): 달리는 중에도, 결승 뒤 감속 주행 동안에도 판을 준비할 때의 것. */
  get opponent(): GhostPlayback | undefined {
    return this.against;
  }

  get opponentEntry(): GhostEntry | undefined {
    return this.againstEntry;
  }

  /** 이번 판 상대의 이름(이름표 · 타워 · 일시정지 줄): 고른 상대면 닉네임, 내 최고 기록이면 undefined(「내 최고 기록」). */
  get opponentName(): string | undefined {
    return this.againstRival?.name;
  }

  /**
   * 다시 시작: 차를 출발 자리에 세우고 새 판을 준비한다. 부스트 게이지까지 새 차와 같게 되돌린다.
   * 결승선을 지났는데 아직 결과를 내지 않은 판이면 먼저 낸다(바로 다시 시작해도 기록을 잃지 않게).
   * 칸 최고를 다시 읽어 새 판의 목표로 삼는다: Game이 같은 설정으로 묶음을 다시 쓰는 사이(메뉴에 다녀옴) 사본에 서버 답이 합쳐져 되살아난 기록 ·
   * 다른 탭의 더 빠른 기록과 겨루게. 고른 상대가 있으면 새 판도 그 상대와 겨룬다.
   */
  reset(): void {
    if (this.run.finished && !this.outcome) this.finish();
    this.loadTarget();
    this.run = this.prepare();
  }

  private prepare(): SoloRun {
    const run = startSoloRun(this.start, this.vehicle);
    this.recorder.begin(run);
    this.faceOpponent();
    this.firstRun = this.courseEmpty();
    this.outcome = undefined;
    this.targetUnknown = false;
    return run;
  }

  /** 출발 신호 뒤 한 틱: run.tick + 기록(결승선을 지난 틱까지만 — 뒤 감속 주행은 남기지 않는다). 돌려준 SoloTick은 다음 틱이 덮어쓴다. */
  tick(input: DriverInput): SoloTick {
    const run = this.run;
    const recording = !run.finished;
    const r = run.tick(input);
    if (recording) this.recorder.onTick(run, input, r);
    return r;
  }

  /**
   * 지금 시간 차(ms, 음수 = 앞섬): 마지막으로 지난 10m 표지에서 이번 판과 상대(opponent)의 시각 차.
   * 양쪽 다 같은 SoloRun 코드가 남긴 표지라, 이 페이지에서 기록한 상대와 똑같이 달리면 정확히 0이다
   * (저장소에서 푼 상대는 표지가 Float32라 2분 안쪽 시각에서 0.004ms 안팎 어긋날 수 있다). 표지 사이를 보간하면 정지 출발 직후 수십 ms 어긋난다.
   * 표지마다 바뀌어(빠를 때 1초에 여러 번) 숫자가 튀지 않는다. 상대가 없거나, 출발선(첫 표지) 전이거나, 상대에 그 표지가 없으면 undefined.
   * 결승선을 지난 뒤로는 상대와의 최종 차.
   */
  gapMs(): number | undefined {
    const t = this.against;
    if (!t) return undefined;
    const run = this.run;
    if (run.lapMs !== undefined) return run.lapMs - t.lapMs;
    const k = run.marks.length - 1;
    if (k < 0) return undefined;
    const at = t.markAt(k);
    if (at === undefined) return undefined;
    const gap = run.marks[k]! - at;
    // 상대는 다음 표지를 이미 지났는데 나는 아직이면 적어도 그만큼은 뒤져 있다(멈추거나 돌아도 숫자가 굳지 않게).
    const next = t.markAt(k + 1);
    return next === undefined ? gap : Math.max(gap, run.timeMs - next);
  }

  /**
   * 결승선을 지난 직후 한 번: 기록을 저장하고 결과를 돌려준다. 신기록이면 target을 이번 주행으로 바꾼다.
   * 결과는 이번 판 상대와 견준다: 고른 상대와 겨룬 판이면 상대 판 규칙(rivalOutcomeView), 아니면 내 칸 최고(outcomeView).
   * 저장소가 받지 않는 기록(모양이 틀림)이어도 예외 없이 결과 판은 돌려준다(saved = false). 같은 판에 다시 부르면 처음 결과.
   */
  finish(): ChallengeFinish {
    if (this.outcome) return this.outcome;
    const run = this.run;
    const lapMs = run.lapMs;
    if (lapMs === undefined) throw new Error('결승선을 지나기 전에는 기록을 낼 수 없다');
    const s = this.setup;
    const surface = surfaceOf(s.weather);
    const rival = this.againstRival;
    if (this.recorder.overLimit) {
      // 10분이 넘은 판(자리를 비운 판 등): 기록이 잘렸으니 내지 않는다. 지금 칸과 견준 시각만 보이고,
      // 「직전보다 …초 빨라졌습니다」의 견줄 판(previousMs)으로도 삼지 않는다.
      const result = this.unsavedResult();
      this.outcome = { result, view: tooLongView(result, lapMs, rival), entry: undefined, saved: false };
      return this.outcome;
    }
    const entry: GhostEntry = {
      format: 1,
      sim: SIM_VERSION,
      trackId: s.trackId,
      surface,
      carId: s.carId,
      paint: s.paint,
      timeOfDay: s.timeOfDay,
      weather: s.weather,
      assists: s.assists,
      lapMs,
      date: new Date().toISOString(),
      motion: toBase64(encodeMotion(this.recorder.motion)),
      inputs: this.keepInputs ? toBase64(encodeInputs(this.recorder.log())) : '',
      marks: toBase64(encodeMarks(run.marks)),
    };
    let result: SubmitResult;
    let saved = true;
    try {
      result = this.store.submit(entry);
    } catch {
      // 저장하면 다음에 읽을 때 칸이 통째로 버려질 기록: 저장하지 않고 지금 칸과 견준 결과만 보인다.
      saved = false;
      result = this.unsavedResult();
    }
    const view = rival
      ? rivalOutcomeView(result, lapMs, rival, saved, this.previousMs, this.targetUnknown)
      : outcomeView(result, lapMs, saved, this.previousMs, this.targetUnknown);
    if (result.newBest) {
      this.target = new GhostPlayback(this.recorder.motion.slice(), run.marks.slice(), lapMs);
      this.targetEntry = entry;
    }
    this.previousMs = lapMs;
    this.outcome = { result, view, entry, saved };
    return this.outcome;
  }

  /** 저장하지 않은 판의 결과: 지금 칸과 견준 시각만. 그 차는 저장소의 submit과 같은 화면 시각(carShownMs — 물리와 상관없이 가장 빠른 것). */
  private unsavedResult(): SubmitResult {
    const { trackId, surface } = this.course;
    const slot = this.store.slot(trackId, surface);
    const car = slot?.cars[this.setup.carId];
    return { newBest: false, carBest: false, prevBestMs: slot?.best?.lapMs, prevCarBestMs: car && carShownMs(car) };
  }
}

/** 고른 상대 기록의 재생기. 풀리지 않으면(대비용 — RivalGhost가 되살린 기록이라 풀린다) 경고하고 undefined. */
function rivalPlayback(e: GhostEntry): GhostPlayback | undefined {
  try {
    return playbackOf(e);
  } catch (err) {
    console.warn('상대 기록을 풀지 못해 내 최고 기록과 겨룬다', err);
    return undefined;
  }
}
