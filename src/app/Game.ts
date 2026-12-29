import { Color, Group, Object3D, PerspectiveCamera, Scene, SpotLight, Timer, Vector3, type Mesh, type WebGLRenderer } from 'three';
import { AudioEngine, EngineVoice, RoadVoice } from '../audio/AudioEngine';
import { EngineLoopBank } from '../audio/engineLoops';
import { PassBySounds, wallJoints, type PassByListener, type WhooshShape } from '../audio/passBy';
import { DriftVoice } from '../audio/driftVoice';
import { ExhaustEvents, ExhaustVoice, type ExhaustFrame } from '../audio/exhaustVoice';
import { launchCue } from '../audio/launchCue';
import { RewardVoice } from '../audio/rewardVoice';
import { ScrapeVoice } from '../audio/scrapeVoice';
import { LampWatch, loadStartClips, StartVoice } from '../audio/startVoice';
import { REFERENCE_VOLUME } from '../audio/volume';
import { clamp, damp, lerp, smoothstep } from '../core/math';
import { stockPaint } from '../data/stockPaints';
import { CARS } from '../data/cars';
import { surfaceOf, type Surface } from '../data/challenge';
import { shortName } from '../data/drivers';
import type { MenuScreen } from '../ui/menu/Menu';
import type { RaceInfo, RaceKind } from '../ui/menu/types';
import { resolveConditions, type Conditions, type TimeOfDay, type Weather } from '../data/conditions';
import { trackById, TRACKS } from '../data/tracks';
import { citySceneryOf, onRealLand, type IntroAerial, type TrackDef } from '../data/tracks/types';
import { KeyboardInput } from '../input/keyboard';
import { DEFAULT_STEERING } from '../input/steeringFilter';
import type { RaceView, RoomView } from '../online/room/protocol';
import type { RunRef } from '../online/uploader';
import { ChaseCamera, DEFAULT_CHASE } from '../render/camera/chase';
import { aerialIn, aerialShade, finishPose, introDuration, introPose, introShot, newPose, type CamPose, type CarPose, type StartLine } from '../render/camera/cinematic';
import { keepInside } from '../render/camera/wallClear';
import { buildCar, type CarModel } from '../render/car/buildCar';
import { fetchGhostModel, GhostCar, ghostShaders, loadGhostModel } from '../render/car/ghostCar';
import { lodPolicy } from '../render/car/carLod';
import { modelFitFor } from '../render/car/carModels';
import { loadModelCar } from '../render/car/modelCar';
import { CarView, type Pose } from '../render/car/carView';
import { hoodEyeOf, lookFromHood } from '../render/car/hoodEye';
import { FirstUse } from '../render/core/firstUse';
import { DynamicResolution } from '../render/core/dynamicResolution';
import { wallDim } from '../render/core/nearLight';
import { loadsPending } from '../render/core/pendingLoads';
import { RenderPipeline } from '../render/core/pipeline';
import { blurFrom, qualitySettings, type QualitySettings } from '../render/core/quality';
import { Environment } from '../render/env/environment';
import { ReflectionProbe, probeSettings, type ProbeCar } from '../render/env/reflectionProbe';
import { LampLights } from '../render/track/lampLights';
import { Precipitation } from '../render/weather/precipitation';
import { AirStreaks } from '../render/fx/airStreaks';
import { CarFx } from '../render/fx/carFx';
import { SlipstreamFx, type SlipLead } from '../render/fx/slipstreamFx';
import { buildTrackScene, startFiles, type SceneFiles, type TrackScene } from '../render/track/trackScene';
import { CROWD_HYPE, crowdHypeTarget, stepCrowdHype } from '../render/track/scenery/crowd';
import { roomAtlas } from '../render/track/scenery/interiorAtlas';
import { buildGantryLights, panelOnScreen, type GantryLights } from '../render/track/scenery/gantryLights';
import { gantryFrame } from '../render/track/scenery/venueLayout';
import { coolDown } from '../sim/ai/coolDown';
import { AiDriver } from '../sim/ai/driver';
import { rivalLine, type RacingLine } from '../sim/ai/racingLine';
import type { Contact } from '../sim/collision/collision';
import { DriftScore, driftNitro } from '../sim/race/drift';
import { NEAR_MISS, nearMissNitro, nearMissPoints } from '../sim/race/nearMiss';
import { OvertakeTracker, overtakeNitro, overtakePoints, type OvertakeEvent } from '../sim/race/overtake';
import { createGhostPose, type GhostPlayback } from '../sim/race/ghostPlayback';
import type { GridSlot } from '../sim/race/roomGrid';
import { RaceSession, gridSlots } from '../sim/race/session';
import { SKILL_LABEL, SkillChain, chainNitro, type SkillKind } from '../sim/race/skillChain';
import { SlipstreamScore } from '../sim/race/slipstreamScore';
import { SIM_STEP as STEP } from '../sim/step';
import { SURFACES } from '../sim/track/surfaces';
import { buildTrack, type Track } from '../sim/track/track';
import type { AssistLevel } from '../sim/vehicle/assistLevels';
import { calibrate } from '../sim/vehicle/calibrate';
import { emptyInput, type CarSpec } from '../sim/vehicle/types';
import { Vehicle } from '../sim/vehicle/vehicle';
import { CinemaOverlay } from '../ui/hud/Cinema';
import { Curtain } from '../ui/hud/Curtain';
import { ControlsHint } from '../ui/hud/ControlsHint';
import { DRIFT_MIN, formatLapTime } from '../ui/hud/format';
import { Hud, tagPlacement, type HudState, type MinimapMarker, type ResultRow, type SectorColor, type StandingRow } from '../ui/hud/Hud';
import type { HoldNoteKind } from '../ui/copy';
import { AskTwice } from '../ui/kit/askTwice';
import { isTyping } from '../ui/kit/focusNav';
import { retryKeyLabel } from '../ui/kit/platform';
import type { Prompt } from '../ui/kit/promptBar';
import type { GhostEntry, GhostStore } from '../save/ghostStore';
import { CarTags } from '../ui/online/carTags';
import { SceneVeil } from '../ui/sceneVeil';
import { isSafari, surelySlow } from './qualityAdvice';
import { ReadyPreview } from './readyPreview';
import { settleWithin } from './settleWithin';
import { CarPack } from './carPack';
import { LoadLine, ModelCache, ModelSwap } from './carSwap';
import type { OutcomeView } from './challengeOutcome';
import { CHALLENGE_SHOW, FIRST_RUN_NOTE, challengeCountdown, challengeSetupOf, chimesRecord, ghostTimeMs, keepsChallengeInputs, overlapFade, safeFinishView, sameChallengeSetup } from './challengeMode';
import { ChallengeRank, type ChallengeUpload } from './challengeRank';
import { ChallengeSession, type ChallengeSetup } from './challengeSession';
import { DebugOverlay, type ResolutionInfo } from './DebugOverlay';
import { devKeysActive } from './devKeys';
import { DriveAssist } from './driveAssist';
import { FirstReveal } from './firstReveal';
import { FixedStepper } from './fixedStep';
import { frameCost } from './frameCost';
import { FrameHit } from './frameHit';
import { framePace } from './framePace';
import { PeriodSampler } from './framePeriod';
import type { LaunchParams } from './launchParams';
import { rivalLineup, shuffled, type RivalEntry } from './lineup';
import { MenuStage, STAGE, Settled, inCameraZone, openSide, stageCar, stageFor, stageRivalsAfter, stageToWorld, turnedOrigin, type StageFocus, type StageRoom } from './menuStage';
import { LostWatch, type Lost } from './lostWatch';
import type { Presence } from './pageGuard';
import { PerfProbe, type PerfReading } from './perfProbe';
import { raceInfo } from './raceInfo';
import { raceSeeds, type RaceSeeds } from './raceSeeds';
import { MENU_BUDGET_MS, RebuildQueue, START_BUDGET_MS, type FetchCourseBest } from './rebuildQueue';
import { RECORDS_WAIT_MS, RecordsWait, holdNoteFor } from './recordsWait';
import { RivalGhost, type FetchRival } from './rivalGhost';
import { Rivals } from './Rivals';
import { Cut } from './room/cut';
import { HiddenBeat } from './room/hiddenBeat';
import { lobbyAi } from './room/lobbyAi';
import { TURN_LEAD_MS, turnsIn } from './room/raceStart';
import { roomFinish, type RoomFinish } from './room/roomFinish';
import { RoomHud } from './room/roomHud';
import { keyDrive } from '../sim/room/keyDrive';
import { aiCarId, RoomRivals, solidNow } from './room/roomRivals';
import { RoomScene } from './room/roomScene';
import { RoomSession, type RoomSessionDeps } from './room/roomSession';
import { ROOM_SHOW, roomSetup } from './room/roomSetup';
import { RoomTune } from './room/roomTune';
import { sceneCar } from './room/sceneCar';
import { StartTurn, TURN_S } from './room/startTurn';
import { ShiftKick } from './shiftKick';
import { TrackPreview } from './trackPreview';
import { SHOW, Showtime, hintLayout, showOptionsFor, type ShowEvent, type ShowOptions } from './showtime';
import { comfortFromQuery, SPEED_FEEL, SpeedFeel } from './speedFeel';
import { SweepWatch } from './sweepWatch';
import { openTuningPanel } from './TuningPanel';

/** 이보다 센 충돌(속도 변화 m/s)이면 스킬 체인이 끊긴다. 가볍게 스치는 것은 봐준다. */
const CHAIN_BREAK = 4;

/** 친구 방에서 출발 신호가 꺼진 지 이만큼(초) 지나 돌아왔으면 출발 소리를 내지 않는다. 그사이 켜진 신호등의 소리도 그렇다. */
const LATE_GO = 0.25;
/** 친구 방에서 화면의 일을 늦게 시작한 것을 이만큼(ms)까지 되돌려 읽는다. */
const LATE_MAX_MS = 100;

/** 완주 요약(저장·결과 화면용). */
export interface RaceSummary {
  position: number;
  totalCars: number;
  bestLapMs?: number;
  distanceM: number;
  carId: string;
  timeOfDay: TimeOfDay;
  weather: Weather;
  trackId: string;
}

/** 메뉴에서 고른 레이스 설정. */
export interface RaceSetup {
  carId: string;
  paint?: number;
  /** 달릴 트랙(없거나 지금 트랙이면 그대로). */
  trackId?: string;
  timeOfDay: TimeOfDay;
  weather: Weather;
  laps: number;
  opponents: number;
  /** 달리는 종류(없으면 레이스). challenge = 기록 도전: 상대 0대·정지 출발 한 바퀴를 내 최고 기록의 반투명한 차와 겨룬다(랩·상대 수는 무시). */
  kind?: 'race' | 'challenge';
}
/** 어두운 사이에 바꾼 장면이 매끄러워졌다고 보는 프레임 간격(ms) · 대기실의 이름표가 떠나며 사라지는 시간(초). */
const SMOOTH_MS = 50, TAG_FADE = 0.25;
/** 도는 카메라가 서기 0.3초 전(초): 계기판이 떠오르는 데 걸리는 만큼이라, 카메라가 서고 신호가 켜질 때는 다 보인다. */
const HUD_IN = TURN_S - 0.3;
/** 친구 방의 출발 소식과 그 방의 연결. */
interface RoomStart {
  race: RaceView;
  client: RoomSessionDeps['client'];
}

/** 반투명한 차 이름표를 띄우는 높이(차 지붕 위, m). */
const GHOST_TAG_HEIGHT = 1.6;
/** 셰이더 미리 컴파일을 기다리는 상한(ms): 넘으면 그냥 끼운다(처음 그릴 때 컴파일된다). */
const WARM_TIMEOUT_MS = 2000;
/** 늦게 받는 땅과 산을 기다리는 상한(ms). 넘으면 온 것만으로 연다(뒤늦게 오면 그때 붙는다). */
const SCENE_WAIT_MS = 20_000;
/** 레이스 설정에서 고른 시간대·날씨에 쓸 것을 받느라 장면을 그대로 두는 상한(초). 넘으면 온 것으로 바꾸고 나머지는 오는 대로 끼운다. */
const LOOK_WAIT_S = 10;
/** 상대 차 원본 받기를 플레이어 차 실사 모델이 올 때까지 미루는 상한(ms). 메뉴 첫 화면에는 상대 차가 안 보이므로 길게 둔다. */
const PLAYER_CAR_FIRST_MS = 30_000;
/** 방금 보던 플레이어 차 모델을 몇 개까지 보관하는지(차고에서 둘러보다 되돌아갈 때 다시 받아 손보지 않는다). */
const KEPT_CAR_MODELS = 3;
/** 메뉴 배경 그리드의 차종 원본을 받을 때, 하나 받고 다음 것까지 쉬는 시간(ms): 긴 프레임이 줄줄이 붙지 않게. */
const TEMPLATE_GAP_MS = 250;
/**
 * 화면 주기를 잴 때 rAF 시각을 모으는 프레임 수의 상한(framePeriod.ts PeriodSampler): 첫 화면 가림막이 다 덮인 동안 첫 프레임을 그린 뒤
 * 장면을 그리지 않고 시각을 모으다가, 가장 짧은 간격에 비슷한 것이 셋 모이거나(한가하면 시각 4개), 이만큼 모으거나, 가림막이 걷히기
 * 시작하면 끝내고 그 프레임부터 그린다. 그리지 않는 프레임은 많아야 이보다 하나 적다(가려져 있어 보이지 않는다).
 */
const PERIOD_FRAMES = 30;
/** AI 상대 수와 플레이어 출발 칸(0부터, 5번째). */
const RIVAL_COUNT = 7;
const PLAYER_GRID = 4;
/** 메뉴 배경의 AI 상대 수: 레이스 설정과 무관하게 늘 가득 찬 그리드(플레이어가 같은 칸에 서야 구도·배경이 같다). */
const MENU_RIVALS = RIVAL_COUNT;

/** 주행 보조 단계를 바꿨을 때 알림 글(단계 구성은 src/sim/vehicle/assistLevels.ts, 이름은 설정 화면과 같게). */
const ASSIST_LABEL: Record<AssistLevel, string> = { 0: '주행 보조: 모두 켬', 1: '주행 보조: 드리프트만', 2: '주행 보조: 끔' };

const TIME_KEYS: Record<string, TimeOfDay> = { Digit1: 'day', Digit2: 'sunset', Digit3: 'night' };
const WEATHER_KEYS: Record<string, Weather> = { Digit4: 'clear', Digit5: 'rain', Digit6: 'fog', Digit7: 'snow' };
const TIME_LABEL: Record<TimeOfDay, string> = { day: '낮', sunset: '노을', night: '밤' };
const WEATHER_LABEL: Record<Weather, string> = { clear: '맑음', rain: '비', fog: '안개', snow: '눈' };

type CameraMode = 'chase' | 'far' | 'hood';

/** 출발 신호(GO)·결승 통과 순간 화면 번쩍임 색(따뜻한 흰색 배수). */
const FLASH_TINT = [1, 0.96, 0.88] as const;

/** 반사에 비칠 상대 차. 아직 짓지 못했거나 반투명한 동안에는 비치지 않는다. */
const probeCar = (view: () => CarView | undefined, { dims: { length, width } }: CarSpec, paint: number): ProbeCar => ({
  get matrixWorld() {
    return view()!.model.root.matrixWorld;
  },
  get hidden() {
    return view()?.model.root.visible !== true;
  },
  length, width, color: new Color(paint),
});

/** 출발선 가운데 노면 점과 진행 방향(시네마틱 드론 경로 기준). */
function startLineOf(track: Track, startS: number): StartLine {
  const n = track.count;
  const i = ((Math.round(startS / track.spacing) % n) + n) % n;
  const h = Math.hypot(track.tx[i]!, track.tz[i]!) || 1;
  return { x: track.px[i]!, y: track.py[i]!, z: track.pz[i]!, fx: track.tx[i]! / h, fz: track.tz[i]! / h };
}

/** 주행 장면: 트랙 하나(도심 서킷 기본), 차 한 대, 추적 카메라, 시간대·날씨. */
export class Game {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(60, 1, 0.2, 9000);
  private readonly quality: QualitySettings;
  private readonly pipeline: RenderPipeline;
  private readonly renderer: WebGLRenderer;
  private readonly env: Environment;
  /** 플레이어 차를 따라다니는 실시간 반사(품질 낮음에서는 꺼져 구운 반사맵을 쓴다). 트랙마다 새로 짓는다. */
  private probe!: ReflectionProbe;
  private probeCars: ProbeCar[] = [];
  private readonly chaseConfig = DEFAULT_CHASE;
  private readonly chase = new ChaseCamera(this.chaseConfig);
  private readonly far = new ChaseCamera({ ...DEFAULT_CHASE, distance: 9.5, height: 3.2, lookHeight: 1.2 });
  private closeTuning?: () => void;
  // ── 트랙에 묶인 것: loadTrack이 (다시) 짓는다 ──
  private def!: TrackDef;
  private track!: Track;
  private trackScene!: TrackScene;
  /** 지금 트랙의 장면이 다 섰거나(늦게 받는 땅·산·빛·나무·관중과 하늘 사진까지) SCENE_WAIT_MS를 기다렸다. */
  private sceneUp = true;
  private sceneWait: Promise<void> = Promise.resolve();
  private lampLights!: LampLights;
  private readonly precipitation: Precipitation;
  private readonly fx: CarFx;
  /** 고속에서 카메라 곁을 스치는 공기·먼지 줄무늬. */
  private readonly air: AirStreaks;
  /** 슬립스트림을 타는 동안 앞차 꽁무니에서 내 차를 감싸 흐르는 바람 터널. */
  private readonly slipFx: SlipstreamFx;
  private readonly slipLeadPose: SlipLead = { x: 0, y: 0, z: 0, yaw: 0, halfLength: 2.2 };
  private vehicle!: Vehicle;
  private carView!: CarView;
  /** 플레이어 차의 화면 모델 교체(직접 만든 차 → 실사) 요청. */
  private readonly carSwap = new ModelSwap();
  /** 방금 보던 실사 모델 보관함과, 지금 모델의 보관 열쇠(직접 만든 차면 없음). */
  private readonly carModels = new ModelCache(KEPT_CAR_MODELS);
  private carModelKey?: string;
  /** 출발하면서 한 번 더 받아 본 차(reviveCar). */
  private lostCar?: string;
  private carIndex: number;
  private readonly keyboard = new KeyboardInput(window);
  private readonly stepper: FixedStepper;
  private readonly input = emptyInput();
  private readonly prev: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly hud: Hud;
  private line!: RacingLine;
  private rivals!: Rivals;
  private session!: RaceSession;
  private readonly raceDrift = new DriftScore();
  private driftVoice?: DriftVoice;
  private readonly racePack = new CarPack();
  private readonly lostWatch = new LostWatch();
  /** 지금 막혔거나 거꾸로 달리는 중인가. */
  private lost: Lost | undefined;
  private standingsTimer = 0;
  private readonly sectorColors: SectorColor[] = [null, null, null];
  /** 레이스 연출 단계: 출발 전 시네마틱 → 카운트다운 → 경주 → 결승 슬로모션 → 결과표. */
  private readonly show: Showtime;
  /** 레터박스·타이틀 카드·결승 자막·색종이. */
  private readonly cinema: CinemaOverlay;
  /** 아래 가운데 키캡 조작 안내(첫 레이스·H). */
  private readonly hint: ControlsHint;
  /** 출발 게이트의 3D 신호등(도시형 배경 트랙만). */
  private gantryLights?: GantryLights;
  private startLine!: StartLine;
  private readonly camPose: CamPose = newPose();
  private readonly chasePose: CamPose = newPose();
  private readonly showCar: CarPose = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly ndc = new Vector3();
  /** 시네마틱을 시작한 시각(그보다 먼저 눌린 키 = 출발 버튼은 건너뛰기로 치지 않는다). */
  private introStamp = 0;
  /** 첫 프레임을 그리기 시작했다: 그 전(로딩 화면 아래)에 누른 키는 영상을 건너뛰지 않는다. */
  private drawing = false;
  /** H로 직접 켜고 끈 조작 안내(없으면 null = 매 레이스 출발 무렵에만). 이번 게임(페이지) 동안 다음 레이스에도 이어진다. */
  private hintManual: boolean | null = null;
  /** 결승 뒤: 플레이어 대신 차를 천천히 세운다. */
  private cooldown = false;
  private finishFlash = 0;
  private shownPhase = '';
  private readonly seeds: RaceSeeds;
  private laps: number;
  private rivalCount: number;
  /** menu: 메뉴 뒤 배경(화면별로 연출된 구도의 카메라, 레이스 정지), race: 주행. */
  private mode: 'menu' | 'race' = 'race';
  private paused = false;
  /** 메뉴가 지금 보여 주는 화면(배경 카메라 구도를 고르는 데 쓴다). */
  private menuStage: MenuScreen = 'title';
  /** 메뉴 배경에 상대 차(출발 그리드)를 세우는가: 구도가 있는 화면으로 옮길 때만 바뀐다(stageRivalsAfter). */
  private stageRivals = true;
  /** 메뉴 배경 카메라: 화면별 구도·전환·숨쉬기(menuStage.ts). */
  private readonly stage = new MenuStage('title');
  /** 그리드에서 카메라가 설 수 있는 쪽(벽까지 더 먼 쪽)과 거리. */
  private stageRoom: StageRoom = { side: 1, reach: STAGE.maxRadius };
  /** 메뉴 배경 초점(매 프레임 같은 객체를 고쳐 쓴다). */
  private readonly stageFocus: StageFocus = { start: 10, range: STAGE.focus.range, strength: 0 };
  /** 메뉴 배경을 아직 한 프레임도 그리지 않았다: 이때 정해진 화면은 전환 없이 그 구도에서 시작한다. */
  private stageFresh = true;
  /** 메뉴 배경에서 반사에 비칠 AI 차(카메라 자리에 서 있어 숨긴 차는 뺀다). */
  private readonly stageProbeCars: ProbeCar[] = [];
  /** 레이스 설정의 시간대·날씨 미리보기: 쓸 것을 받아 둔 뒤 한 프레임에 바꾸고, 빠르게 넘기면 마지막 값만 적용한다(readyPreview.ts). */
  private readonly preview = new ReadyPreview<{ time: TimeOfDay; weather: Weather }>({ delay: STAGE.previewDelay, maxWait: LOOK_WAIT_S }, (v) => this.prepareLook(v.time, v.weather));
  /** 레이스 설정의 트랙 미리보기: 빠르게 넘기면 마지막 것만, 가림막을 덮고 그 아래서 바꾼다(trackPreview.ts). */
  private readonly trackPreview = new TrackPreview(STAGE.previewDelay);
  /** 메뉴 배경 가림막(트랙을 바꾸는 동안 장면만 덮는다. 메뉴·HUD보다 먼저 붙어 그 아래에 깔린다). */
  private readonly curtain: Curtain;
  /** 덮은 채로 미뤄 둔 출발: 트랙을 짓고, 장면과 출발할 차가 다 온 뒤에 이 설정으로 출발한다. 그 전에 메뉴로 돌아가거나 다른 판이 시작되면 버린다. */
  private pendingRace?: RaceSetup;
  /** 시간대·날씨나 배경이 바뀐 뒤 아직 그리지 않았다(drawScene). */
  private relit = false;
  /** 장면을 한 번이라도 그렸다. */
  private drawn = false;
  /** 장면을 짓기 전에 받기 시작한 서킷의 자료(headStart). */
  private ahead?: { readonly def: TrackDef; readonly files?: SceneFiles };
  /** 장면 위 가림막(curtain)의 세기. */
  private covered = 0;
  /** 덮인 채로 바꾼 서킷의 셰이더를 만드는 중이다(compileHidden). 그동안은 그리지도 걷지도 않는다. */
  private compiling?: Promise<void>;
  /** 미뤄 둔 출발에 설 차들(내 차·상대)의 실사 모델이 다 왔다(못 받기로 정해졌거나 너무 오래 걸려도). */
  private castUp = true;
  private castWait?: Promise<void>;
  /** 차고에서 고른 차에 맞춰 배경의 상대 그리드를 바꾸기: 차를 죽 넘기면 멈춘 뒤 한 번만 한다. */
  private readonly gridRefresh = new Settled<number>(STAGE.gridDelay);
  /** 첫 화면 열기(메뉴로 시작할 때만): 플레이어 차의 실사 모델·하늘 사진이 자리 잡을 때까지 장면을 가렸다가 밝힌다. */
  private reveal?: FirstReveal;
  private veil?: SceneVeil;
  /** 그 가림막의 세기(1 = 다 가림). 열고 나면 0. */
  private veiled = 0;
  /** 첫 화면이 밝아지기 시작할 때 한 번(App: 품질을 낮추고 다시 열었을 때 바로 출발). */
  onRevealBegin?: () => void;
  /** 출발 전 품질 안내용 메뉴 성능 재기(화면 주기를 잰 뒤 samplePeriod가 만든다). */
  private perf?: { probe: PerfProbe };
  /** 화면 주기 재기(measurePerformance가 켠다). 다 재면 성능 표본을 만들고 비운다. */
  private period?: PeriodSampler;
  /** 잰 화면 주기(ms, 아직이거나 모르면 Infinity). */
  private periodMs = Infinity;
  /** awaitGpu가 읽는 한 점(값은 쓰지 않는다). */
  private readonly onePixel = new Uint8Array(4);
  /** 마지막으로 요청한 플레이어 차 실사 모델 받기(끝나면 끼웠는지). */
  private carLoad: Promise<boolean> = Promise.resolve(false);
  /** 그 차를 받은 퍼센트(모르면 없음). */
  private carPct: number | undefined;
  private paint?: number;
  /** 플레이어가 완주했을 때(결과표가 뜬 뒤) 한 번 부른다. */
  onRaceFinished?: (r: RaceSummary) => void;
  /**
   * 레이스 결과표 아래 한 줄(결과표를 띄울 때 · refreshResultNote 때 묻는다 — App: 로그인 전이면 GUEST_RACE_NOTE). 없거나 undefined면 줄도 없다.
   */
  resultNote?: () => string | undefined;
  private readonly timeScale: number;
  private readonly autopilot: boolean;
  /** 기록 도전 판이 조작 기록을 남기는가(자동 주행 판은 아니다 — 시험 스위치 keepinputs는 개발·시험 빌드에서만, keepsChallengeInputs). */
  private readonly keepInputs: boolean;
  private readonly devModel: boolean;
  private autoDriver?: AiDriver;
  private readonly hudState: HudState = {
    speedKmh: 0, gear: 1, rpm: 0, idleRpm: 800, redlineRpm: 7000, electric: false, limiter: false, nitro: 1, nitroActive: false,
    gLong: 0, gLat: 0, drifting: false, driftAngleDeg: 0, lap: 1, totalLaps: 3, lapTimeMs: 0,
  };
  private readonly markers: MinimapMarker[] = [];
  private readonly debug: DebugOverlay;
  private readonly timer = new Timer();
  /** 해상도 자동 조절: rAF 간격으로 렌더 단계(픽셀 비율·MSAA)를 고른다. ?drs=0이면 맨 위 단계 고정. */
  private readonly drs = new DynamicResolution(1);
  private readonly autoResolution: boolean;
  /** 직전 프레임부터의 간격(ms, 첫 프레임은 0). */
  private readonly pace = framePace(navigator.userAgent);
  /** 사파리만: 버린 장면이 치워지는지 보고, 청소가 끊겼으면 다시 돌린다. */
  private readonly sweeps = isSafari(navigator.userAgent) ? new SweepWatch() : undefined;
  /** F3·측정 스크립트(window.__apex.drs)에 보이는 지금 해상도(매 프레임 같은 객체를 고쳐 쓴다). */
  private readonly resolution: ResolutionInfo = { pixelRatio: 1, msaa: 0, width: 0, height: 0, level: 0, levels: 1, auto: true, testing: false };
  private readonly headRig = new Group();
  private readonly headLights: SpotLight[] = [];
  private readonly focus = new Vector3();
  private readonly shadeFocus = new Vector3();
  private time: TimeOfDay;
  private weather: Weather;
  private conditions!: Conditions;
  private audio?: AudioEngine;
  /** 엔진 루프(차마다 수십 ms 걸리는 합성)를 조각내어 미리 만들어 두는 곳. */
  private readonly engineLoops = new EngineLoopBank();
  private engineVoice?: EngineVoice;
  private roadVoice?: RoadVoice;
  /** 출발 신호등 소리와, 등이 막 켜진 프레임을 찾는 것. */
  private startVoice?: StartVoice;
  private readonly lampWatch = new LampWatch();
  /** 주행 보조 단계: 설정에서 고른 값(개발 키 T로 넘긴 단계는 그 레이스 동안만). */
  private readonly assist = new DriveAssist();
  /** 설정의 소리 크기(0~1). 소리는 첫 입력 뒤에 켜지므로 그때까지 들고 있는다. */
  private volume = REFERENCE_VOLUME;
  private cameraMode: CameraMode = 'chase';
  private shake = 0;
  /** 속도감 세기(표는 speedFeel.ts, ?comfort=0~1로 번짐·흔들림만 줄일 수 있음). */
  private readonly feel = new SpeedFeel(SPEED_FEEL);
  /** 모션 블러가 따로 계산할 차들(0번 = 플레이어). */
  private readonly blurBodies: Object3D[] = [];
  /** 가로등·벽 이음매·상대 차를 스칠 때 휙 소리(듣는 위치 = 카메라). */
  private passBy!: PassBySounds;
  private readonly listener: PassByListener = { x: 0, z: 0, fx: 0, fz: 1 };
  private readonly rivalXs: number[] = [];
  private readonly rivalZs: number[] = [];
  private readonly playWhoosh = (s: WhooshShape): void => this.audio?.whoosh(s);
  // ── 손맛 보상: 니어미스·추월·슬립스트림·스킬 체인 ──
  private readonly overtakes = new OvertakeTracker();
  private readonly overtakeEvents: OvertakeEvent[] = [];
  private readonly chain = new SkillChain();
  private readonly draft = new SlipstreamScore();
  private readonly rivalDist: number[] = [];
  /** 이번 프레임 가장 센 충돌(속도 변화 m/s). 체인 끊김 판정용. */
  private crash = 0;
  // ── 배기·충돌 손맛 ──
  private readonly exhaust = new ExhaustEvents(7);
  private exhaustVoice?: ExhaustVoice;
  private scrapeVoice?: ScrapeVoice;
  private rewardVoice?: RewardVoice;
  private readonly shiftKick = new ShiftKick();
  private readonly frameHit = new FrameHit();
  /** 이번 프레임 가장 센 충돌음 세기(0~1)와, 충돌음을 너무 잦게 겹치지 않게 하는 쉬는 시간. */
  private impact = 0;
  private impactRest = 0;
  private lastImpact = 0;
  /** 레이스 연출 옵션(주소의 cine·자동 주행·배속으로 정한 것). 기록 도전은 CHALLENGE_SHOW, 레이스로 돌아가면 이것. */
  private readonly raceShow: ShowOptions;
  private readonly uiRoot: HTMLElement;
  /** HUD 크기(CSS px): 반투명한 차 이름표 자리. 창 크기가 바뀔 때만 잰다(캔버스 버퍼 크기는 해상도 자동 조절·DPR로 다르다). */
  private readonly viewport = { w: 1, h: 1 };
  // ── 기록 도전: 혼자 정지 출발 한 바퀴를 내 최고 기록의 반투명한 차와 겨룬다(설계 docs/plans/2026-12-05-time-trial-design.md) ──
  /** 달리는 종류. 메뉴 배경은 늘 레이스 그리드라 showMenu가 race로 되돌린다. */
  private kind: RaceKind | 'room' = 'race';
  /** 친구 방의 판(종류가 room일 때만 있다). 내 차 · AI · 순위 · 방에 알리기는 이것이 하고, 여기서는 그리고 소리 낸다. */
  private roomRun?: RoomSession;
  /** 그 판의 결승 · 결과에서 지금 띄울 것. 방이 그 판을 떠난 뒤로는 마지막 것을 둔다(화면이 어두워지는 동안 결과표가 남는다). */
  private roomEnd: RoomFinish | undefined;
  /** 달리던 판을 떠나느라 어두워지는 중이다: 보던 화면 그대로 어두워진다. 여기서 결승 장면(회전 카메라 · TIME UP)을 시작하면 번쩍이고 만다. */
  private quitting = false;
  /** 그 판의 순위표 · 이름표 · 미니맵 값(roomRun과 함께 생기고 사라진다). */
  private roomHud?: RoomHud;
  /** 방 친구들의 반투명한 차. 대기실에서 방이 바뀔 때마다 prepare로 받아 두면 판이 시작될 때 그대로 달린다(못 받은 차는 직접 만든 차체로). */
  readonly roomRivals: RoomRivals;
  /** 친구 방의 메뉴 배경(출발 자리에 선 모두의 차 — setLobby). 처음 방에 들어갈 때 만든다: 혼자 하는 사람의 메뉴에는 아무것도 더하지 않는다. */
  private lobby?: RoomScene;
  private readonly roomTune = new RoomTune();
  private readonly firstUse = new FirstUse();
  /** 달리며 처음 그릴 것(반투명한 차 · 신호등 …)의 셰이더를 대기실에서 짓는 일. 트랙을 새로 지으면 비운다(다시 짓는다). */
  private raceShaders: 'none' | 'building' | 'built' = 'none';
  private friendShaders?: Object3D;
  private lobbyVeil?: SceneVeil;
  /** 움직임 줄이기 설정. */
  private readonly still = window.matchMedia('(prefers-reduced-motion: reduce)');
  /** 친구 차를 받는 줄. 판이 도는 동안 붙잡아 둔다. 차례가 온 것은 AI 차와 같은 문(Rivals.loads)을 지난다 — AI 차는 달리는 중에도 받아야 하므로 그 문이 아니라 여기서 붙잡는다. */
  private readonly roomLoads = new LoadLine(PLAYER_CAR_FIRST_MS);
  /** 친구 방의 판을 그만둔다(Esc 두 번 · 30초 넘게 밀림). App이 방에 알리고 대기실로 옮긴다. */
  onRoomQuit?: () => void;
  /** 레이스 포기를 되묻는 중. */
  readonly quitAsk = new AskTwice();
  /**
   * 대기실의 카메라가 내 차 뒤로 돌아 들어가는 중이다(방의 판은 이미 섰다). t = 돈 시간(초), light = 떠날 때 내 전조등(대기실은 준비했는지를 말한다).
   * leadMs = 신호까지 남은 시간(방 시계), from = 돌기 시작할 때의 그 값. 다 돌고 친구들의 차까지 바뀌면 사라진다.
   */
  private turn?: { readonly path: StartTurn; readonly light: number; readonly standing: ReadonlySet<number>; readonly leadMs: () => number; from?: number; t: number };
  private readonly turnPose: CamPose = newPose();
  /** 카메라가 돌 수 없을 때(움직임 줄이기 · 늦게 들어왔다 …)와 대기실로 돌아올 때: 장면을 짧게 어둡게 하고 그사이에 바꾼다. */
  private readonly dip = new Cut();
  private presence: Presence = 'here';
  /** 그래픽 장치가 멈춰 더 그리지 않는다(halt가 켠다). 새로 열기 전에는 풀리지 않는다. */
  halted = false;
  private readonly hiddenBeat = new HiddenBeat(() => this.beatRoom());
  /** 창을 가린 동안 이어 온 틱. 돌아온 첫 화면이 읽고 지운다. */
  private unseen = 0;
  /** 이번 판 묶음(SoloRun·기록기·목표·저장). 같은 조건·같은 차 객체·같은 트랙·같은 사본이면 다시 시작마다 다시 쓴다(challengeKey). */
  private challenge?: ChallengeSession;
  private challengeKey?: { setup: ChallengeSetup; vehicle: Vehicle; track: Track; store: GhostStore };
  /** 반투명한 차(처음 목표가 생긴 판에 만든다). 반사 프로브(probeCars)에는 넣지 않는다. */
  private ghost?: GhostCar;
  /** 반투명한 차 모델의 셰이더까지 준비됐는지: 그 전에는 보이지 않는다(처음 보일 때 멈칫하지 않게). */
  private ghostReady = false;
  /** 지금 반투명한 차로 보이려는 차 id와, 늦게 끝난 준비를 버리는 번호. */
  private ghostCarId?: string;
  private ghostToken = 0;
  /** 반투명한 차와 내 차가 앞뒤·옆으로 맞닿는 중심 거리(m, 두 차 길이·너비의 평균): 겹침 흐림(overlapFade) 기준. */
  private ghostReachAlong = 4.5;
  private ghostReachLat = 1.9;
  private readonly ghostPose = createGhostPose();
  private readonly ghostMarker: MinimapMarker = { x: 0, z: 0, yaw: 0, kind: 'ghost' };
  private readonly tagPoint = new Vector3();
  /** 미니맵 표식 중 플레이어·상대 몫(그 뒤에 반투명한 차 고리를 붙였다 뗀다). */
  private markerBase = 0;
  /** 처음 안내 카드가 신호등을 붙잡고 있다(그동안 세션 시계를 돌리지 않는다). */
  private introHold = false;
  /**
   * 반투명한 차 되살리기: 메뉴가 쉬는 프레임마다 지금 트랙의 움직임 없는 칸 최고를 조금씩(조작 기록이 없으면 그 코스 최고부터 받는다 — courseBest).
   */
  private readonly rebuilds = new RebuildQueue((store, course) => this.courseBest?.(store, course));
  /**
   * 랭킹에서 고른 상대(남의 기록 — AI 차 rivals와 다르다, 설계 docs/plans/2026-12-21-rival-ghost-design.md 4-3): 고르면 받기 시작하고(fetchRival),
   * 메뉴가 쉬는 프레임 · 출발 붙잡기에서 되살려 준비되면 그 코스 기록 도전 판의 상대(ChallengeSession.setRival). 메뉴가 고르고 지운다(App이
   * MenuOnline.rival로 그대로 넘긴다 — 계정이 바뀌면 App이 지운다). 기록은 페이지 메모리에만 둔다(사본에 쓰지 않는다).
   */
  readonly rival = new RivalGhost((q) => this.fetchRival?.(q));
  /**
   * 이번 판 목표를 기다리느라 신호등을 붙잡고 있다(holdStart — 끝나면 고른 상대, 없으면 칸 최고가 목표): 「내 기록」을 받는 중이거나(recordsWait)
   * 고른 상대를 받거나 되살리는 중이거나(rival) 상대 없이 겨룰 칸 최고가 아직 움직임 없는 기록이라 조작 기록을 받거나 되살리는 중(rebuilds).
   */
  private targetHold = false;
  /** 기록 도전 출발 전 「내 기록」 받기 기다리기(판마다 한 번 — 이 판 사본을 받는 중이면, 길어야 RECORDS_WAIT_MS). 시계는 프레임 시각. */
  private readonly recordsWait = new RecordsWait(
    () => this.recordsLoadOf(this.challenge) === 'loading',
    () => this.frameAt,
  );
  /** 목표를 기다리는 붙잡기(targetHold)가 시작된 프레임 시각 — 1초 넘게 붙잡으면 신호등 자리에 한 줄(Hud.setHoldNote). 붙잡지 않으면 undefined. */
  private holdSince: number | undefined;
  /** 신호등 자리에 띄운 붙잡기 안내(없으면 undefined) — 뜬 글자는 풀릴 때까지 바꾸지 않는다(holdNoteFor). */
  private holdNote: HoldNoteKind | undefined;
  /**
   * 고른 상대를 기다리는 붙잡기로 판을 세웠다(meetOpponent가 정한다 — 풀 때 다시): 판 묶음은 그사이 내 최고 기록과 겨루는 상태지만, 받기가 끝나면
   * 상대로 바뀔 목표라 화면에는 세우지 않는다 — 반투명한 차(모델도 받지 않는다) · 타워 아래 줄 · 일시정지 줄 목표가 비어 있다(shownOpponent).
   */
  private rivalPending = false;
  /** 이번 프레임 시각(ms — frame의 time): 출발 전 붙잡기의 시계(내 기록 받기 기다림 · 붙잡기 안내 한 줄). */
  private frameAt = 0;
  /** 기록 도전 처음 안내 카드를 봤는지(App이 저장 값 seen.challengeIntro로 정하고, 카드를 닫으면 참). */
  introSeen = false;
  /** 그 페이지의 첫 기록 도전 판에 큰 조작 안내를 띄웠다(트랙·차를 바꿔 묶음을 새로 만들어도 다시 띄우지 않는다). */
  private challengeHintShown = false;
  /** 이번 판은 큰 조작 안내 없이(그 페이지 첫 판 뒤). */
  private challengeQuiet = false;
  /**
   * 기록 도전 사본(App이 넣는다): 지금 계정 사본, 로그인 전이면 이 페이지의 메모리 사본(AccountRecords.memory — 저장·올리기 없음).
   * 판 묶음을 준비할 때 묻는다 — 묶음은 그때의 사본을 쥔다(달리는 사이 로그아웃해도 그 판은 그 계정 사본에). 메뉴의 되살리기도 이 사본에서.
   * 넣지 않으면(Game만 짓는 시험) 되살리기는 쉬고, 기록 도전은 시작하지 못한다.
   */
  ghosts?: () => GhostStore;
  /**
   * 기록 도전 판 사본(store)의 「내 기록」 받기 상태(App: recordsLoadFor — 그 사본이 지금 계정 사본이고 아직 서버 답을 받지 못했을 때만 받는 중 · 못 받음,
   * 아니면 undefined — 손님 메모리 · 자동 주행 사본도). 받는 중이면 출발 전에 답을 기다리고(recordsWait), 답 없이 출발한 판은 목표를 모르는 판이다
   * (ChallengeSession.targetUnknown). 넣지 않으면 기다리지 않는다.
   */
  recordsLoad?: (store: GhostStore) => 'loading' | 'failed' | undefined;
  /**
   * 코스 최고 받기(App: 그 사본이 지금 계정 사본이면 그 계정으로 Api.courseBest, 아니면 undefined) — 다른 PC에서 받은 칸 최고(조작 기록 없음)를
   * 되살리기 전에 그 코스의 조작 기록을 받는다(RebuildQueue). 넣지 않으면 받지 않는다(그 칸은 그 페이지 동안 반투명한 차 없이).
   */
  courseBest?: FetchCourseBest;
  /**
   * 상대 기록 받기(App: 로그인했으면 지금 계정으로 Api.rival, 아니면 undefined) — 랭킹에서 고른 남의 기록의 조작 기록(rival).
   * 넣지 않으면 받지 않는다(고른 상대는 못 받음 — 내 최고 기록과 겨룬다).
   */
  fetchRival?: FetchRival;
  /** 기록 도전 결과 판의 온라인 순위 상태: 결승한 판을 올리기 시작하고, 늦게 온 순위를 결과 판에 잇는다(connectUploader). */
  private readonly onlineRank: ChallengeRank;
  /** 기록 도전 한 판이 끝나 결과 판을 띄운 뒤 한 번(App: 메뉴 결과 화면). */
  onChallengeFinished?: (view: OutcomeView) => void;
  /** 처음 안내 카드를 닫았을 때 한 번(App: seen.challengeIntro 저장). */
  onIntroSeen?: () => void;
  /**
   * 화면에 세울 차나 트랙을 받는 중인지(App: 친구 방에 「불러오는 중」). 프레임마다, 그리고 탭이 가려져 프레임이 멈춰도 알 수 있게 차를 받을 때마다 부른다.
   * pct는 차를 받은 퍼센트(모르면 없음).
   */
  onLoading?: (on: boolean, pct?: number) => void;
  /** 첫 프레임을 그린 뒤 풀린다(start가 장면을 미리 컴파일한 다음 그리기 고리를 돌린다 — 바로 달리면 App이 이 뒤에 로딩 화면을 걷는다). */
  readonly firstFrame: Promise<void>;
  private firstFrameDone!: () => void;

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement, params: LaunchParams) {
    this.firstFrame = new Promise<void>((done) => (this.firstFrameDone = done));
    this.quality = qualitySettings(params.quality);
    this.autoResolution = params.autoResolution;
    this.uiRoot = uiRoot;
    this.raceShow = showOptionsFor(params);
    this.pipeline = new RenderPipeline(canvas, this.scene, this.camera, this.quality);
    this.stage.setSoft(this.pipeline.focus !== undefined);
    this.renderer = this.pipeline.renderer;
    const def = (params.track && trackById(params.track)) || TRACKS[0]!;
    this.headStart(def);
    this.env = new Environment(this.scene, this.renderer, this.quality);

    this.seeds = raceSeeds(params.seed);
    this.laps = params.laps ?? def.laps;
    // 주소로 바로 기록 도전(mode=challenge — 바로 달릴 때만, 메뉴로 시작하면 launchFor가 race로 넘긴다): App이 곧바로 기록 도전으로
    // 바꾸므로 상대 차를 세우지 않는다(원본을 받기 시작하지 않게).
    this.rivalCount = params.mode === 'challenge' ? 0 : (params.opponents ?? RIVAL_COUNT);
    this.timeScale = params.timeScale;
    // 배속이면 한 프레임에 더 많은 물리 스텝을 허용한다.
    this.stepper = new FixedStepper(STEP, 8 * this.timeScale);
    this.autopilot = params.autopilot;
    this.keepInputs = keepsChallengeInputs(params, import.meta.env.DEV);
    this.devModel = params.devModel;
    this.roomRivals = new RoomRivals(this.scene, {
      load: (spec, dev, wanted) => this.roomLoads.run(() => this.rivals.loads.run(() => fetchGhostModel(spec, dev)), wanted),
      compile: (root) => this.precompile(root),
      solid: (spec, paint, dev) => {
        const model = solidNow(spec, paint, dev);
        model.setNear?.(this.quality.level !== 'low'); // 대기실에 서 있던 모습 그대로
        return model;
      },
      warm: (model) => this.warm(model),
      devModel: this.devModel,
    });
    this.precipitation = new Precipitation(this.scene, this.quality.maxParticles * 3);
    this.fx = new CarFx(this.scene, this.quality.maxParticles);
    this.air = new AirStreaks(this.scene, Math.round(this.quality.maxParticles / 6));
    this.slipFx = new SlipstreamFx(this.scene, 160);
    const found = CARS.findIndex((c) => c.id === params.car);
    this.carIndex = found >= 0 ? found : CARS.findIndex((c) => c.id === 'porsche-911-gt3-rs');
    this.paint = params.paint;
    this.time = params.timeOfDay ?? 'sunset';
    this.weather = params.weather ?? 'clear';

    // 헤드라이트 두 개(광원 수 고정: 낮에는 세기 0). 자리나 감쇠를 바꾸면 nearLight.ts의 값도 같이 바꾼다.
    this.scene.add(this.headRig);
    for (const side of [0.62, -0.62]) {
      const l = new SpotLight(0xf2f6ff, 0, 140, 0.42, 0.5, 1.6);
      l.position.set(side, 0.72, 2.0);
      const target = new Object3D();
      target.position.set(side * 1.6, 0, 30);
      this.headRig.add(l, target);
      l.target = target;
      this.headLights.push(l);
    }

    this.curtain = new Curtain(uiRoot);
    this.hud = new Hud(uiRoot);
    this.onlineRank = new ChallengeRank(this.hud);
    this.loadTrack(def);
    this.hudState.totalLaps = this.laps;
    this.debug = new DebugOverlay(uiRoot, params.debug);
    this.hint = new ControlsHint(uiRoot, { fullscreen: document.fullscreenEnabled === true });
    this.cinema = new CinemaOverlay(uiRoot);
    this.show = new Showtime(this.raceShow);
    this.listenShowKeys();

    this.applyConditions(false);
    this.spawnCar(CARS[this.carIndex]!);
    // 플레이어 차를 먼저 받는다: 상대 차 원본(차종마다 수 MB)은 그 뒤에 받기 시작한다(느린 망에서 첫 화면이 빨리 열리게).
    this.rivals.loads.hold(this.carLoad, PLAYER_CAR_FIRST_MS);
    this.startRace();
    this.beginShow(true);

    // 움직임 줄이기 설정: 메뉴 카메라가 화면 전환 때 미끄러지지 않고, 머무는 동안에도 멈춰 있는다. 달리는 화면은 흔들림 · 번짐 · 번쩍임이 약하다.
    const calmDown = (still: boolean): void => {
      this.stage.setReducedMotion(still);
      this.feel.comfort = this.shiftKick.comfort = this.env.lightning = comfortFromQuery(location.search, still);
    };
    calmDown(this.still.matches);
    this.still.addEventListener('change', (e) => {
      calmDown(e.matches);
      this.lobby?.cars.setReducedMotion(e.matches);
    });

    this.timer.connect(document);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  /** 그 서킷의 큰 자료를 지금 받기 시작한다: 장면을 짓느라 이 스레드가 막힌 동안 워커가 먼저 푼다. loadTrack이 넘겨받는다. */
  private headStart(def: TrackDef): void {
    if (this.ahead?.def === def) return;
    this.ahead?.files?.stop();
    this.ahead = { def, files: startFiles(def, this.renderer, this.quality) };
  }

  /**
   * 트랙에 묶인 것을 (다시) 짓는다: 트랙·레이싱 라인·장면·스치는 소리 위치·가로등 불빛·반사 프로브·HUD 지도·AI 차의 트랙·출발 게이트.
   * 앞서 지은 트랙이 있으면 그 장면·자원을 버린다. 조건 적용(반사맵 굽기)과 그리드 세우기는 부르는 쪽이 한다.
   */
  private loadTrack(def: TrackDef): void {
    this.headStart(def);
    const files = this.ahead?.files;
    this.ahead = undefined;
    if (this.trackScene) {
      this.scene.remove(this.trackScene.group);
      this.trackScene.dispose();
      this.sweeps?.drop(this.trackScene, performance.now() / 1000);
      this.lampLights.dispose();
      this.probe.dispose();
      if (this.gantryLights) {
        this.scene.remove(this.gantryLights.group);
        this.gantryLights.dispose();
        this.gantryLights = undefined;
      }
    }
    this.def = def;
    this.track = buildTrack(def.layout);
    this.rebuilds.setTrack(def.id, this.track);
    this.rival.setTrack(def.id, this.track);
    this.line = rivalLine(this.track, def);
    this.trackScene = buildTrackScene(this.track, def, this.quality, this.seeds.scene, this.line, this.renderer, files);
    this.fx.setDust(def.dust, this.trackScene);
    const built = this.trackScene;
    // 늦게 온 땅·산·절벽: 아직 이 장면이면 반사맵과 프로브를 새 풍경으로 다시 굽는다.
    built.onChange = () => {
      if (this.trackScene !== built) return;
      this.env.rebake();
      this.probe.invalidate();
      this.relit = true;
      this.drs.reset();
    };
    built.warm = (root) => this.precompile(root);
    this.scene.add(this.trackScene.group);
    const lamps = this.trackScene.lamps;
    this.passBy = new PassBySounds({ xs: lamps.map((l) => l.x), zs: lamps.map((l) => l.z) }, wallJoints(this.track));
    this.lampLights = new LampLights(this.scene, this.trackScene.lampHeads, this.quality.level === 'high' ? 4 : this.quality.level === 'medium' ? 3 : 2);

    // 반사 프로브: 하늘 + 트랙 띠(차 앞뒤 구간만) + 크거나 빛나는 장식(건물·가로등·나무·구조물).
    this.probe = new ReflectionProbe(this.renderer, this.scene, probeSettings(this.quality.level), onRealLand(def) ? 12000 : undefined);
    this.probe.addStatic(this.env.sky.mesh);
    const trackKids = this.trackScene.group.children;
    this.probe.addStrips(trackKids.filter((c): c is Mesh => (c as Mesh).isMesh === true), this.track);
    for (const c of trackKids) if (!(c as Mesh).isMesh) this.probe.addScenery(c);

    this.hud.setTrack({ xs: this.track.px, zs: this.track.pz }, Math.round(def.startS / this.track.spacing) % this.track.count);
    if (this.rivals) this.rivals.setTrack(this.track, this.line);
    else this.rivals = new Rivals(this.scene, this.track, this.line, lodPolicy(this.quality.level), this.warm);
    this.startLine = startLineOf(this.track, def.startS);
    this.lobby?.setPlace({ track: this.track, startS: def.startS });
    this.stage.setTrack(def.id);
    this.stageRivals = stageRivalsAfter(this.menuStage, this.stageRivals, def.id);
    this.raceShaders = 'none';
    if (citySceneryOf(def)) {
      this.gantryLights = buildGantryLights(gantryFrame(this.track, def.startS));
      this.scene.add(this.gantryLights.group);
    }
    // 지금 트랙(시험·E2E가 읽는다, data-phase와 같은 방식).
    document.documentElement.dataset.track = def.id;
    // 개발용: 콘솔·시험 스크립트에서 반사 프로브·AI 차 거리 단계를 들여다본다.
    if (import.meta.env.DEV) Object.assign(window, { __apexProbe: this.probe, __apexRivals: this.rivals });
  }

  /** 출발 전 영상 맨 앞의 항공 컷. 영상이 도는 동안 날씨는 바뀌지 않는다. */
  private get introAerial(): IntroAerial | undefined {
    return aerialIn(this.def.introAerial, this.weather);
  }

  /** 장면이 다 서기를 기다리기 시작한다(이미 섰으면 기다리지 않는다). */
  private watchScene(): void {
    const built = this.trackScene;
    this.sceneUp = built.loaded && this.env.skySettled;
    this.sceneWait = Promise.resolve(); // 앞 트랙의 기다림이 뒤늦게 끼어들지 않게
    if (this.sceneUp) return;
    const whole = async (): Promise<void> => {
      while (!built.loaded) await built.ready;
      await this.env.skyReady;
    };
    const wait = (this.sceneWait = settleWithin(whole, SCENE_WAIT_MS));
    void wait.then(() => {
      if (this.sceneWait !== wait) return;
      this.sceneUp = true;
      // 뒤늦게 붙은 것의 셰이더도 달리기 전에 써 둔다.
      this.raceShaders = 'none';
      this.tellLoading();
    });
  }

  /** 지금 트랙 id. */
  get trackId(): string {
    return this.def.id;
  }

  /** 지금 차·색·트랙·조건·랩·상대 수(주소로 바로 달릴 때 기록 도전을 같은 설정으로 시작하는 데 쓴다). */
  get setup(): RaceSetup {
    return {
      carId: CARS[this.carIndex]!.id,
      paint: this.paint,
      trackId: this.def.id,
      timeOfDay: this.time,
      weather: this.weather,
      laps: this.laps,
      opponents: this.rivalCount,
    };
  }

  /**
   * 다른 트랙으로 바꾼다(레이스 설정의 트랙 미리보기 등). 같은 트랙이거나 없는 id면 아무것도 하지 않는다.
   * 메뉴 배경이면 새 트랙의 출발 그리드에 같은 상대들을 세우고, 달리는 중이면 새 트랙에서 시네마틱부터 다시 시작한다.
   */
  setTrack(id: string): void {
    const def = trackById(id);
    if (!def || def === this.def) return;
    this.switchTrack(def);
    if (this.mode === 'menu') {
      this.menuGrid(this.rivals.list.length === MENU_RIVALS ? this.rivals.lineup : undefined);
      this.setStage(true);
    } else {
      this.startRace();
      this.beginShow(true);
    }
  }

  /**
   * 레이스 설정에서 트랙을 골랐다: 메뉴 배경이면 고르기가 멈춘 뒤(STAGE.previewDelay) 마지막 것만,
   * 가림막을 짧게 덮고 그 아래서 바꾼 다음 걷는다(트랙 짓기가 300ms 안팎이라 멈칫하는 장면을 감춘다). 달리는 중이면 바로 바꾼다.
   */
  previewTrack(id: string): void {
    if (!trackById(id)) return;
    if (this.mode !== 'menu') this.setTrack(id);
    else this.trackPreview.push(id, this.def.id);
  }

  /** 트랙을 갈아 끼우고 지금 시간대·날씨를 다시 적용한다(반사맵을 새 장면으로 굽는다). 그리드는 부르는 쪽이 세운다. */
  private switchTrack(def: TrackDef): void {
    const t0 = performance.now();
    // 서킷과 함께 고른 시간대·날씨는 새 서킷에 처음부터 입힌다(열린 뒤에 한 번 더 바뀌지 않게).
    const look = this.preview.take();
    if (look) {
      this.time = look.time;
      this.weather = look.weather;
    }
    this.loadTrack(def);
    this.applyConditions(false);
    this.compiling = undefined;
    if (this.sceneHidden) this.compileHidden();
    // 카메라가 다른 트랙으로 순간 이동한다: 지난 프레임 기록으로 번지지 않게.
    this.pipeline.motionBlur?.resetHistory();
    if (import.meta.env.DEV) console.info(`[trackswap] ${def.id} ${Math.round(performance.now() - t0)}ms`);
  }

  /** 장면이 다 가려져 있다(가림막이 다 덮였거나 첫 화면이 열리기 전). */
  private get sceneHidden(): boolean {
    return this.covered >= 1 || this.reveal?.covered === true;
  }

  /**
   * 덮인 채로 새 장면의 셰이더를 먼저 다 만든다. 바로 그리면 three가 한 벌씩 만들며 기다려, 처음 여는 윈도우 PC에서는 주 스레드가 3초 넘게 굳는다 —
   * 뒤에서 한꺼번에 만들면 여러 갈래로 함께 만들어 가림막도 먼저 걷힌다. 그사이 판이 시작되면(applyRace) 기다리지 않는다.
   */
  private compileHidden(): void {
    this.applyCarEnvironment();
    const job = (this.compiling = this.precompile(this.scene, SCENE_WAIT_MS));
    void job.then(() => {
      if (this.compiling === job) this.compiling = undefined;
    });
  }

  /** 시간대·날씨 적용: 조명·하늘·안개·후처리·반사맵·장식 불빛·그립. */
  private applyConditions(announce: boolean): void {
    this.conditions = resolveConditions(this.time, this.weather, this.def.look);
    this.trackScene.applyConditions(this.conditions);
    this.env.apply(this.conditions, this.pipeline, { bakeProps: this.trackScene.bakeProps });
    this.reflectCars();
    this.watchScene();
    this.precipitation.apply(this.conditions);
    this.fx.apply(this.conditions);
    this.air.apply(this.conditions);
    this.probe.invalidate();
    this.relit = true;
    // 반사맵 굽기·하늘 사진 받기로 몇 프레임 튄다: 해상도 자동 조절이 이것을 느린 것으로 보지 않게. 그릴 일도 달라졌으니 못 버틴 단계는 잊는다.
    this.drs.forget();
    this.slipFx.apply(this.conditions);
    this.ghost?.apply(this.conditions);
    this.roomRivals.apply(this.conditions);
    this.lobby?.apply(this.conditions);
    if (announce) this.flash(`${TIME_LABEL[this.time]} · ${WEATHER_LABEL[this.weather]}`);
  }

  /**
   * 플레이어 차를 바꾼다(물리는 바로, 화면 모델은 준비되는 대로).
   * hold = 메뉴 미리보기: 지금 보이는 차를 그대로 두었다가 새 차의 실사 모델이 그릴 준비까지 끝나면 바꾼다(직접 만든 차를 거치지 않는다).
   * 새 모델이 아직 안 끼워졌으면(지금 차가 계속 보이면) true.
   */
  private spawnCar(spec: CarSpec, hold = false): boolean {
    let s = this.def.startS;
    let lateral = 0;
    let speed = 0;
    let yawRate = 0;
    if (this.vehicle) {
      s = this.vehicle.q.s;
      lateral = this.vehicle.q.lateral;
      speed = this.vehicle.speed;
      yawRate = this.vehicle.yawRate;
    }
    this.vehicle = new Vehicle(calibrate(spec));
    this.vehicle.placeAt(this.track, s, lateral);
    if (speed > 1) {
      this.vehicle.setSpeed(speed);
      this.vehicle.yawRate = yawRate;
    }
    this.requestEngineVoice(spec);
    // 배기 소리는 차마다(실린더 수·터보) 다르고 새 엔진 소리 문에 붙어야 하므로 엔진 소리가 선 뒤에 다시 만든다.
    this.exhaustVoice?.dispose();
    this.exhaustVoice = undefined;
    // 새 차 셰이더 컴파일·모델 받기로 튀는 프레임은 해상도 자동 조절이 보지 않게.
    this.drs.reset();
    const held = this.showCarModel(spec, hold);
    this.savePrev();
    this.snapCameras();
    this.flash(`${spec.brand} ${spec.model}`);
    return held;
  }

  /**
   * 플레이어 차의 화면 모델을 spec·지금 색에 맞춘다.
   * - 방금 보던 차면 보관해 둔 실사 모델을 바로 끼운다(다시 받아 손보지 않는다).
   * - 아니면 직접 만든 차로 먼저 세우고(hold면 지금 차를 그대로 두고), 실사 모델을 받아 셰이더 컴파일까지 마친 뒤 바꿔 끼운다.
   */
  private showCarModel(spec: CarSpec, hold: boolean): boolean {
    const fit = modelFitFor(spec, this.devModel);
    const paint = this.paint;
    const key = this.carKey();
    const kept = key ? this.carModels.take(key) : undefined;
    if (kept) {
      this.carSwap.cancel();
      this.setCarModel(kept, key);
      return false;
    }
    const held = hold && fit !== undefined && this.carView !== undefined;
    if (!held) this.setCarModel(buildCar(spec, paint), undefined);
    if (!fit) {
      this.carSwap.cancel();
      return false;
    }
    // 못 받으면 직접 만든 차로 달린다(hold 중이었다면 그때 직접 만든 차로 바꾼다).
    let loaded = key;
    const request = this.carSwap.request(this.carView, this.scene, {
      load: () =>
        loadModelCar(spec, fit, paint, (done) => {
          if (this.carLoad !== request) return; // 그사이 다른 차를 골랐다
          this.carPct = done * 100;
          this.tellLoading();
        }).catch((e: unknown) => {
          console.warn(`실사 모델을 못 불러와 기본 차로 달립니다: ${spec.id}`, e);
          if (!held) throw e;
          loaded = undefined;
          return buildCar(spec, paint);
        }),
      warm: (m) => this.warm(m),
      retire: (old) => {
        this.retireCarModel(old, this.carModelKey);
        this.carModelKey = loaded;
      },
    });
    this.carLoad = request;
    this.carPct = undefined;
    void request.then((swapped) => {
      this.tellLoading();
      // 메뉴에서 기다렸다 바꾼 차: 구도를 새 차 치수에 맞춘다.
      if (swapped && held && this.mode === 'menu') this.setStage(false);
    });
    return held;
  }

  private tellLoading(): void {
    const car = this.carSwap.busy;
    this.onLoading?.(car || this.trackPreview.busy || this.preview.pending || !this.sceneUp, car ? this.carPct : undefined);
  }

  /** 플레이어 차의 화면 모델을 지금 바로 바꾼다(같은 자리·같은 방향). key = 실사 모델의 보관 열쇠(직접 만든 차면 없음). */
  private setCarModel(next: CarModel, key: string | undefined): void {
    if (this.carView) {
      const old = this.carView.model;
      next.root.position.copy(old.root.position);
      next.root.quaternion.copy(old.root.quaternion);
      this.scene.remove(old.root);
      this.retireCarModel(old, this.carModelKey);
      this.carView.model = next;
    } else this.carView = new CarView(next);
    this.scene.add(next.root);
    this.carModelKey = key;
    this.reflectCars();
  }

  /** 젖은 길의 반사가 차 밑을 어둡게 그리도록 차의 자리를 알린다(TrackLook.darkUnderside를 켠 서킷만). */
  private reflectCars(): void {
    const ssr = this.pipeline.reflections;
    if (ssr) ssr.cars = this.def.look?.darkUnderside ? [probeCar(() => this.carView, CARS[this.carIndex]!, 0), ...this.probeCars] : [];
  }

  /** 밀려난 플레이어 차 모델: 실사 모델은 잠깐 보관하고(되돌아올 때 바로 쓴다), 직접 만든 차는 버린다. */
  private retireCarModel(model: CarModel, key: string | undefined): void {
    if (key) this.carModels.put(key, model);
    else model.dispose();
  }

  /**
   * 엔진 소리를 그 차 것으로 (다시) 만든다. 루프 합성(수십 ms)은 조각내어 뒤에서 하고, 다 되면 소리를 붙인다.
   * 소리가 아직 안 켜졌어도(첫 입력 전) 루프는 미리 만들어 둔다.
   */
  private requestEngineVoice(spec: CarSpec): void {
    this.engineVoice?.dispose();
    this.engineVoice = undefined;
    void this.engineLoops.prepare(spec.engine).then((loops) => {
      const audio = this.audio;
      // 그 사이 차가 또 바뀌었으면 그 차의 요청이 따로 와 있다.
      if (!audio || this.engineVoice || CARS[this.carIndex] !== spec) return;
      this.engineVoice = new EngineVoice(audio, spec, loops);
    });
  }

  /**
   * 그리드에 줄 세우고 신호등부터 다시 시작한다. rivalCount = AI 상대 수(메뉴 배경은 늘 가득 찬 그리드).
   * lineup = 상대 그리드(기본: 지금 플레이어 차에 맞춘 것). 서 있던 차와 같은 차종·같은 색이면 화면 모델을 다시 쓴다.
   * 메뉴 배경에서는 그 차례 그대로 서고, 달릴 때는 판마다 섞는다(실력도 판마다 — 앞 칸일수록 빠르다).
   * 기록 도전이면(상대 0대 → 그리드 첫 칸) 판 묶음을 준비하고, 세션은 랩 Infinity로 둔다(SoloRun 랩 시각으로 끝낸다).
   * retry = 기록 도전 다시 시작(신호등이 짧다).
   */
  private startRace(rivalCount = this.rivalCount, lineup: readonly RivalEntry[] = rivalLineup(CARS[this.carIndex]!, rivalCount, this.seeds.lineup), retry = false): void {
    const total = 1 + rivalCount;
    const slots = gridSlots(total, this.def.startS, this.track.length);
    const mine = Math.min(PLAYER_GRID, total - 1);
    const skill = this.seeds.skill();
    const v = this.vehicle;
    v.placeAt(this.track, slots[mine]!.s, slots[mine]!.lateral);
    v.nitro = 1;
    // 주행 보조는 설정값으로(직전 레이스에서 개발 키로 넘긴 단계는 버린다).
    this.assist.begin();
    this.rivals.spawn(this.mode === 'race' ? shuffled(lineup, skill) : lineup, slots.filter((_, i) => i !== mine), skill, this.conditions.grip, this.devModel);
    this.racePack.reset(v, this.rivals.list.map((r) => r.vehicle));
    const challenge = this.kind === 'challenge' ? this.prepareChallenge() : undefined;
    this.session = new RaceSession(
      this.track.length,
      this.def.startS,
      challenge ? Infinity : this.laps,
      [{ id: 'player', isPlayer: true, s: () => this.vehicle.q.s }, ...this.rivals.list.map((r) => ({ id: r.id, isPlayer: false, s: () => r.vehicle.q.s }))],
      { countdownSeconds: challenge ? challengeCountdown(retry) : 4, holdSeconds: 0.3 + Math.random() * 0.7 },
    );
    this.gridReady();
  }

  /** 친구 방의 판을 세운다: 출발 자리 · 신호등 · 랩은 방이 정한 대로(RoomSession). */
  private startRoomRace({ race, client }: RoomStart): void {
    this.assist.begin();
    this.roomRun = new RoomSession(race, {
      client,
      track: this.track,
      startS: this.def.startS,
      gripScale: this.conditions.grip,
      assists: this.assist.level,
      car: this.vehicle,
      ai: this.rivals,
      devModel: this.devModel,
      drive: this.autopilot ? keyDrive(this.track, this.conditions.grip, {}, () => this.roomRun?.requestRecover()) : undefined,
    });
    this.session = this.roomRun.race;
    this.roomHud = new RoomHud(this.roomRun);
    this.roomLoads.hold();
    const { runners, me, bump, bots, botLooks } = this.roomRun;
    const ai = bots.map(({ spec, paint }, i) => ({ id: aiCarId(race.ai[i]!), carId: spec.id, paint, look: botLooks[i]!, view: this.rivals.list[i]!.view }));
    this.roomRivals.start(runners, me, { bump, ai, standing: this.turn?.standing });
    this.gridReady();
    this.followPresence();
  }

  /** 차들이 출발 자리에 섰다(레이스 · 기록 도전 · 친구 방 공통): 반사 · 미니맵 · 자동 주행 · 점수 · 카메라를 새 판에 맞춘다. */
  private gridReady(): void {
    const { list } = this.rivals;
    this.probeCars = [
      ...list.map(({ view, spec, paint }) => probeCar(() => view, spec, paint)),
      ...this.roomRivals.cars.map((c) => probeCar(() => c.solid, c.spec, this.roomRun!.runners[c.runner]!.paint ?? stockPaint(c.spec.id))),
    ];
    this.reflectCars();
    this.markers.length = 0;
    this.markers.push({ x: 0, z: 0, yaw: 0, kind: 'player' });
    if (this.autopilot) this.autoDriver = new AiDriver(this.track, this.line, this.vehicle, { pace: 0.97, seed: 99, gripScale: this.conditions.grip });
    for (let i = 0; i < list.length; i++) this.markers.push({ x: 0, z: 0, yaw: 0, kind: 'rival' });
    this.markerBase = this.markers.length;
    this.drift.total = 0;
    this.resetJuice();
    this.sectorColors.fill(null);
    this.lostWatch.reset();
    this.savePrev();
    this.rivals.savePrev();
    this.snapCameras();
  }

  /**
   * 기록 도전 판 준비(startRace 안): 차는 묶음이 기록 조건으로 낸 시작 자리(soloStart — 레이스 그리드 첫 칸과 같은 자리)에 다시 세운다.
   * 같은 조건·같은 차 객체(차를 바꾸면 새 Vehicle)·같은 트랙·같은 사본(계정이 바뀌면 새 사본)이면 묶음을 다시 써 reset(목표·바로 전 판 시각이 이어진다),
   * 아니면 새 묶음(사본에서 칸의 최고 기록을 목표로 푼다). 고른 상대가 그 코스에 준비돼 있으면 이번 판 상대로 둔다(아니면 지운다 — 앞 판 상대가 남지 않게).
   * 반투명한 차를 이번 판 상대 기록의 차로 준비하고(고른 상대를 기다리는 동안은 반투명한 차를 미룬다 — 풀 때 meetOpponent), 상대가 처음 생긴 판이면
   * (안내를 본 적 없을 때) 안내 카드로 신호등을 붙잡는다.
   */
  private prepareChallenge(): ChallengeSession {
    const setup = challengeSetupOf({
      carId: CARS[this.carIndex]!.id,
      paint: this.paint,
      trackId: this.def.id,
      timeOfDay: this.time,
      weather: this.weather,
      assists: this.assist.level,
    });
    if (!this.ghosts) throw new Error('기록 도전 사본이 없다(App이 넣는다)');
    const store = this.ghosts();
    const key = this.challengeKey;
    const old = this.challenge;
    let c: ChallengeSession | undefined;
    if (old && key && key.vehicle === this.vehicle && key.track === this.track && key.store === store && sameChallengeSetup(key.setup, setup)) {
      try {
        // reset은 아직 내지 않은 결승 판을 먼저 낸다: 그것이 실패하면 묶음을 버리고 새로 만든다(다시 시작이 막히지 않게).
        old.reset();
        c = old;
      } catch (e) {
        console.error('기록 도전 판을 다시 준비하지 못해 새로 만든다', e);
      }
    } else if (old?.run.lapMs !== undefined) {
      // 버리는 묶음에 결승선을 지나고 아직 내지 않은 판이 있으면 먼저 낸다(기록을 잃지 않게, 이미 냈으면 아무 일도 없다).
      safeFinishView(() => old.finish(), old.run.lapMs);
    }
    if (!c) {
      // 자동 주행 판은 매 틱 조작이 바뀌어 조작 기록이 너무 커진다 → 남기지 않는다(검증 불가 기록, 시험 스위치는 keepsChallengeInputs).
      c = new ChallengeSession(store, setup, this.track, this.vehicle, { keepInputs: this.keepInputs });
      this.challenge = c;
      this.challengeKey = { setup, vehicle: this.vehicle, track: this.track, store };
    }
    // 다시 쓴 묶음은 reset 직후 앞 판의 상대가 서 있다 — 반투명한 차를 세우기 전에 지금 고른 상대로 바꾼다.
    const course = c.course;
    const ready = this.rival.ready(course);
    c.setRival(ready);
    this.challengeQuiet = this.challengeHintShown;
    this.challengeHintShown = true;
    // 고른 상대를 받거나 되살리는 중이거나, 상대 없이 겨룰 칸 최고가 아직 움직임 없는 기록이면 신호등을 붙잡는다. 「내 기록」을 받는 중이면 첫 프레임부터
    // (holdStart — 끝나면 상대 또는 칸 최고를 목표로 삼는다). 붙잡기 시각도 이 판부터 잰다(받기 시간 상한 · 안내 한 줄).
    this.recordsWait.arm();
    this.holdSince = undefined;
    this.targetHold = this.rival.waiting(course) || (!ready && this.rebuilds.waiting(store, course.surface));
    this.meetOpponent(c);
    return c;
  }

  /**
   * 이번 판 상대를 세운다(판 준비 · 붙잡기를 마친 출발 전): 반투명한 차 · 이름표 · 타워 아래 줄 이름(상대 판이면 닉네임)을 준비하고, 내 최고 기록의
   * 반투명한 차가 처음 생긴 판이면(안내를 본 적 없을 때) 안내 카드로 신호등을 붙잡는다. 안내 카드는 「내 최고 기록」을 가르치므로 상대 판에는 띄우지 않고
   * 본 것으로 적지도 않는다. 고른 상대를 기다리는 붙잡기 동안에는 반투명한 차 · 카드 모두 미룬다(rivalPending — 풀 때 다시 부른다: 상대가 오면 내 최고 기록의
   * 차를 받았다 버리거나 카드가 떴다 사라지지 않게).
   */
  private meetOpponent(c: ChallengeSession): void {
    this.rivalPending = this.targetHold && this.rival.waiting(c.course);
    this.showGhost(this.rivalPending ? undefined : c.opponentEntry);
    const name = c.opponentName;
    this.hud.setOpponentName(name);
    this.hud.hideChallengeIntro();
    this.introHold = false;
    if (this.shownOpponent(c) && name === undefined && !this.introSeen) {
      this.introHold = true;
      this.hud.showChallengeIntro(retryKeyLabel(), this.closeIntro);
    }
  }

  /**
   * 출발 전 한 프레임 — 이번 판 목표를 기다리는 붙잡기(targetHold). 「내 기록」을 받는 중이면 답이 올 때까지(recordsWait — 판을 준비한 뒤 받기가
   * 늦게 시작된 판도 첫 틱 전 카운트다운이면 그때부터, 길어야 RECORDS_WAIT_MS).
   * 고른 상대를 받거나 되살리는 중이면(rival.waiting) 그동안 붙잡고 프레임마다 되살리기 한 걸음(예산 8ms — 「내 기록」을 기다리는 동안에도). 붙잡기를
   * 시작한 때부터 합쳐 RECORDS_WAIT_MS를 넘기면 이 판은 상대 없이(아래 내 칸 최고 규칙) — 받기 · 되살리기는 이어 가 다음 판부터 상대다.
   * 상대가 준비되면 내 칸 최고 되살리기는 기다리지 않는다(상대 판에는 내 최고 기록의 반투명한 차가 없어 결과 판정에 쓸 랩만 있으면 된다).
   * 상대가 없거나 못 받았거나 시간을 넘겼으면: 칸 최고가 움직임 없는 기록이면 조작 기록이 없을 때 그 코스 최고를 받고(망 — 붙잡기를 시작한 때부터
   * 합쳐 길어야 RECORDS_WAIT_MS) 마저 되살린다(예산 8ms — 장면을 막 바꿔 어차피 바쁜 때). 무거운 일은 한 프레임에 하나다(상대가 먼저 — 상대가 일한
   * 프레임엔 내 것을 쉰다, 상대를 받는 동안에는 내 것도 한 걸음씩).
   * 끝나면 풀고 상대(준비됐으면) 또는 칸 최고를 목표로(첫 틱 전 setRival · retarget). 못 받았거나 시간을 넘겼거나 되살리지 못했으면(mismatch) 반투명한 차
   * 없이 — 칸 최고 랩은 알므로 결과 판정(신기록 · 느림)은 그대로다(「내 기록」을 못 받은 targetUnknown과 다르다). 판 묶음의 사본에 채운다(달리는 사이
   * 계정이 바뀌어도 그 기록이 온 사본). 시간을 넘긴 받기는 그대로 이어져 답이 오면 사본에 남는다(다음 판부터 목표).
   * 첫 틱 전까지 프레임마다 이 판이 목표를 모르고 출발하는지(이 판 사본이 아직 답을 받지 못했다 — c.targetUnknown)도 정한다.
   * 돌려주는 것은 붙잡기가 이 프레임에 무엇을 기다리는지(신호등 자리 한 줄이 처음 뜰 때의 글자 — holdNoteFor): 고른 상대를 받는 중이면 'rival',
   * 그 밖(내 기록)은 'mine'.
   */
  private holdStart(c: ChallengeSession): HoldNoteKind {
    if (c.run.ticks === 0) c.targetUnknown = this.recordsLoadOf(c) !== undefined;
    if (!this.targetHold) {
      if (c.run.ticks !== 0 || this.session.phase !== 'countdown' || !this.recordsWait.holds()) return 'mine';
      this.targetHold = true;
    }
    const course = c.course;
    const waited = this.frameAt - (this.holdSince ?? this.frameAt);
    const records = this.recordsWait.holds();
    const rivalDue = this.rival.waiting(course) && waited < RECORDS_WAIT_MS;
    const holdFor: HoldNoteKind = rivalDue ? 'rival' : 'mine';
    const worked = rivalDue && this.rival.frame(START_BUDGET_MS);
    if (records) return holdFor;
    const ready = this.rival.ready(course);
    const mine = !worked && !ready && this.rebuilds.hold(c.store, course.surface);
    if (rivalDue) return holdFor;
    if (mine && (!this.rebuilds.awaitsInputs(c.store, course.surface) || waited < RECORDS_WAIT_MS)) return holdFor;
    this.targetHold = false;
    c.setRival(ready);
    c.retarget();
    this.meetOpponent(c);
    return holdFor;
  }

  /** 이 판 사본의 「내 기록」 받기 상태(App의 recordsLoad — 판이 없으면 undefined). */
  private recordsLoadOf(c: ChallengeSession | undefined): 'loading' | 'failed' | undefined {
    return c ? this.recordsLoad?.(c.store) : undefined;
  }

  /** 처음 안내 카드 닫기(Enter·카드 클릭 같은 길): 신호등을 풀고, 본 것으로 저장한다(App). */
  private readonly closeIntro = (): void => {
    if (!this.introHold) return;
    this.introHold = false;
    this.hud.hideChallengeIntro();
    this.introSeen = true;
    this.onIntroSeen?.();
  };

  /**
   * 반투명한 차를 이번 판 상대 기록(opponentEntry)의 차로 준비한다(판을 세울 때만 — 신기록 직후 바뀌는 target이 아니다).
   * 받는 순서는 상대 차 받기 문(플레이어 차 먼저)을 따르고, 받은 뒤 셰이더를 미리 컴파일해 처음 보일 때 멈칫하지 않게 한다.
   * 상대가 없거나(첫 판 · 고른 상대를 기다리는 중) 모르는 차면 숨긴다. 받기·모습 바꾸기에 실패하면 반투명한 차 없이 달린다.
   */
  private showGhost(entry: GhostEntry | undefined): void {
    const id = entry?.carId;
    const spec = id === undefined ? undefined : CARS.find((s) => s.id === id);
    const token = ++this.ghostToken;
    if (!spec) {
      this.ghost?.hide();
      return;
    }
    const ghost = (this.ghost ??= this.createGhost());
    const mine = CARS[this.carIndex]!.dims;
    this.ghostReachAlong = (mine.length + spec.dims.length) / 2;
    this.ghostReachLat = (mine.width + spec.dims.width) / 2;
    if (spec.id !== this.ghostCarId) this.ghostReady = false;
    this.ghostCarId = spec.id;
    // 같은 차가 이미 준비돼 있으면(다시 시작) show는 그 모델을 그대로 다시 보이기만 하므로 셰이더 컴파일을 건너뛴다.
    const shown = ghost.show(spec, this.devModel);
    const ready = this.ghostReady ? shown : shown.then(() => (ghost.root ? this.precompile(ghost.root) : undefined));
    ready
      .then(() => {
        if (token === this.ghostToken) this.ghostReady = true;
      })
      .catch((e: unknown) => {
        if (token !== this.ghostToken) return;
        this.ghostCarId = undefined;
        console.warn(`반투명한 차를 보이지 못해 그 없이 달립니다: ${spec.id}`, e);
      });
  }

  /**
   * 반투명한 차·이름표·미니맵 고리 한 프레임: 이번 판 상대(opponent — 신기록 직후 바뀌는 target이 아니다)의 기록을
   * 화면의 내 차와 같은 시각(ghostTimeMs)으로 놓는다(출발 전은 0초 자세). 기록이 끝나면 1초 동안 흐려지며 사라지고,
   * 내 차와 겹치면(출발 그리드·같은 줄) 흐려지고 나란히 달리면 다 보인다(overlapFade). 미니맵에 고리를 붙일지(기록이 아직 보이는지)를 돌려준다.
   */
  private updateGhost(c: ChallengeSession, alpha: number, dt: number): boolean {
    const ghost = this.ghost;
    const target = this.shownOpponent(c);
    if (!ghost || !target || !this.ghostReady) {
      this.hud.setGhostTag(null);
      return false;
    }
    const t = ghostTimeMs(c.run.ticks, alpha);
    const pose = target.poseAt(t, this.ghostPose);
    const fade = target.fadeAt(t);
    const car = this.carView.model.root.position;
    const near = overlapFade(pose.x - car.x, pose.z - car.z, this.vehicle.yaw, this.ghostReachAlong, this.ghostReachLat);
    ghost.update(pose, this.camera.position, dt, fade * near);
    // 이름표: 차 지붕 위(노면 법선 쪽)를 화면에 투영. 화면 밖·15m 안·120m 밖이면 숨긴다(tagPlacement).
    const root = ghost.root;
    let tag = null;
    if (root?.visible) {
      const h = GHOST_TAG_HEIGHT;
      const p = this.tagPoint.set(pose.x + pose.nx * h, pose.y + pose.ny * h, pose.z + pose.nz * h);
      const distance = this.camera.position.distanceTo(root.position);
      tag = tagPlacement(p.project(this.camera), distance, this.viewport);
    }
    this.hud.setGhostTag(tag);
    const m = this.ghostMarker;
    m.x = pose.x;
    m.z = pose.z;
    m.yaw = pose.yaw;
    return fade > 0;
  }

  /** 화면(반투명한 차 · 타워 「목표」 · 일시정지 줄)에 세운 이번 판 상대: 고른 상대를 기다리는 붙잡기 동안(rivalPending)은 없다. */
  private shownOpponent(c: ChallengeSession): GhostPlayback | undefined {
    return this.rivalPending ? undefined : c.opponent;
  }

  private createGhost(): GhostCar {
    const ghost = new GhostCar(this.scene, { load: (spec, dev) => this.rivals.loads.run(() => loadGhostModel(spec, dev)) });
    ghost.apply(this.conditions);
    return ghost;
  }

  /** 완주 결과표: 아직 못 들어온 AI는 남은 거리를 평균 속도로 나눠 도착 시각을 어림한다. */
  private showResults(): void {
    const session = this.session;
    const t = session.timeMs;
    const lapLen = this.track.length * this.laps;
    const rows: ResultRow[] = session.standings().map((r) => {
      const e = session.entrants.find((x) => x.id === r.id)!;
      // 상대 차는 드라이버(짧은 이름·약칭)와 팀 색을 같이 싣는다. 내 줄은 차 이름만.
      const rival = this.rivals.list.find((x) => x.id === r.id);
      const spec = rival?.spec ?? CARS[this.carIndex]!;
      let timeMs = e.finishedAtMs;
      if (timeMs === undefined && e.progress.distance > 0) timeMs = t + ((lapLen - e.progress.distance) / Math.max(1, e.progress.distance / (t / 1000))) * 1000;
      const row: ResultRow = { position: r.position, name: `${spec.brand} ${spec.model}`, timeMs, bestLapMs: e.progress.bestLapMs, isPlayer: e.isPlayer };
      if (rival) Object.assign(row, { driver: shortName(rival.driver), tag: rival.driver.tag, color: rival.color });
      return row;
    });
    rows.sort((a, b) => (a.timeMs ?? Infinity) - (b.timeMs ?? Infinity));
    rows.forEach((r, i) => (r.position = i + 1));
    const me = rows.find((r) => r.isPlayer)!;
    this.cinema.hideFinish();
    // 결과표만 남기고 주행 HUD는 걷는다(연출을 끈 시험 모드에서도 같은 화면).
    this.hud.setCinema(true);
    this.hud.showResults(rows, '레이스 결과', {
      position: me.position,
      total: rows.length,
      subtitle: `${this.def.name.ko} · ${this.laps}랩 · ${this.conditionsLabel}`,
      note: this.resultNote?.(),
    });
    const player = session.entrants[0]!;
    this.onRaceFinished?.({
      position: me.position,
      totalCars: rows.length,
      bestLapMs: player.progress.bestLapMs,
      distanceM: Math.max(0, player.progress.distance),
      carId: CARS[this.carIndex]!.id,
      timeOfDay: this.time,
      weather: this.weather,
      trackId: this.def.id,
    });
  }

  /** 시네마틱 건너뛰기(아무 키·클릭)와 조작 안내 켜고 끄기(H). */
  private listenShowKeys(): void {
    const skip = (e: Event): void => {
      if (!this.drawing || this.mode !== 'race' || this.paused || this.show.phase !== 'intro') return;
      const k = e as KeyboardEvent;
      // 출발 버튼을 누른 그 입력, 꾹 누른 키의 반복, 일시정지 키는 건너뛰기로 치지 않는다.
      if (e.timeStamp <= this.introStamp || k.repeat || k.code === 'Escape') return;
      this.show.skip();
    };
    window.addEventListener('keydown', skip);
    window.addEventListener('pointerdown', skip);
    window.addEventListener('keydown', (e) => {
      // 글을 쓰는 칸(결과 화면에서 연 계정 카드 등)의 h는 글자다.
      if (e.code !== 'KeyH' || e.repeat || isTyping(e) || this.mode !== 'race' || this.show.phase === 'intro' || this.turning) return;
      if (this.roomRun && !this.racing) return; // 결승 뒤에는 안내가 없다: 보이지 않는 채 다음 판의 것을 바꾸지 않는다
      this.hintManual = !this.hint.visible;
    });
  }

  /**
   * 새 레이스 연출 시작. withIntro = false(다시 하기)면 시네마틱 없이 검은 화면에서 열리며 바로 카운트다운.
   * dip = 검은 화면에서 열리는 시간(초, 기록 도전 다시 시작 SHOW.retryDip). 없으면 Showtime 기본.
   */
  private beginShow(withIntro: boolean, dip?: number): void {
    // 트랙에 항공 첫 컷(해안 코스의 바다)이 있으면 시네마틱이 그만큼 길다.
    const phase = this.show.begin(withIntro, introDuration(this.introAerial), dip);
    this.startVoice?.rest();
    this.introStamp = performance.now();
    this.cooldown = false;
    this.finishFlash = 0;
    this.cinema.clear();
    this.cinema.setTitle({
      name: this.def.name.en,
      nameKo: this.def.name.ko,
      lengthKm: this.track.length / 1000,
      laps: this.laps,
      cars: 1 + this.rivalCount,
      timeOfDay: this.time,
      weather: this.weather,
    });
    this.hud.setCinema(false);
    this.hideResults();
    this.hud.resetStart();
    this.hud.setVisible(phase !== 'intro');
    this.gantryLights?.set(0);
  }

  private onShowEvent(e: ShowEvent): void {
    switch (e) {
      case 'introEnd':
        this.hud.setVisible(true);
        break;
      case 'go':
        // 엔진 굉음 강조 + 출발 신호음(소리는 첫 입력 뒤에 켜진다).
        if (this.audio && this.show.t <= LATE_GO) {
          launchCue(this.audio);
          this.startVoice?.go();
        }
        break;
      case 'finish':
        this.onFinishLine();
        break;
      case 'results':
        // 친구 방은 여기서 끝나지 않는다: 달리는 사람이 남아 있고 결과는 방이 낸다. 저장으로 가는 길(onRaceFinished)도 타지 않는다.
        if (this.kind === 'challenge') this.finishChallenge();
        else if (this.kind === 'race') this.showResults();
        break;
    }
  }

  /** 결승선 통과: 차를 천천히 세우고, 연출을 켰으면 주행 HUD를 걷고 순위 자막(상위 3위는 축하)을 띄운다. */
  private onFinishLine(): void {
    this.cooldown = true;
    if (this.show.camera !== 'finish') return;
    const { roomRun: room } = this;
    if (!room || (room.status === 'finished' && this.show.finishT <= LATE_GO)) this.finishFlash = 0.16;
    this.hud.setCinema(true);
    if (room) return; // 자막은 방이 아는 기록으로 쓴다(drawRoomEnd)
    const me = this.session.entrants[0]!;
    const pos = this.session.positionOf('player');
    const best = me.progress.bestLapMs;
    this.cinema.showFinish(pos, this.session.entrants.length, formatLapTime(me.finishedAtMs), best === undefined ? undefined : formatLapTime(best));
    if (pos <= 3) this.cinema.celebrate(pos);
  }

  /** 친구 방: 종료 시계 → 내 판이 끝난 순간의 자막 → 들어오는 대로 채워지는 결과표. */
  private drawRoomEnd(): void {
    const { hud, cinema, roomEnd: end } = this;
    hud.setFinishClock(end?.clock);
    if (end?.card) cinema.showRoomFinish(end.card);
    else if (end?.board) cinema.hideFinish();
    hud.setRoomResults(end?.board);
  }

  /** 결과 화면의 작은 줄에 적는 조건(「노을 · 맑음」). */
  private get conditionsLabel(): string {
    return `${TIME_LABEL[this.time]} · ${WEATHER_LABEL[this.weather]}`;
  }

  /**
   * 기록 도전 결승(연출 없음 → 결승 프레임에 results): 기록을 내고 결과 판을 띄운다. 결과 판이 미니맵·계기·타워를 걷는다
   * (Hud.showChallengeResult), 주행 조작 안내는 updateShowScreen이 끈다. 위쪽 알림 NEW BEST·결승 연출(setCinema)은 쓰지 않는다 —
   * 결과 판 제목과 겹친다. 차는 레이스처럼 감속 주행(cooldown)으로 선다. 반투명한 차는 다음 판을 준비할 때 바뀐다.
   *
   * 저장(저장소 전체 직렬화·setItem, 칸당 100KB 넘게)은 결승 프레임에서 하지 않는다(사파리에서 멈칫한다) → 다음 작업으로 미룬다.
   * 온라인 기록판 올리기도 그 작업에서 시작한다(challengeRank.ts — 결과 판에 첫 순위 상태, 늦게 온 순위는 결과 판 상태만 바꾼다).
   * 그 사이 다시 시작(reset)이 먼저 왔으면 reset이 이미 냈으니 아무것도 하지 않는다(그 판은 올릴 차례로 남아 다음 flush가 올린다).
   */
  private finishChallenge(): void {
    const c = this.challenge;
    if (!c) return;
    const finished = c.run;
    setTimeout(() => {
      if (c.run !== finished) return;
      // 내다가 실패해도 결과 판·결과 화면은 띄운다(결승 뒤에는 일시정지도 안 되어 갇힌다).
      // 온라인 기록판에 올릴 판이면 저장 바로 뒤 여기서 올리기를 시작한다(조작 기록 검사·요청도 결승 프레임이 아니라 이 미룬 작업에서).
      const board = this.onlineRank.finish(() => c.finish(), finished.lapMs ?? 0, c.store);
      if (this.challenge !== c || this.kind !== 'challenge' || this.mode !== 'race') return;
      this.onlineRank.show({ ...board, view: { ...board.view, subtitle: `${this.def.name.ko} · ${this.conditionsLabel}` } });
      if (chimesRecord(board.view)) this.rewardVoice?.record();
      this.onChallengeFinished?.(board.view);
    }, 0);
  }

  /**
   * 기록 도전 기록을 온라인 기록판에 올리는 곳을 잇는다(App이 넣는다). 넣지 않으면 온라인 없이 지금과 같다(결과 판에 순위 줄 없음).
   * 그 알림(onRank)은 이을 때 한 번만 구독한다 — 바꿔 이으면 앞 구독을 끊고, undefined면 끊기만 한다(Game은 페이지와 수명이 같아 따로 해지하지 않는다).
   */
  connectUploader(uploader: ChallengeUpload | undefined): void {
    this.onlineRank.connect(uploader);
  }

  /** 결과 판의 판이 아직 올라가지 않았으면(올리는 중·실패) 그 판 — 계정 화면에서 다시 로그인한 직후 uploader.flush(이것)이 먼저 올린다(App afterLogin). */
  onlineRun(): RunRef | undefined {
    return this.onlineRank.waiting();
  }

  /** 떠 있는 결과 판의 맨 아래에 단추를 놓는다(메뉴의 결과 화면이 정한다). */
  setResultActions(actions: readonly Prompt[]): void {
    this.hud.setResultActions(actions);
  }

  /** 레이스 결과표가 떠 있으면 아래 한 줄을 다시 묻는다(App: 로그인 상태가 바뀔 때 — 로그인하면 손님 안내가 사라진다). 표는 다시 그리지 않는다. */
  refreshResultNote(): void {
    this.hud.setResultNote(this.resultNote?.());
  }

  /**
   * 지금 로그인 상태인가(App: 처음 한 번 + 바뀔 때마다): 기록 도전 결과 판의 「못 올림」 줄을 로그아웃 상태면 「다시 로그인하면 올립니다」로
   * (순위 상태 종류는 그대로 — 결과 판이 떠 있으면 그 줄만 다시 쓴다).
   */
  setSignedIn(signedIn: boolean): void {
    this.hud.setSignedIn(signedIn);
  }

  /**
   * 지금(또는 방금 끝낸) 기록 도전의 코스(트랙 × 노면) — 결과 화면의 「L 랭킹」. 결과 판의 올림 상태가 아니라 이 판의 설정에서 읽는다
   * (저장하지 못한 판에서도 맞게 — 계획 5.5 인계). 기록 도전 중이 아니면 undefined.
   */
  challengeCourse(): { trackId: string; surface: Surface } | undefined {
    return this.kind === 'challenge' ? this.challenge?.course : undefined;
  }

  /** 기록 도전 결과 판이 떠 있는지 — 결과 화면의 L 키(랭킹). */
  onlineResultShown(): boolean {
    return this.onlineRank.shown();
  }

  /** 결과 판이 뜨거나 사라질 때마다(결과 화면이 조작 안내 줄의 L을 고친다). 돌려주는 함수로 끊는다. */
  onOnlineResult(fn: () => void): () => void {
    return this.onlineRank.onChange(fn);
  }

  /** 결과표·기록 도전 결과 판을 걷는다: 걷힌 결과 판의 순위 답이 늦게 와도 다음 판에 붙지 않게 잊는다. */
  private hideResults(): void {
    this.hud.hideResults();
    this.onlineRank.close();
  }

  /**
   * 기록 도전 다시 시작(주행·카운트다운의 ⌫, 메뉴의 다시 시작): 장면은 그대로 두고 차·판만 되돌려 0.2초 암전 뒤 짧은 신호등부터.
   */
  private retryChallenge(): void {
    this.hud.hideChallengeIntro();
    this.startRace(this.rivalCount, [], true);
    this.beginShow(false, SHOW.retryDip);
  }

  /**
   * 달리는 종류를 바꾼다: 연출 옵션(기록 도전은 시네마틱·결승 연출 없음)·HUD 기록 도전 표시·조작 안내의 다시 시작 키.
   * 레이스로 돌아가면 기록 도전에서만 쓰는 것(타워 메모·이름표·안내 카드·결과 판·반투명한 차)을 모두 걷는다.
   */
  private setKind(kind: Game['kind']): void {
    this.kind = kind;
    if (this.roomRun) {
      this.roomRun.dispose();
      this.roomRun = this.roomHud = this.roomEnd = undefined;
      this.quitting = false;
      this.hud.setFinishClock(undefined);
      this.hud.setQuitNote(undefined);
      this.roomLoads.release();
      this.roomRivals.stop();
      this.quitAsk.cancel();
      this.unseen = 0;
      this.followPresence();
    }
    const challenge = kind === 'challenge';
    this.show.setOptions(challenge ? CHALLENGE_SHOW : kind === 'room' ? ROOM_SHOW : this.raceShow);
    this.hud.setSolo(challenge);
    this.hint.setRetryKey(challenge ? retryKeyLabel() : undefined);
    this.hint.setRoom(kind === 'room');
    if (challenge) return;
    // setSolo(false)가 결과 판도 걷었다.
    this.onlineRank.close();
    this.introHold = false;
    this.targetHold = false;
    this.rivalPending = false;
    this.recordsWait.cancel();
    this.holdSince = undefined;
    this.ghostToken++;
    this.ghost?.hide();
    this.hud.setGhostTag(null);
    this.hudState.deltaMs = undefined;
  }

  /** 시네마틱·결승 회전 카메라가 평소 카메라를 덮어쓴다. 평소에는 GO 순간 카메라 밀림만 더한다. */
  private applyShowCamera(push: number): void {
    const cam = this.camera;
    const mode = this.show.camera;
    if (mode === null) {
      if (push > 0) {
        cam.translateZ(push * (this.cameraMode === 'hood' ? 0.06 : 1)); // 보닛 시점은 바로 뒤가 앞유리다
        cam.updateMatrixWorld();
      }
      return;
    }
    const root = this.carView.model.root;
    const car = this.showCar;
    car.x = root.position.x;
    car.y = root.position.y;
    car.z = root.position.z;
    car.yaw = this.vehicle.yaw;
    let p: CamPose;
    if (mode === 'intro') {
      // 끝 자세 = 방금 적용한 평소 카메라(끝나는 순간 튀지 않는다).
      p = introPose(this.show.t, this.startLine, car, this.cameraPose(this.chasePose), this.camPose, this.introAerial);
    } else {
      p = finishPose(this.show.finishT, car, this.camPose);
      keepInside(p.position, this.track, this.vehicle.q.index); // 친구 방에서 시간이 다 되면 길이 좁은 데서도 선다
    }
    this.placeCamera(p);
  }

  /** 지금 달릴 때의 카메라 자세(방금 applyCamera가 놓은 것). */
  private cameraPose(out: CamPose): CamPose {
    const cam = this.camera, { x, y, z } = cam.position, e = cam.matrixWorld.elements;
    Object.assign(out.position, { x, y, z });
    Object.assign(out.look, { x: x - e[8]! * 10, y: y - e[9]! * 10, z: z - e[10]! * 10 });
    out.fov = cam.fov;
    out.roll = this.cameraMode === 'hood' ? 0 : (this.cameraMode === 'far' ? this.far : this.chase).roll;
    return out;
  }

  private placeCamera(p: CamPose): void {
    const cam = this.camera;
    cam.position.set(p.position.x, p.position.y, p.position.z);
    cam.lookAt(p.look.x, p.look.y, p.look.z);
    if (p.roll !== 0) cam.rotateZ(p.roll);
    cam.fov = p.fov;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  /** 3D 출발 신호등이 화면 안에 충분히 크게 보이는지(그러면 HUD 신호등은 숨긴다). */
  private gantryInView(): boolean {
    const g = this.gantryLights;
    if (!g) return false;
    const cam = this.camera;
    const dx = cam.position.x - g.center.x;
    const dz = cam.position.z - g.center.z;
    // 판은 그리드 쪽(진행 반대 방향)을 본다: 출발선을 지나면 뒷면.
    if (dx * this.startLine.fx + dz * this.startLine.fz > -1) return false;
    const dist = cam.position.distanceTo(g.center);
    const px = (g.width / dist) * (window.innerHeight / (2 * Math.tan((cam.fov * Math.PI) / 360)));
    return panelOnScreen(this.ndc.copy(g.center).project(cam), px);
  }

  /** 레터박스·타이틀·검은 화면·조작 안내를 연출 단계에 맞춘다. */
  private updateShowScreen(): void {
    const s = this.show;
    this.cinema.update({ letterbox: s.letterbox, title: s.title, fade: s.fade, skippable: s.phase === 'intro' });
    const challenge = this.kind === 'challenge';
    // 기록 도전: 안내 카드가 떠 있거나 결승선을 지나면(결과 판 · 메뉴 결과 화면 안내 줄) 끈다. 큰 안내는 그 페이지 첫 판에만.
    const layout =
      this.turning || (challenge && (this.introHold || this.session.phase === 'finished'))
        ? 'off'
        : hintLayout({ phase: s.phase, sinceGo: s.phase === 'race' ? s.t : 0, manual: this.hintManual, quiet: challenge && this.challengeQuiet, room: this.kind === 'room', lost: this.lost, idle: this.lostWatch.idle });
    this.hint.setLayout(layout);
    if (s.phase !== this.shownPhase) {
      this.shownPhase = s.phase;
      document.documentElement.dataset.phase = s.phase;
    }
  }

  private flash(text: string): void {
    this.hud?.notify(text, 'info');
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // 화면 배율이 바뀌면(창을 다른 모니터로) 단계 표가 달라진다. 고른 단계 번호는 지킨다.
    this.pipeline.setSize(w, h);
    this.drs.setLevels(this.autoResolution ? this.pipeline.ladder.length : 1, blurFrom(this.pipeline.ladder));
    this.pipeline.setRenderLevel(this.drs.level);
    this.drs.reset();
    // 덜 잰 메뉴 성능 재기는 이번 실행에서 그만둔다(다 잰 값은 그대로 쓴다): 창 크기가 바뀌면(다른 모니터로 옮김·전체 화면)
    // 화면 주기·상한도 바뀌었을 수 있는데, 주기는 첫 화면 가림막 아래 빈 프레임으로만 잴 수 있어 다시 잴 수 없다.
    // 옛 주기에 견주면 빠른 PC를 느리다고 볼 수 있으니 이번엔 묻지 않는 쪽(안전한 쪽)으로 간다.
    if (this.period || (this.perf && !this.perf.probe.complete)) {
      this.period = undefined;
      this.perf = undefined;
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // 이름표는 HUD 좌표(CSS px)에 놓는다: 프레임마다 읽지 않게 여기서만 잰다.
    this.viewport.w = this.uiRoot.clientWidth || w;
    this.viewport.h = this.uiRoot.clientHeight || h;
    // 메뉴 배경 카메라: 랭킹 구도는 창 크기에 따라 판을 비켜 둔다.
    this.stage.setViewport(this.viewport.w, this.viewport.h);
    // 창 크기가 바뀌면 화면비(투영)가 바뀌어 지난 프레임 기록으로는 움직임을 잘못 잰다: 다음 한 프레임은 번지지 않게.
    // (해상도 자동 조절은 투영이 그대로라 기록을 이어 쓴다.)
    this.pipeline.motionBlur?.resetHistory();
  }

  /**
   * 해상도 자동 조절: 직전 rAF 간격을 넣고, 단계가 바뀌면 이번 프레임을 그리기 전에 렌더러·합성기·패스 크기를 바꾼다.
   * 캔버스 CSS 크기·카메라 투영은 그대로라 화면 위치·모션 블러 기록은 이어진다(반사 버퍼는 패스가 이어 붙인다).
   * 직전 rAF 간격(ms, 첫 프레임은 0)을 돌려준다(메뉴 성능 표본도 쓴다).
   */
  private updateResolution(time: number): number {
    const interval = this.pace(time);
    // 첫 화면을 여는 동안과 서킷을 바꾸는 동안은 보지 않는다: 가림막 아래에서 짓느라 튀는 것이라 PC가 느린 것과 상관없다.
    if (this.reveal || this.trackPreview.busy) this.drs.reset();
    else if (interval > 0 && this.drs.sample(interval, this.mode === 'menu' && this.loading)) {
      this.pipeline.setRenderLevel(this.drs.level);
      // 덜 모은 메뉴 성능 표본은 바뀐 단계가 자리 잡은 뒤 다시 모은다(조절이 먼저 나선다).
      this.perf?.probe.levelChanged();
    }
    const rung = this.pipeline.renderRung;
    const canvas = this.renderer.domElement;
    const r = this.resolution;
    r.pixelRatio = rung.pixelRatio;
    r.msaa = rung.msaa;
    r.width = canvas.width;
    r.height = canvas.height;
    r.level = this.drs.level;
    r.levels = this.drs.levels;
    r.auto = this.autoResolution;
    r.testing = this.drs.testing;
    this.debug.setResolution(r);
    const g = window as unknown as { __apex?: { drs?: ResolutionInfo } };
    if (g.__apex) g.__apex.drs = r;
    return interval;
  }

  private savePrev(): void {
    const v = this.vehicle;
    this.prev.x = v.x;
    this.prev.y = v.y;
    this.prev.z = v.z;
    this.prev.yaw = v.yaw;
  }

  /**
   * 차를 새 자리에 세운 뒤(savePrev 뒤) 카메라를 붙인다. 카메라는 화면의 차를 보므로 그 차를 먼저 옮긴다 —
   * 옛 자리에 붙이면 다음 프레임의 높이 차이를 오르내리는 빠르기로 읽어, 언덕 서킷에서 카메라가 치솟거나 길 밑으로 꺼진다.
   */
  private snapCameras(): void {
    this.carView.update(this.vehicle, this.prev, 1);
    this.chase.snap(this.cameraTarget());
    this.far.snap(this.cameraTarget());
  }

  private cameraTarget() {
    const v = this.vehicle;
    return {
      x: this.carView.model.root.position.x,
      y: this.carView.model.root.position.y,
      z: this.carView.model.root.position.z,
      yaw: v.yaw,
      vx: v.vx,
      vz: v.vz,
      speed: v.speed,
      accelLat: v.accelLat,
      accelLong: v.accelLong,
      nitro: v.nitroActive,
      shake: this.shake,
      fovKick: 0,
    };
  }

  /** 주행 중 키(달리는 중·멈추지 않았을 때만 불린다). 기록 도전 다시 시작이면 이번 프레임은 새 판(신호등)으로 이어 간다. */
  private handleKeys(): void {
    const kb = this.keyboard;
    const c = this.kind === 'challenge' ? this.challenge : undefined;
    if (c) {
      // 안내 카드는 Enter를 직접 듣지 않는다: 여기(Enter)와 카드 클릭이 같은 닫기를 부른다.
      if (this.introHold) {
        if (kb.wasPressed('confirm')) this.closeIntro();
      } else if (kb.wasPressed('retry') && this.mode === 'race' && !this.paused && this.session.phase !== 'finished') {
        // ⌫ 다시 시작: 주행·카운트다운에서. 결과 판·일시정지에서는 메뉴가 받는다.
        this.retryChallenge();
        return;
      }
    }
    // 트랙 복귀는 경주 중에만(출발 전·결승 연출 중에는 무시).
    if (kb.wasPressed('reset') && this.show.phase === 'race') {
      if (c) {
        // 기록 도전: 차 상태는 SoloRun.tick만 바꾼다 — 다음 틱 시작에 복귀(조작 기록과 맞춘다). 카메라는 그 틱 뒤에 붙인다.
        c.run.requestRecover();
      } else if (this.roomRun) {
        this.roomRun.requestRecover(); // 친구들에게도 그 틱의 일로 알린다
      } else {
        this.vehicle.recover(this.track);
        this.savePrev();
        this.snapCameras();
      }
    }
    if (kb.wasPressed('camera')) {
      this.cameraMode = this.cameraMode === 'chase' ? 'far' : this.cameraMode === 'far' ? 'hood' : 'chase';
    }
    // 개발 키([ ] 차 변경 · T 주행 보조): 개발 서버에서 달리는 중에만, 기록 도전 · 친구 방에서는 받지 않는다(devKeys.ts).
    if (!this.devKeys) return;
    const delta = (kb.wasPressed('devCarNext') ? 1 : 0) - (kb.wasPressed('devCarPrev') ? 1 : 0);
    if (delta !== 0) {
      this.carIndex = (this.carIndex + delta + CARS.length) % CARS.length;
      this.spawnCar(CARS[this.carIndex]!);
    }
    if (kb.wasPressed('devAssist')) {
      this.flash(ASSIST_LABEL[this.assist.cycle()]);
    }
  }

  /** 개발 키를 지금 받는지: 개발 서버에서, 달리는 중(카운트다운·경주)에만. 일시정지·메뉴·결승 뒤에는 무시한다. */
  private get devKeys(): boolean {
    return devKeysActive({ dev: import.meta.env.DEV, mode: this.mode, paused: this.paused, phase: this.show.phase, kind: this.kind });
  }

  /** 개발 키 1~3 시간대 · 4~7 날씨. */
  private onConditionKey(code: string): void {
    const t = TIME_KEYS[code];
    const w = WEATHER_KEYS[code];
    if (!t && !w) return;
    if (t) this.time = t;
    if (w) this.weather = w;
    this.applyConditions(true);
  }

  /**
   * 브라우저 정책상 소리는 첫 키 입력·클릭 뒤에만 켤 수 있다 → 누를 때마다 부른다.
   * 멈춰 둔 동안의 누름(멈춘 그 Esc도)은 소리를 되살리지 않는다. 이을 때 hold가 켠다.
   */
  private enableAudio(): void {
    if (this.audio) {
      if (!this.paused && !this.audio.running) this.audio.resume();
      return;
    }
    // 입력 처리 안에서는 오디오 컨텍스트만 연다(여기서 열어야 소리가 풀리고, 여는 데 걸리는 시간은 나눌 수 없다).
    const audio = new AudioEngine(undefined, this.loudness);
    if (this.paused) audio.suspend();
    this.audio = audio;
    // 나머지(노면·바람 소리 그래프, 엔진 소리)는 입력 처리가 끝난 뒤에 만든다. 엔진 루프는 미리 조각내어 만들어 둔 것을 쓴다.
    setTimeout(() => {
      this.roadVoice = new RoadVoice(audio);
      this.requestEngineVoice(CARS[this.carIndex]!);
      void loadStartClips(audio.ctx).then((clips) => (this.startVoice = new StartVoice(audio, clips)));
    }, 0);
  }

  /** 설정의 소리 크기(0~1)를 바로 적용한다. 0이면 무음. */
  setVolume(volume: number): void {
    this.volume = volume;
    this.audio?.setVolume(this.loudness);
  }

  /** 지금 낼 소리 크기. 가린 탭은 조용하다(결과표는 멈추지 않는데, 그리지 않으니 마지막 소리가 이어진다). 친구 방의 판도 멈추지 않으므로 창을 떠나기만 해도 끈다. */
  private get loudness(): number {
    return this.presence === 'hidden' || (this.roomRun && this.presence === 'away') ? 0 : this.volume;
  }

  /** 이 창이 어디 있나(App). 가리면 소리가 꺼진다. 친구 방의 판은 떠나기만 해도 꺼지고, 가리면 그리지 않고 판만 잇는다. */
  setPresence(at: Presence): void {
    if (this.halted) at = 'hidden';
    this.presence = at;
    if (at !== 'here') this.quitAsk.cancel();
    if (at === 'hidden') {
      // 가린 창은 그리지 않는다: 기다리던 일도 돌던 카메라도 지금 끝낸다
      this.dip.now(() => undefined);
      this.endTurn();
    }
    this.followPresence();
  }

  private followPresence(): void {
    this.hiddenBeat.run(this.roomRun !== undefined && this.presence === 'hidden');
    this.audio?.setVolume(this.loudness);
  }

  /** 창을 가린 동안의 한 박자: 달리고 보내기만 한다. 그사이의 소리 · 알림 · 보너스는 돌아와도 내지 않는다. */
  private beatRoom(): void {
    const room = this.roomRun!;
    const { steps, lost } = room.update(emptyInput());
    room.near.nearMisses.length = 0;
    this.unseen += steps;
    if (lost) this.onRoomQuit?.();
  }

  /** 친구 방의 Esc: 달리는 사람에게만 포기를 되묻는다. 그만두어 이 판을 떠났으면 true. */
  private askQuit(room: RoomSession): boolean {
    const { quitAsk, frameAt } = this;
    if (room.status !== 'driving') quitAsk.cancel();
    else if (this.keyboard.wasPressed('pause') && quitAsk.press(frameAt)) this.onRoomQuit?.();
    if (this.roomRun !== room) return true;
    this.hud.setQuitNote(quitAsk.left(frameAt));
    return false;
  }

  /** 전체 화면이 켜지고 꺼질 때: 조작 안내의 F 이름. */
  setFullscreen(on: boolean): void {
    this.hint.setFullscreen(on);
  }

  /** 브라우저가 Esc로 전체 화면을 껐다: 그 Esc는 레이스 포기가 아니다. 이미 묻던 것도, 아직 읽지 않은 누름도 버린다(뒤따라 오는 Esc는 listenFullscreenKeys가 삼킨다). */
  forgetEsc(): void {
    this.quitAsk.cancel();
    this.keyboard.clearPresses();
  }

  /** 설정의 주행 보조 단계를 적용한다(레이스를 시작·다시 시작할 때마다 이 값으로 돌아간다). */
  setAssistLevel(level: AssistLevel): void {
    this.assist.set(level);
  }

  /** 메뉴 화면 뒤 배경으로: 레이스를 멈추고 HUD를 숨기고, 출발 그리드에 선 차를 화면별 구도로 비춘다. */
  showMenu(): void {
    this.endTurn();
    this.pendingRace = undefined;
    const fromRoom = this.kind === 'room';
    this.mode = 'menu';
    // 메뉴는 조용하다: 이어지는 소리는 달리는 프레임만 갱신하므로, 두면 마지막 소리가 메뉴 내내 난다. 멈춰 둔 소리를 잇기 전에 재운다.
    for (const voice of [this.engineVoice, this.roadVoice, this.driftVoice, this.scrapeVoice, this.startVoice]) voice?.rest();
    this.hold(false);
    // 메뉴 배경은 늘 레이스 그리드(기록 도전 표시·반투명한 차를 걷는다). 기록 도전 묶음은 남겨 같은 조건으로 다시 오면 이어 쓴다.
    this.setKind('race');
    this.hud.setVisible(false);
    this.hideResults();
    this.hud.setCinema(false);
    this.cinema.clear();
    this.hint.setVisible(false);
    this.preview.cancel();
    this.gridRefresh.cancel();
    // 직전 레이스가 어디서 끝났든(상대가 몇 대였든) 가득 찬 출발 그리드로 되돌린다.
    if (fromRoom || this.session.phase !== 'countdown' || this.rivals.list.length !== MENU_RIVALS) this.menuGrid();
    this.setStage(true);
    // 레이스 설정에서 넘겨 볼 다른 시간대·날씨의 하늘 사진을 미리 받아 둔다(쉬는 프레임마다 조금씩 올린다, menuFrame).
    if (this.quality.level !== 'low') this.env.prewarmSkies();
    // 덜 모은 메뉴 성능 표본은 이어 모으되, 레이스에서 막 돌아온 꼬리는 빼도록 warmup부터.
    this.perf?.probe.interrupt();
  }

  /**
   * 메뉴 배경의 그리드를 세운다: 혼자 하는 메뉴는 가득 찬 그리드(lineup, 기본은 지금 차에 맞춘 상대들), 친구 방이면 내 차만 —
   * 친구들의 차는 대기실의 장면이 세우고, 내 차도 그 자리로 옮긴다.
   */
  private menuGrid(lineup?: readonly RivalEntry[]): void {
    if (!this.lobby?.joined) return this.startRace(MENU_RIVALS, lineup);
    this.startRace(0, []);
    this.lobby.resit();
  }

  /**
   * 친구 방이 바뀔 때마다(나갔거나 끝났으면 null). me = 내 선수 번호. 대기실의 장면과, 판이 시작되면 달릴 친구들의 차를 방에 맞춘다.
   * 장면은 메뉴가 대기실을 열 때(setMenuStage) 보인다.
   */
  setLobby(room: RoomView | null, me: number): void {
    if (!room && !this.lobby?.joined) return;
    this.lobby ??= this.buildLobby();
    this.lobby.setRoom(room, me, () => {
      // 달리던 판에서 나왔으면 showMenu가 세우고, 대기실을 보기 전에 나왔으면 혼자 하는 그리드가 아직 그대로 있다
      if (this.mode !== 'menu' || this.rivals.list.length > 0) return;
      this.menuGrid();
      this.setStage(true);
    });
    this.roomTune.setRoom(room);
    const ai = room ? lobbyAi(room).map(({ spec, paint }, i) => ({ id: aiCarId(room.ai[i]!), carId: spec.id, paint })) : [];
    void this.roomRivals.prepare(room ? room.seats.filter((s) => s.id !== me) : [], { bump: room?.config.bump === true, ai });
  }

  private buildLobby(): RoomScene {
    const load = sceneCar(this.renderer, (model) => this.warm(model), { near: this.quality.level !== 'low', devModel: this.devModel });
    const lobby = new RoomScene({
      stage: this.stage,
      sit: (slot) => this.sitInRoom(slot),
      tags: new CarTags(this.uiRoot),
      ready: () => !this.preview.pending && !this.trackPreview.waiting && this.sceneUp && this.raceShaders === 'built' && !this.firstUse.waiting(this.renderer.info.programs!),
      rehearsed: () => !this.roomRivals.rehearsing,
      // 내 차가 먼저다. 달릴 때의 친구 차(roomRivals)와 같은 원본을 나눠 쓰되 그 줄에는 서지 않는다 — 그 차들을 다 받은 뒤에야 첫 친구가 보인다
      load: (spec, paint) => this.rivals.loads.run(() => load(spec, paint)),
      spare: (spec, paint) => buildCar(spec, paint ?? undefined),
    });
    this.lobbyVeil = new SceneVeil(this.renderer.domElement);
    this.lobbyVeil.set(0);
    lobby.setPlace({ track: this.track, startS: this.def.startS });
    lobby.cars.setReducedMotion(this.still.matches);
    lobby.apply(this.conditions);
    this.scene.add(lobby.cars.root);
    this.raceShaders = 'none';
    void this.precompile(lobby.cars.root);
    return lobby;
  }

  /** 내 차를 방의 자리에 세운다(대기실의 장면이 가장 어두울 때 부른다). 혼자 하는 그리드가 남아 있으면 치운다. */
  private sitInRoom(slot: GridSlot): void {
    if (this.rivals.list.length > 0) this.startRace(0, []);
    this.vehicle.placeAt(this.track, slot.s, slot.lateral);
    this.savePrev();
    this.faceOpenSide();
    this.carView.update(this.vehicle, this.prev, 1);
  }

  /** 차고 미리보기: 고른 차·색으로 바꿔 보여 준다(메뉴 상태 유지, 구도는 그대로). */
  previewCar(carId: string, paint?: number): void {
    const i = CARS.findIndex((c) => c.id === carId);
    if (i < 0) return;
    if (i === this.carIndex && paint === this.paint) return;
    const sameCar = i === this.carIndex;
    this.carIndex = i;
    this.paint = paint;
    // 지금 차를 보여 주다가 새 차가 그릴 준비까지 끝나면 바꾼다(그때 구도도 새 치수에 맞춘다).
    const held = this.spawnCar(CARS[i]!, true);
    // 상대 그리드는 서 있는 그대로 두고(화면 모델을 다시 쓴다) 플레이어 차만 제자리에 세운다.
    // 차를 넘길 때마다 일곱 대를 새로 만들지 않고, 고르기가 멈춘 뒤 한 번만 그 차에 맞춘다(menuFrame → refreshGrid).
    this.menuGrid(this.rivals.lineup);
    if (!sameCar && !this.lobby?.joined) this.gridRefresh.push(i);
    if (!held) this.setStage(false);
  }

  /**
   * 메뉴 배경의 상대 그리드를 지금 고른 차에 맞춘다(같은 등급의 다른 차들).
   * 필요한 차종 원본을 먼저 받아 두고 한 번에 바꾼다 → 출발할 때는 서 있는 차를 그대로 쓴다.
   */
  private async refreshGrid(): Promise<void> {
    const car = this.carIndex;
    const lineup = rivalLineup(CARS[car]!, MENU_RIVALS, this.seeds.lineup);
    // 받는 사이 다른 차를 골랐거나 메뉴를 떠났으면 그만둔다(그쪽에서 그리드를 다시 세운다).
    const wanted = (): boolean => this.mode === 'menu' && car === this.carIndex && !this.gridRefresh.pending && !this.lobby?.joined;
    const ready = await this.rivals.prepare(lineup, this.devModel, () => new Promise((next) => setTimeout(() => next(wanted()), TEMPLATE_GAP_MS)));
    if (ready && wanted()) this.startRace(MENU_RIVALS, lineup);
  }

  /** 지금 고른 차·색의 실사 모델 보관 열쇠(실사 모델이 없는 차면 없음). */
  private carKey(): string | undefined {
    const spec = CARS[this.carIndex]!;
    return modelFitFor(spec, this.devModel) ? `${spec.id}|${this.paint ?? 'stock'}` : undefined;
  }

  /**
   * 메뉴 배경 무대를 지금 그리드에 맞춘다: 카메라가 설 쪽(벽까지 더 먼 쪽)과 차 치수.
   * snap이면 전환 없이 지금 화면의 구도에서 시작한다(메뉴에 막 들어왔을 때).
   */
  private setStage(snap: boolean): void {
    this.faceOpenSide();
    this.stage.setCar(stageCar(CARS[this.carIndex]!), snap);
    if (!snap) return;
    this.stage.snap();
    this.stageFresh = true;
  }

  /** 메뉴 카메라가 설 쪽: 지금 내 차의 자리에서 벽까지 더 먼 쪽. */
  private faceOpenSide(): void {
    const { q } = this.vehicle;
    const t = this.track;
    const i = ((Math.round(q.s / t.spacing) % t.count) + t.count) % t.count;
    this.stageRoom = openSide(q.lateral, t.wallLeft[i]!, t.wallRight[i]!);
    this.stage.setRoom(this.stageRoom);
  }

  /**
   * 메뉴 화면이 바뀌었다: 배경 카메라 구도를 그 화면에 맞춘다. 레이스 장면 위의 메뉴(일시정지·결과, 결과 화면에서 연 계정·랭킹)는
   * 메뉴 카메라를 쓰지 않으니 구도·상대 차 표시를 건드리지 않는다 — 결과 화면에서 랭킹(구도가 있는 화면)를 열어도 결승 장면 그대로다.
   * 메뉴로 돌아올 때는 showMenu가 메뉴 모드로 바꾼 뒤 메뉴가 화면을 연다(그때 구도가 맞춰진다).
   */
  setMenuStage(screen: MenuScreen): void {
    this.menuStage = screen;
    if (this.mode !== 'menu') return;
    this.stageRivals = stageRivalsAfter(screen, this.stageRivals, this.def.id);
    // 차고에 들어올 때 타던 차는 보관함에서 밀려나지 않게 한다: 여러 대를 둘러보다 되돌아가도 바로 나온다.
    if (screen === 'garage') this.carModels.pin(this.carKey());
    // 친구 방에 있으면 대기실의 장면이 맡는다(어두워진 사이에 차와 구도를 함께 바꾼다)
    if (this.lobby?.show(screen, this.reveal?.covered)) return;
    const shot = stageFor(screen);
    if (shot) this.stage.setScreen(shot, this.stageFresh);
  }

  /** 진행 중인 레이스 요약(일시정지 화면용): 순위·랩·이번 레이스 최고 랩, 기록 도전이면 목표·지금 차이. 레이스 중이 아니면 없음. */
  raceSnapshot(): RaceInfo | undefined {
    const c = this.kind === 'challenge' ? this.challenge : undefined;
    return raceInfo({ mode: this.mode, session: this.session, challenge: c && { targetMs: this.shownOpponent(c)?.lapMs, gapMs: c.gapMs() } });
  }

  /** 메뉴가 지금 보여 주는 화면. */
  get menuScreen(): MenuScreen {
    return this.menuStage;
  }

  /**
   * 레이스 설정 화면의 실시간 미리보기: 시간대·날씨를 배경 장면에 적용한다.
   * 쓸 하늘 사진과 산의 빛을 먼저 받아 두고(그동안 장면은 그대로) 다 오면 한 번에 바꾼다. 빠르게 넘기면 마지막 값만 적용한다.
   */
  previewConditions(timeOfDay: TimeOfDay, weather: Weather): void {
    if (this.mode !== 'menu') this.setConditions(timeOfDay, weather);
    else if (timeOfDay === this.time && weather === this.weather) this.preview.cancel();
    else this.preview.push({ time: timeOfDay, weather });
  }

  /** 그 시간대·날씨에 쓸 것(하늘 사진 · 산의 빛)을 받아 두기만 한다. 끝난 뒤 setConditions하면 장면이 한 프레임에 다 바뀐다. 받지 못해도 끝난다. */
  private prepareLook(timeOfDay: TimeOfDay, weather: Weather): Promise<unknown> {
    const c = resolveConditions(timeOfDay, weather, this.def.look);
    return Promise.all([this.env.prepare(c), this.trackScene.prepare(c)]);
  }

  /** 시간대·날씨를 지금 바로 바꾼다(기다리던 미리보기는 버린다). 같은 값이면 아무것도 하지 않는다. */
  private setConditions(timeOfDay: TimeOfDay, weather: Weather): void {
    this.preview.cancel();
    if (timeOfDay === this.time && weather === this.weather) return;
    this.time = timeOfDay;
    this.weather = weather;
    this.applyConditions(false);
  }

  /**
   * 첫 화면 열기를 켠다(메뉴로 시작할 때, 첫 프레임 전에): 직접 만든 임시 차·계산 하늘이 실사 모델·사진 하늘로 바뀌는 장면을
   * 보이지 않게, 둘 다 자리 잡을 때까지 장면을 가려 두고(로고는 그 위에 먼저 선다) 카메라가 다가오며 서서히 밝힌다(firstReveal.ts).
   */
  revealFirst(): void {
    this.reveal = new FirstReveal(['car', 'sky', 'scene']);
    this.veil = new SceneVeil(this.renderer.domElement);
  }

  /**
   * 메뉴 배경에서 성능을 잰다(출발 전 품질 안내, src/app/qualityAdvice.ts): 먼저 첫 화면 가림막이 다 덮인 동안 빈 프레임 몇 개로
   * 화면 주기를 재고(samplePeriod), 그 주기에 견줘 메뉴 프레임을 모은다. revealFirst 뒤에 부른다(루프는 그대로 바로 돈다).
   */
  measurePerformance(): void {
    if (this.perf || this.period) return;
    this.period = new PeriodSampler(PERIOD_FRAMES);
  }

  /**
   * 화면 주기 한 프레임(순서는 framePeriod.ts PeriodSampler): 첫 화면 가림막이 다 덮여 준비를 기다리는 동안 빈 프레임으로 재고,
   * 다 재면(가림막이 걷히기 시작해도) 그 주기로 성능 표본을 만든다(주기를 모르면 Infinity = 느리다고 하지 않는다).
   * 이번 프레임에 장면을 그리면 true.
   */
  private samplePeriod(time: number): boolean {
    const s = this.period;
    if (!s) return true;
    const draw = s.frame(time, this.reveal?.pending === true);
    if (s.period !== undefined) {
      this.period = undefined;
      this.periodMs = s.period;
      this.perf = { probe: new PerfProbe(s.period) };
    }
    return draw;
  }

  /** 지금까지 잰 값: 메뉴 프레임 간격 평균·화면 주기(덜 쟀으면 없음). */
  perfReading(): PerfReading | undefined {
    return this.perf?.probe.reading();
  }

  /**
   * 다 재지 못한 채 출발하려는 PC가 확실히 느린가: 지금 장면을 그 자리에서 몇 장 이어 그려 본다(빠른 PC는 0.05초쯤). 해상도 자동 조절이 내려갈 맨 아래 단계로
   * 그린다 — 조절만으로 풀릴 PC에 묻지 않게. 아직 그린 적이 없거나 서킷을 바꾸는 중이면(셰이더를 만드느라 길다) 재지 않는다.
   */
  drawsSlowly(): boolean {
    if (!this.drawn || this.trackPreview.busy) return false;
    const { pipeline } = this, level = pipeline.renderLevel;
    pipeline.setRenderLevel(pipeline.ladder.length - 1);
    const ms = frameCost(() => {
      pipeline.render(0);
      this.awaitGpu();
    });
    pipeline.setRenderLevel(level);
    return surelySlow(ms, this.periodMs);
  }

  /** 장면을 페이지 배경색 판으로 덮는다(품질을 바꿔 다시 열기 직전: 멈춘 화면이 보이지 않게). */
  coverScene(): void {
    new SceneVeil(this.renderer.domElement).set(1);
  }

  /** 첫 화면 열기 한 프레임: 준비를 살피고, 밝히기 시작하는 프레임에 카메라가 다가오기 시작한다. */
  private updateReveal(dt: number): void {
    const r = this.reveal;
    if (!r) return;
    // 마지막 차 모델 요청이 끝났다(실사 모델을 끼웠거나, 못 받아 직접 만든 차로 정해졌다). 트랙을 바꾸는 중이면(초대 링크로 온 방의 트랙) 그것까지 기다린다.
    if (!this.carSwap.busy && !this.trackPreview.busy) r.mark('car');
    if (this.env.skySettled) r.mark('sky');
    r.mark('scene', this.sceneUp && !this.trackPreview.waiting);
    const f = r.update(dt);
    if (f.began) {
      if (this.mode === 'menu') this.stage.arrive();
      this.onRevealBegin?.();
    }
    this.veil?.set((this.veiled = f.veil));
    if (!r.done) return;
    this.veil?.remove();
    this.veil = undefined;
    this.reveal = undefined;
  }

  /**
   * 메뉴에서 고른 설정을 적용하고 신호등부터 레이스를 시작한다. 다른 트랙을 골랐으면 그 트랙으로 바꾼다:
   * 트랙 짓기(1초 안팎 멈춤)가 맨 화면에 보이지 않게 가림막을 먼저 다 덮어 그리고, 다음 프레임에 짓고 출발한다(updateTrackPreview).
   * 장면이나 출발할 차들의 실사 모델이 아직이면(느린 망에서 서둘러 출발) 덮은 채로 기다린다 — 달리는 눈앞에서 바뀌지 않게.
   */
  beginRace(setup: RaceSetup): void {
    const def = setup.trackId === undefined ? undefined : trackById(setup.trackId);
    if (this.mode === 'menu') {
      const swap = def !== undefined && def !== this.def;
      if (!swap) this.setConditions(setup.timeOfDay, setup.weather);
      this.gatherCast(setup);
      if (swap || !this.sceneUp || !this.castUp) {
        this.pendingRace = setup;
        if (swap) this.trackPreview.coverNow(def.id);
        else this.trackPreview.coverLoading();
        if (!this.reveal?.covered) this.curtain.set(1);
        return;
      }
    }
    this.launch(setup);
  }

  /** 이 판에 설 차들의 실사 모델을 기다리기 시작한다(이미 다 왔으면 기다리지 않는다). 메뉴 배경에만 서 있던 차는 세지 않는다. */
  private gatherCast(setup: RaceSetup): void {
    const spec = CARS.find((c) => c.id === setup.carId);
    const lineup = setup.kind === 'challenge' || !spec ? [] : rivalLineup(spec, setup.opponents, this.seeds.lineup);
    this.castWait = undefined;
    if (spec === CARS[this.carIndex]) this.reviveCar();
    const mine = this.carSwap.busy;
    this.castUp = !mine && this.rivals.has(lineup, this.devModel);
    if (this.castUp) return;
    const wait = (this.castWait = settleWithin(() => Promise.all([mine ? this.carSwap.done : undefined, this.rivals.gather(lineup, this.devModel)]), SCENE_WAIT_MS));
    void wait.then(() => {
      if (this.castWait === wait) this.castUp = true;
    });
  }

  /** 끝내 받지 못해 임시 차로 서 있는 내 차를 한 번 더 받아 본다. 그래도 안 되면 그 차는 더 묻지 않는다: 출발할 때마다 늦어지지 않게(개발 확인용 모델은 받아 두지 않은 것이라 묻지 않는다). */
  private reviveCar(): void {
    const key = this.carKey();
    if (!key || this.devModel || this.carModelKey || this.carSwap.busy || key === this.lostCar || navigator.onLine === false) return;
    this.lostCar = key;
    this.showCarModel(CARS[this.carIndex]!, true);
  }

  private launch(setup: RaceSetup): void {
    // 첫 화면이 다 밝아지기 전에 출발하면 기다리지 않고 연다(시네마틱이 이어진다).
    this.reveal?.hurry();
    this.applyRace(setup);
  }

  /**
   * 트랙 미리보기·출발 가림막 한 프레임: 가림막이 다 덮인 프레임에 트랙을 바꾸고(출발을 미뤄 뒀으면 그 설정으로 출발),
   * 이 프레임부터 새 트랙을 가림막 아래에서 그린다. 메뉴·주행 어느 쪽이든 돈다(출발 뒤에도 가림막이 걷혀야 한다).
   */
  private updateTrackPreview(dt: number): void {
    const race = this.pendingRace;
    // 새 서킷과 그 셰이더, 이어서 고른 시간대·날씨, 출발할 차들까지 자리 잡은 뒤에 걷는다.
    const tp = this.trackPreview.update(dt, this.sceneUp && !this.compiling && !this.preview.pending && (!race || this.castUp), !loadsPending());
    if (tp.swap !== undefined) {
      if (race) {
        this.preview.cancel();
        this.time = race.timeOfDay;
        this.weather = race.weather;
        this.switchTrack(trackById(tp.swap)!);
      } else this.setTrack(tp.swap);
    }
    // 덮기 시작했으면 곧 바꿀 서킷의 큰 자료를 받기 시작한다: 장면을 짓기 시작하면 이 스레드가 막혀 워커가 켜지지도 못한다. 마음을 바꿨으면 끊는다.
    const { aim } = this.trackPreview;
    if (aim !== undefined) this.headStart(trackById(aim)!);
    else if (this.ahead) {
      this.ahead.files?.stop();
      this.ahead = undefined;
    }
    // 땅과 산이 다 선 뒤에 출발한다: 덮인 채로 시네마틱과 신호등이 흘러가지 않게.
    if (race && this.sceneUp && !this.compiling && this.castUp && !this.trackPreview.changing) {
      this.pendingRace = undefined;
      this.launch(race);
    }
    // 첫 화면이 열리기 전이면 장면은 이미 가려져 있다. 가림막까지 내리면 그 위의 로딩 사진이 어두워졌다 다시 밝아진다
    this.dip.update(dt);
    this.covered = Math.max(tp.opacity, this.dip.level);
    this.curtain.set(this.reveal?.pending ? 0 : this.covered, this.dip.busy);
    this.curtain.setLoading(this.trackPreview.loading);
    this.tellLoading();
  }

  /**
   * 친구 방의 판을 시작한다(방의 출발 소식 — 내가 달리는 판이어야 한다). 메뉴 배경에서든 앞 판에서든 바로 신호등으로 이어진다:
   * 트랙 · 시간대 · 날씨 · 차가 대기실에서 이미 맞춰져 있으면 아무것도 다시 짓지 않는다. 떠날 때는 showMenu.
   */
  startRoom(race: RaceView, client: RoomSessionDeps['client']): void {
    this.applyRace(this.roomRace(race, client), { race, client });
  }

  private roomRace(race: RaceView, client: RoomSessionDeps['client']): RaceSetup {
    const { you, room } = client.state();
    const mine = race.runners.find((r) => r.id === you);
    if (!room || !mine) throw new Error('이 판을 달리는 사람이 아니다');
    return roomSetup(room.config, mine, race.ai.length);
  }

  /**
   * 방이 출발했다(startRoom을 화면으로 잇는다): 대기실의 카메라가 끊기지 않고 내 차 뒤로 돌아 들어가 신호등으로 이어진다.
   * 그럴 수 없으면(raceStart.ts turnsIn) 짧게 어두워진 사이에 바꾼다. entered = 판에 들어선 순간.
   */
  enterRoom(race: RaceView, client: RoomSessionDeps['client'], entered?: () => void): void {
    this.reveal?.hurry();
    const setup = this.roomRace(race, client), at = this.mode === 'menu' ? this.lobby?.departure(race) : undefined;
    const same = setup.trackId === this.def.id && setup.carId === CARS[this.carIndex]!.id;
    const turns = same && at && turnsIn({ ...at, hood: this.cameraMode === 'hood', still: this.still.matches, leadMs: race.goAt - client.time.now() });
    if (turns && this.presence !== 'hidden') {
      this.turnInto(setup, { race, client });
      return entered?.();
    }
    this.lobby?.leaveSoon();
    this.dipTo(() => {
      this.startRoom(race, client);
      entered?.();
    });
  }

  /** 방의 판에서 나간다: 짧게 어두워진 사이에 change(메뉴로)를 한다. */
  leaveRoom(change: () => void): void {
    const { roomRun: room, roomEnd: end } = this;
    this.quitting = room !== undefined && !end?.card && !end?.board;
    room?.stop();
    this.dipTo(change);
  }

  /** 장면을 짧게 어둡게 하고 가장 어두운 순간에 바꾼 뒤, 새 장면이 매끄러워지면 밝힌다. 보이지 않는 장면이면 바로 바꾼다. */
  private dipTo(change: () => void): void {
    if (this.presence === 'hidden' || this.reveal?.covered) return change();
    let smooth = 0, last = Infinity;
    const until = (): boolean => {
      if (this.frameAt - last < SMOOTH_MS) smooth++;
      last = this.frameAt;
      return smooth >= 2 && this.sceneUp;
    };
    this.dip.run(change, { until, atMost: 1 });
  }

  private turnInto(setup: RaceSetup, room: RoomStart): void {
    const lobby = this.lobby!, { q } = this.vehicle, t = this.track;
    const { position, look, fov, roll } = this.camPose, light = lobby.myLight ?? 1;
    const right = t.wallRight[((Math.round(q.s / t.spacing) % t.count) + t.count) % t.count]! + q.lateral - STAGE.wallGap;
    const path = new StartTurn({ position: { ...position }, look: { ...look }, fov, roll }, this.showCar, lobby.cars.around, right);
    this.applyRace(setup, room, { path, light, standing: lobby.depart(), leadMs: () => room.race.goAt - room.client.time.now(), t: 0 });
  }

  /** 카메라가 도는 동안은 레이스 키를 듣지 않는다(누르고 있는 주행 키는 신호에 살아 있다). */
  private get turning(): boolean {
    return this.turn !== undefined && this.turn.t < TURN_S;
  }

  /** 대기실에서 판으로 간 만큼(0~1). 돌지 않으면 1. */
  private get turned(): number {
    return this.turn ? smoothstep(0, TURN_S, this.turn.t) : 1;
  }

  /**
   * 도는 시간은 방 시계로 센다: 화면이 멎거나 창을 가린 만큼 늦게 돌면, 신호가 켜지고도 계기판과 키 없이 돈다.
   * 신호까지 TURN_LEAD_MS도 안 남은 첫 화면이면 그때부터 돌던 것으로 친다. late = 이 화면이 늦게 그려지는 만큼(ms).
   */
  private passTurn(dt: number, late: number): void {
    const { turn } = this;
    if (!turn) return;
    const was = turn.t, lead = turn.leadMs() + late;
    turn.from ??= Math.max(lead, TURN_LEAD_MS);
    turn.t = Math.max(was + dt, (turn.from - lead) / 1000);
    if (was < HUD_IN && turn.t >= HUD_IN) this.hud.setVisible(true);
  }

  /** 도는 카메라: 방금 놓은 달릴 때의 카메라가 닿을 곳이다. */
  private turnCamera(): void {
    const { turn } = this;
    if (!turn || !this.turning) return;
    this.placeCamera(turn.path.pose(turn.t / TURN_S, this.cameraPose(this.chasePose), this.turnPose));
    const focus = this.stageFocus;
    this.pipeline.setFocus(focus.start, focus.range, focus.strength * (1 - smoothstep(0, TURN_S * 0.6, turn.t)));
  }

  /** 떠나는 대기실: 친구들의 차를 한꺼번에 달릴 차에 넘긴다(roomRivals.update 뒤에). 모두 넘기면 치운다. */
  private turnLobby(dt: number): void {
    const { turn, lobby } = this;
    if (!turn || !lobby) return;
    const mine = { model: this.carView.model, spec: CARS[this.carIndex]! };
    lobby.departFrame(dt, mine, this.turned, (id) => this.roomRivals.covered(id));
    lobby.label(this.camera, this.viewport.w, this.viewport.h, mine, Math.min(1, turn.t / TAG_FADE));
    if (!this.turning && (this.session.phase !== 'countdown' || [...turn.standing].every((id) => this.roomRivals.covered(id)))) this.endTurn();
  }

  /** 도는 것을 지금 끝낸다(창을 떠나 있다 돌아왔다 · 판을 떠난다). */
  private endTurn(): void {
    if (!this.turn) return;
    if (this.turning) this.hud.setVisible(true);
    this.turn = undefined;
    this.roomRivals.settle();
    this.leaveStage();
  }

  /** 친구 방의 판(달리는 사람 · 순위 · 내 기록 · 그만두기). 방 판이 아니면 undefined. */
  get room(): RoomSession | undefined {
    return this.roomRun;
  }

  /**
   * 고른 설정(트랙·시간대·날씨·차·랩·상대)을 적용하고 메뉴를 떠나 시네마틱부터 시작한다.
   * 기록 도전이면 상대 0대·한 바퀴, 시네마틱 없이 신호등부터. room = 친구 방의 판(있으면 랩 · 상대 · 출발 자리를 방이 정한다), turn = 대기실에서 돌아 들어간다.
   */
  private applyRace(setup: RaceSetup, room?: RoomStart, turn?: Game['turn']): void {
    this.endTurn();
    this.pendingRace = undefined; // 기다리던 출발이 이 판 도중에 끼어들지 않게
    const challenge = setup.kind === 'challenge';
    this.laps = challenge ? 1 : setup.laps;
    this.rivalCount = challenge ? 0 : setup.opponents;
    this.hudState.totalLaps = this.laps;
    const def = setup.trackId === undefined ? undefined : trackById(setup.trackId);
    if (def && def !== this.def) {
      // 트랙을 바꾸면 어차피 반사맵을 다시 구우므로, 시간대·날씨를 먼저 정해 두고 한 번만 적용한다.
      this.preview.cancel();
      this.time = setup.timeOfDay;
      this.weather = setup.weather;
      this.switchTrack(def);
    } else this.setConditions(setup.timeOfDay, setup.weather);
    const i = CARS.findIndex((c) => c.id === setup.carId);
    if (i >= 0 && (i !== this.carIndex || setup.paint !== this.paint)) {
      this.carIndex = i;
      this.paint = setup.paint;
      this.spawnCar(CARS[i]!);
    }
    this.leaveMenu(turn);
    this.trackPreview.land();
    this.compiling = undefined; // 판이 시작됐으면 셰이더를 더 기다리지 않는다(친구 방): 아직 다 덮여 있을 때 그려, 굳더라도 그 아래에서
    this.gridRefresh.cancel();
    this.setKind(room ? 'room' : challenge ? 'challenge' : 'race');
    if (room) this.startRoomRace(room);
    else this.startRace();
    // 메뉴에서 출발: 레이스는 출발 전 시네마틱부터(기록 도전은 연출 옵션이 시네마틱을 끈다).
    this.beginShow(!challenge);
    if (turn) this.hud.setVisible(false); // 다 돌 때쯤 떠오른다(passTurn)
  }

  /** 같은 설정으로 다시 시작(결과 화면·일시정지에서): 시네마틱 없이 바로 카운트다운. 기록 도전은 ⌫와 같은 길. 친구 방의 판은 방이 연다. */
  restartRace(): void {
    if (this.kind === 'room') return;
    this.leaveMenu();
    if (this.kind === 'challenge') {
      this.retryChallenge();
      return;
    }
    this.startRace();
    this.beginShow(false);
  }

  /** 메뉴 배경에서 주행으로: 메뉴 전용 자원(피사계 심도 패스·버퍼, 미리 받아 둔 하늘 사진)을 끄고 내놓는다. */
  private leaveMenu(turn?: Game['turn']): void {
    this.mode = 'race';
    this.hold(false);
    this.turn = turn;
    if (!turn) this.leaveStage();
    // 메뉴에서 누른 Enter·⌫가 첫 주행 프레임에 안내 카드 닫기·다시 시작으로 새지 않게 쌓인 눌림을 지운다.
    // KeyboardInput의 keydown 리스너가 Menu 것보다 먼저 등록돼 있어야 한다(App.ts: 키 기록 → 메뉴 처리 → 여기서 지움).
    this.keyboard.clearPresses();
    // 기다리던 트랙 미리보기는 버린다(출발은 고른 트랙으로 이미 바꿨다, beginRace). 덮인 가림막은 평소처럼 걷힌다.
    this.trackPreview.drop();
  }

  /** 메뉴 배경의 것을 치운다: 대기실의 장면 · 초점 · 미리 받아 둔 다른 하늘 사진(지금 것만 남긴다). 대기실에서 돌아 들어갈 때는 다 돈 뒤에. */
  private leaveStage(): void {
    this.lobby?.leaveNow();
    this.lobbyVeil?.set(0);
    this.carView.drl = 1;
    this.pipeline.clearFocus();
    this.env.releaseSkies();
    this.trackScene.release();
  }

  get inMenu(): boolean {
    return this.mode === 'menu';
  }

  /** 내 곁의 차(바람 · 스침)와 드리프트 점수. 친구 방에서는 그 판이 틱마다 잰다. */
  private get near(): Pick<CarPack, 'slip' | 'lead' | 'nearMisses'> {
    return this.roomRun?.near ?? this.racePack;
  }

  /** 곁의 차 번호로 상대를 찾는다: AI가 앞이고, 부딪히는 방이면 친구가 그 뒤다(RoomNear.cars). */
  private rivalAt(i: number): { name: string; root: Object3D; yaw: number; halfLength: number } | undefined {
    const ai = this.rivals.list[i];
    if (ai) return { name: shortName(ai.driver), root: ai.view.model.root, yaw: ai.vehicle.yaw, halfLength: ai.vehicle.params.halfLength };
    const { roomRun: room } = this, runner = room?.near.cars[i], car = this.roomRivals.cars.find((c) => c.runner === runner);
    return room && car?.solid ? { name: room.runners[runner!]!.nick, root: car.solid.model.root, yaw: car.pose.yaw, halfLength: car.spec.dims.length / 2 } : undefined;
  }

  /** 부스트 보너스. 친구 방에서는 조작 장부에 적어야 모두의 화면에서 내 차가 같다. */
  private reward(nitro: number): void {
    const { roomRun: room, vehicle: v } = this;
    if (room) room.boost(nitro);
    else v.nitro = Math.min(1, v.nitro + nitro);
  }

  private get drift(): DriftScore {
    return this.roomRun?.drift ?? this.raceDrift;
  }

  /**
   * 지금(또는 방금 끝난) 판의 종류. 메뉴 배경으로 돌아가면 레이스(showMenu). 메뉴 결과 화면의 키가 이것을 따른다.
   * 메뉴가 준비하는 종류에 친구 방은 없어 방 판도 레이스라 답한다 — 방 판인지는 room으로 가른다.
   */
  get raceKind(): RaceKind {
    return this.kind === 'room' ? 'race' : this.kind;
  }

  /** 레이스 중이고 아직 끝나지 않았는지(일시정지 가능). 친구 방에서 멈춘 사람(RoomSession.status)도 끝난 것이다. */
  get racing(): boolean {
    return !this.halted && this.mode === 'race' && this.session.phase !== 'finished' && this.roomRun?.status !== 'stopped';
  }

  /** 출발 신호 뒤 달리는 중인지(멈춰 둔 것 포함): 지금 떠나면 잃을 진행이 있다. */
  get underway(): boolean {
    return this.racing && this.session.phase === 'racing';
  }

  /** 멈춤을 바꾸는 곳은 여기뿐이다: 소리도 함께 멈추고 잇는다(따로 두면 멈춘 레이스에서 소리가 나거나, 다시 달리는데 조용하다). */
  private hold(paused: boolean): void {
    this.paused = paused;
    if (paused) this.audio?.suspend();
    else this.audio?.resume();
  }

  /** 멈추고 잇는다. 친구 방은 멈출 수 없다(친구들은 계속 달린다). */
  setPaused(p: boolean): void {
    if (this.kind === 'room') return;
    this.hold(p);
    if (p) {
      // 일시정지 화면이 조작 안내 전체를 보여 주므로 HUD 쪽 한 줄은 숨긴다(다시 달리면 원래 규칙대로). 안내 카드도 그 아래 숨긴다.
      this.hint.setVisible(false);
      this.hud.hideChallengeIntro();
      return;
    }
    // 일시정지 화면에서 누른 Enter·⌫가 첫 프레임에 새지 않게(leaveMenu와 같은 까닭, 리스너 순서는 App.ts).
    this.keyboard.clearPresses();
    // 안내 카드로 신호등을 붙잡고 있던 판이면 카드를 다시 띄운다.
    if (this.introHold) this.hud.showChallengeIntro(retryKeyLabel(), this.closeIntro);
  }

  /** 메뉴 배경: 물리는 멈추고, 지금 메뉴 화면의 구도(menuStage.ts)로 출발 그리드의 차를 비춘다. draw = 거짓이면 그리기만 건너뛴다. */
  private menuFrame(dt: number, draw = true): void {
    // 서킷이 바뀌기를 기다리는 중이면 그때 함께 바꾼다(switchTrack).
    const next = this.trackPreview.changing ? undefined : this.preview.update(dt);
    if (next) this.setConditions(next.time, next.weather);
    if (this.gridRefresh.update(dt) !== undefined) void this.refreshGrid();
    // 차를 먼저 제자리에 놓는다: 방금 바꾼 모델은 아직 원점에 있어, 그 위치로 구도를 잡으면 한 프레임 엉뚱한 곳을 비춘다.
    const lights = this.conditions.headlights ? 1 : 0;
    const { lobby } = this;
    const mine = { model: this.carView.model, spec: CARS[this.carIndex]! };
    this.carView.headlights = lobby?.myLight ?? lights;
    this.carView.drl = lobby?.myLight ?? 1;
    this.carView.update(this.vehicle, this.prev, 1);
    lobby?.frame(dt, mine);
    const root = this.carView.model.root;
    const cam = this.camera;
    const car = this.showCar;
    car.x = root.position.x;
    car.y = root.position.y;
    car.z = root.position.z;
    car.yaw = this.vehicle.yaw;
    const pose = this.stage.update(dt, cam.aspect);
    const p = stageToWorld(pose, this.stage.stageCar, car, this.camPose);
    if (pose.spin !== 0) {
      const { x, z } = turnedOrigin(car, pose.spin, this.stage.stageCar.centerAhead);
      root.position.set(x, car.y, z);
      root.rotateY(pose.spin);
    }
    this.stageFresh = false;
    // 얕은 피사계 심도: 차 전체는 또렷하게, 그 뒤 배경(벽·간판·관중)만 부드럽게. 레이스로 넘어가면 끈다(leaveMenu).
    const focus = this.stage.focus(this.stageFocus);
    this.pipeline.setFocus(focus.start, focus.range, focus.strength);
    // 미리 디코드해 둔 하늘 사진을 프레임마다 띠 하나씩 올린다(화면 전환·미리보기 적용 중에는 쉰다).
    const idle = !this.stage.moving && !this.preview.pending;
    const uploaded = this.env.warmSkies(dt, idle);
    // 반투명한 차 되살리기도 쉬는 프레임에만, 첫 화면이 다 열린 뒤에(그 전에는 플레이어 차·하늘을 받고 화면 주기를 잰다). 보이는 날씨의 노면부터.
    // 하늘 띠를 올린 프레임·조건 미리보기를 적용한 프레임(반사맵 굽기)엔 쉰다(무거운 일은 한 프레임에 하나). 고른 상대가 먼저 — 상대를 되살린
    // 프레임엔 내 칸 최고를 쉰다.
    const quiet = idle && !uploaded && next === undefined && !this.reveal;
    const worked = quiet && this.rival.frame(MENU_BUDGET_MS);
    // 건물 창 안쪽의 방 그림은 CPU로 1~2초 그린다: 건물이 없는 서킷(알프스)에서 도심으로 넘어간 뒤에 그리기 시작하면 열린 화면의 창문이
    // 뒤늦게 바뀐다 → 한가할 때 미리 그려 둔다(한 번뿐이다. 메뉴 성능을 재는 동안은 미룬다).
    if (quiet && !this.period && this.perf?.probe.complete !== false) void roomAtlas();
    const ghosts = this.ghosts?.();
    if (ghosts) this.rebuilds.menuFrame(quiet && !worked, ghosts, surfaceOf(this.weather));
    if (lobby?.joined) {
      const still = quiet && !worked && lobby.cars.settled;
      this.roomTune.frame(dt, still);
      this.warmRace(still || lobby.shade === 1);
    }
    cam.position.set(p.position.x, p.position.y, p.position.z);
    cam.lookAt(p.look.x, p.look.y, p.look.z);
    cam.fov = p.fov;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.rivals.updateViews(1, lights, cam.position);
    this.hideStageRivals(car);
    if (lobby) {
      this.stageProbeCars.push(...lobby.cars.reflected);
      lobby.label(cam, this.viewport.w, this.viewport.h, mine, this.veiled);
      this.lobbyVeil!.set(lobby.shade);
    }
    this.env.update(dt, root.position, cam);
    this.lampLights.update(root.position.x, root.position.z, this.conditions.streetLights);
    this.precipitation.update(dt, cam, root.position.y, root.position.x, root.position.z);
    // 전조등 불빛도 그리드의 차를 따라온다(직전 레이스가 끝난 자리에 남지 않게). 메뉴에서는 노면 빛을 끈다(STAGE.roadLight).
    this.headRig.position.copy(root.position);
    this.headRig.quaternion.copy(root.quaternion);
    for (const l of this.headLights) l.intensity = lights ? STAGE.roadLight : 0;
    // 레이스에서 남은 효과를 걷는다: 공중에 멈춘 연기·물보라는 흘려보내고, 바람 줄무늬·슬립스트림 터널은 끈다.
    this.fx.settle(dt);
    this.air.update(dt, cam, 0);
    this.updateSlipFx(dt);
    // 속도 효과도 끈다(화면 전환 때 카메라가 빠르게 돌아도 번지지 않게).
    const fx = this.pipeline.speed;
    if (fx) fx.strength = fx.aberration = fx.lines = 0;
    const blur = this.pipeline.motionBlur;
    if (blur) blur.strength = 0;
    this.pipeline.finish.speedVignette = 0;
    this.pipeline.finish.speedDesaturate = 0;
    this.pipeline.finish.setFlash(0, 0, 0);
    this.applyCarEnvironment();
    // 화면 주기를 재는 빈 프레임(첫 화면 가림막 아래)은 그리지 않는다(samplePeriod).
    if (!draw) return;
    this.drawScene(dt, this.stageProbeCars);
  }

  /**
   * 성능 재기 한 프레임: 직전 rAF 간격(플레이어가 보는 프레임 간격)을 표본에 넣을지 정한다(dt는 0.1초로 잘려 쓰지 않는다).
   * 측정 스크립트용으로 __apex.perf에 적는다.
   */
  private perfTick(interval: number): void {
    const p = this.perf;
    if (!p) return;
    p.probe.tick(interval, this.perfQuiet());
    const g = window as unknown as { __apex?: { calls: number; triangles: number; frames: number; perf?: PerfReading } };
    g.__apex ??= { calls: 0, triangles: 0, frames: 0 };
    g.__apex.perf = this.perfReading();
  }

  /**
   * 재도 되는 메뉴 프레임: 첫 화면 열기·차 바꾸기·화면 전환·조건·트랙·그리드 미리보기·하늘 사진 미리 받기·상대 차 원본 받기·반투명한 차(내 것 · 고른 상대) 되살리기 중이
   * 아니고, 하늘이 자리 잡았고, 해상도 자동 조절이 올려 보는 중이 아니고, 탭이 보인다(단계를 바꾼 직후는 표본기가 warmup으로 거른다).
   */
  private perfQuiet(): boolean {
    return !this.loading && !this.drs.testing && !this.reveal && !this.stage.moving && !this.trackPreview.busy && document.visibilityState === 'visible';
  }

  /** 받아 온 것(차 · 하늘 · 서킷 · 기록)을 짓고 올리는 중이다: 프레임이 튀어도 PC가 느린 것이 아니다(메뉴 성능 재기와 해상도 자동 조절이 가려 본다). */
  private get loading(): boolean {
    return (
      this.env.warmingSkies ||
      this.rebuilds.busy ||
      this.rival.busy ||
      !this.env.skySettled ||
      this.rivals.loadingTemplates > 0 ||
      this.carSwap.busy ||
      this.preview.pending ||
      !this.sceneUp ||
      this.gridRefresh.pending ||
      (this.lobby?.cars.busy ?? false)
    );
  }

  /**
   * 메뉴 배경: 카메라가 다니는 자리(열린 쪽 옆줄의 바로 앞뒤 칸)와 구도 가장자리에 걸리는 자리(같은 줄 바로 뒤)에 선 AI 차를 숨긴다.
   * 상대 차를 세우지 않는 화면(기록 도전 설정 — stageShowsRivals, 거기서 넘어간 품질 안내도)이면 모두 숨긴다.
   * 실사 모델을 아직 받는 중인 차가 있어도 모두 숨겼다가 다 오면 함께 세운다(직접 만든 차가 보이는 앞에서 하나씩 바뀌지 않게).
   * 앞쪽 그리드는 남아 뒤에서 보는 숏의 배경이 된다(규칙은 menuStage.ts inCameraZone).
   * 실사 모델이 도착하면 차 뿌리가 바뀌므로 매 프레임 맞춘다. 레이스를 시작하면 AI 차를 새로 세우므로 되돌릴 것은 없다.
   */
  private hideStageRivals(car: CarPose): void {
    const fx = Math.sin(car.yaw);
    const fz = Math.cos(car.yaw);
    const shown = this.stageProbeCars;
    shown.length = 0;
    const list = this.rivals.list;
    const rivals = this.stageRivals && !this.rivals.arriving;
    for (let i = 0; i < list.length; i++) {
      const at = list[i]!.view.model.root;
      const dx = at.position.x - car.x;
      const dz = at.position.z - car.z;
      // 왼쪽 = (fz, −fx)
      at.visible = rivals && !inCameraZone(this.stageRoom, dx * fx + dz * fz, dx * fz - dz * fx);
      if (at.visible) shown.push(this.probeCars[i]!);
    }
  }

  /**
   * 차 모델의 셰이더(가려 둔 가까운 버전 포함)를 뒤에서 미리 컴파일한다: 장면에 끼우거나 처음 보일 때 멈칫하지 않게.
   * 실제로 그리는 곳(합성기 입력 버퍼: 선형 HDR)을 묶고 컴파일해야 한다 — 셰이더는 출력 색 공간별로 따로라,
   * 화면 버퍼 상태로 컴파일하면 쓰이지 않는 변형만 만들고 처음 그릴 때 다시(동기로) 컴파일한다.
   * 다 되면(또는 너무 오래 걸리면) 끝나는 약속을 돌려준다.
   * 게임이 사는 동안 상대 차들이 쥐고 있는 함수다: loadTrack 안에서 만들면 그 함수의 변수인 맨 처음 장면까지 함께 붙든다.
   */
  private readonly warm = (model: CarModel): Promise<void> => {
    model.setEnvironment(this.probe.texture, this.scene.environmentIntensity);
    return this.precompile(model.root);
  };

  /** root 아래 셰이더를 합성기 입력 버퍼를 묶은 채 뒤에서 컴파일한다(warm 참고). 다 되거나 너무 오래 걸리면(ms) 끝난다. */
  private precompile(root: Object3D, ms = WARM_TIMEOUT_MS): Promise<void> {
    const r = this.renderer;
    return settleWithin(() => {
      const target = r.getRenderTarget();
      r.setRenderTarget(this.pipeline.composer.inputBuffer);
      try {
        return r.compileAsync(root, this.camera, this.scene);
      } finally {
        r.setRenderTarget(target);
      }
    }, ms);
  }

  /** 대기실에서, 달리며 처음 그릴 것의 셰이더를 짓고 한 번 써 둔다. 쓰는 프레임은 멈출 수 있어 어둡거나 아무것도 움직이지 않을 때(still)만. */
  private warmRace(still: boolean): void {
    if (this.raceShaders === 'none') {
      this.raceShaders = 'building';
      this.friendShaders ??= ghostShaders();
      void Promise.all([this.precompile(this.scene), this.precompile(this.friendShaders)]).then(() => {
        if (this.raceShaders === 'building') this.raceShaders = 'built';
      });
    } else if (this.raceShaders === 'built' && still) this.firstUse.run(this.renderer.info.programs!);
  }

  /**
   * 차 재질에 반사맵을 준다: 프로브의 것(품질 낮음에서는 없다 → 장면 기본 반사맵). 아직 그리지 않은 프로브라도 처음부터 이것을 준다 — 셰이더는
   * 반사맵의 크기마다 따로라, 장면 반사맵으로 지어 두면 그 차가 화면에 드는 순간 다시 짓느라 멈춘다.
   */
  private applyCarEnvironment(): void {
    const map = this.probe.texture;
    const k = this.scene.environmentIntensity;
    this.carView.model.setEnvironment(map, k);
    for (const r of this.rivals.list) r.view.model.setEnvironment(map, k);
    this.roomRivals.setEnvironment(map, k);
    this.lobby?.setEnvironment(map, k);
  }

  /** 본 렌더 뒤: 반사 프로브 면 갱신(다음 프레임 차 반사에 쓰인다). 그리기 수는 이번 프레임 통계에 잡힌다. */
  private updateProbe(cars: readonly ProbeCar[] = this.probeCars): void {
    this.probe.update(this.carView.model.root.position, {
      s: this.vehicle.q.s,
      sunDir: this.env.sunDir,
      cars,
      carLights: this.conditions.headlights ? 1 : 0,
    });
  }

  /**
   * 장면을 그리고 반사 프로브를 갱신한다. 차에 비치는 하늘(프로브)과 젖은 길의 반사는 앞 프레임에 그린 것을 읽는다 → 시간대·날씨나 배경이
   * 방금 바뀐 프레임(relit)에는 보이지 않게 한 번 먼저 그린다. 안 그러면 바뀌기 전 하늘이 차에, 마른 길이 빗속에 한 프레임 남는다.
   * 장면이 다 덮여 있으면(첫 화면 · 서킷 바꾸기) 걷기 전에 몇 프레임을 더 그리므로 한 번으로 둔다 — 느린 PC의 첫 프레임이 두 배로 걸리지 않게.
   * 덮인 채로 셰이더를 만드는 동안에는 그리지 않는다(compileHidden).
   * 해상도 자동 조절이 한 장 값을 물으면(「낮음」에서 1배 밑으로 내려가기 전에만, 몇 장) GPU가 다 그릴 때까지 기다려 재 준다.
   */
  private drawScene(dt: number, cars?: readonly ProbeCar[]): void {
    if (this.compiling && this.sceneHidden) return;
    const { drs, pipeline } = this;
    if (this.relit && this.drawn && !this.sceneHidden) {
      pipeline.render(0);
      this.updateProbe(cars);
    }
    this.relit = false;
    this.drawn = true;
    const asked = drs.asking ? performance.now() : undefined;
    pipeline.render(dt);
    if (asked !== undefined) {
      this.awaitGpu();
      drs.cost(performance.now() - asked);
    }
    this.updateProbe(cars);
  }

  /** GPU가 앞의 것을 다 그릴 때까지 기다린다(화면의 한 점을 읽는다). */
  private awaitGpu(): void {
    const gl = this.renderer.getContext();
    this.renderer.setRenderTarget(null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.onePixel);
  }

  start(): void {
    // 개발 서버에서만: 확인 스크립트가 장면을 꾸밀 수 있게(배포 빌드에서는 빠진다).
    if (import.meta.env.DEV) (window as unknown as { __apexGame?: Game }).__apexGame = this;
    // 개발 키(개발 서버에서만 듣는다): F4 튜닝 패널, 1~7 시간대·날씨. [ ]·T는 handleKeys에서.
    if (import.meta.env.DEV) {
      window.addEventListener('keydown', (e) => {
        if (e.repeat) return;
        if (e.code !== 'F4') {
          // 튜닝 패널의 숫자 칸에 친 1~7은 글자다.
          if (this.devKeys && !isTyping(e)) this.onConditionKey(e.code);
          return;
        }
        e.preventDefault();
        if (this.closeTuning) {
          // 열어 둔 패널은 언제든 닫을 수 있다.
          this.closeTuning();
          this.closeTuning = undefined;
        } else if (this.devKeys) {
          void openTuningPanel({ params: () => this.vehicle.params, steering: DEFAULT_STEERING, chase: this.chaseConfig }).then((close) => (this.closeTuning = close));
        }
      });
    }
    const unlock = (): void => this.enableAudio();
    window.addEventListener('keydown', unlock);
    window.addEventListener('pointerdown', unlock);
    // 첫 프레임 전에 장면 전체 셰이더를 뒤에서(브라우저가 되면 병렬로) 컴파일하고, 다 되면(실패·WARM_TIMEOUT_MS도 — settleWithin) 그리기 고리를 돌린다:
    // 첫 프레임이 셰이더 링크를 동기로 기다리지 않고(1× 약 170ms), 그사이 주 스레드는 차 모델 받기·풀기를 한다 — 장면이 0.14~0.33초 일찍 밝아진다.
    // 컴파일은 다음 프레임에 시작한다: 곧바로 시작하면 CPU 4배·캐시 있음에서 타이틀이 0.2초 늦게 섰다(측정 — 1×에서는 차이 없음,
    // docs/plans/2026-12-20-boot-loading-screen.md 「3차」). 광원 수·재질은 이미 고정이라 이 컴파일이 그대로 쓰인다(셰이더 재컴파일 방지).
    requestAnimationFrame(() => {
      this.applyCarEnvironment();
      void this.precompile(this.scene).then(async () => {
        // 메뉴 없이 바로 달리면 첫 프레임부터 레이스다: 늦게 받는 땅과 산을 로딩 화면 아래에서 기다린다(메뉴는 첫 화면 열기가 기다린다).
        while (this.mode === 'race' && !this.sceneUp) await this.sceneWait;
        if (this.halted) return;
        this.firstUse.run(this.renderer.info.programs!); // 아직 그린 것이 없어 기다림이 없다
        this.drawing = true;
        this.introStamp = performance.now();
        this.renderer.setAnimationLoop((time) => this.frame(time));
      });
    });
    // 그리기 고리를 맡겼다는 표시(첫 프레임은 미리 컴파일 뒤 — 길어야 WARM_TIMEOUT_MS 늦다. 첫 프레임을 기다리려면 firstFrame).
    document.documentElement.dataset.ready = '1';
    // 성능 실험실(개발 서버·측정 빌드 `--mode perf`에서 주소에 lab·off가 있을 때만, 배포 빌드에서는 통째로 빠진다).
    if (import.meta.env.DEV || import.meta.env.MODE === 'perf') {
      const q = new URLSearchParams(location.search);
      if (q.has('lab') || q.has('off')) void import('./perfLab/perfLab').then((m) => m.attachPerfLab(this));
    }
  }

  /**
   * 그래픽 장치가 멈췄다(App이 안내를 띄운다): 레이스를 멈추고 더 그리지 않는다. 브라우저가 곧 되살려 주어도 잇지 않는다 — 하늘 사진처럼 올린 뒤 원본을 버린
   * 그림은 까맣게 남고, 거듭 멈추면 그때는 돌아오지 않는다. 친구 방의 판은 멈출 수 없어 창을 가린 때처럼 그리지 않고 잇는다.
   * 결승선을 지나 결과표를 기다리던 판은 지금 낸다(기록을 잃지 않게).
   */
  halt(): void {
    if (this.mode === 'race' && this.show.phase === 'finish') this.onShowEvent('results');
    this.halted = true;
    this.renderer.setAnimationLoop(null);
    this.setPaused(true);
    this.setPresence('hidden');
  }

  /** 그리기를 멈추고 그래픽 메모리를 모두 내놓는다(이 페이지를 떠났다 — 되돌아오면 새로 연다). */
  release(): void {
    this.renderer.setAnimationLoop(null);
    this.renderer.forceContextLoss();
  }

  /** 한 프레임. 첫 프레임이 끝나면(던져도) firstFrame을 푼다 — 바로 달리면 App이 그 뒤에 로딩 화면을 걷는다. 두 번째부터는 아무 일 없다. */
  private frame(time: number): void {
    try {
      this.drawFrame(time);
    } finally {
      this.firstFrameDone();
    }
  }

  private drawFrame(time: number): void {
    const late = clamp(performance.now() - time, 0, LATE_MAX_MS);
    this.frameAt = time;
    const interval = this.updateResolution(time);
    this.timer.update(time);
    const passed = Math.min(this.timer.getDelta(), 0.1), scaled = (): number => passed * (this.roomRun ? 1 : this.timeScale);
    this.updateReveal(scaled());
    this.updateTrackPreview(scaled());
    // 바로 위에서 어두운 사이에 방의 판이 시작됐거나 끝났을 수 있다: 그 뒤에 읽는다(먼저 읽으면 이 프레임이 신호 전의 차를 달리게 한다)
    const room = this.roomRun, real = scaled();
    if (this.mode === 'menu') {
      this.keyboard.endFrame();
      const draw = this.samplePeriod(time);
      this.perfTick(interval);
      this.menuFrame(real, draw);
      return;
    }
    if (this.paused) {
      // 멈춘 화면 그대로(물리·시간 정지)
      this.keyboard.endFrame();
      this.pipeline.render(0);
      return;
    }
    // 결승 슬로모션: 물리·세션·효과는 느리게(dt), 연출 카메라·화면·HUD는 실제 시간(real)으로.
    const dt = real * this.show.simScale;
    this.keyboard.readDriver(this.input);
    this.passTurn(real, late);
    if (this.turning) this.keyboard.clearPresses();
    if (room && this.askQuit(room)) return;
    this.handleKeys();

    const v = this.vehicle;
    // 기록 도전 묶음(레이스면 없음). 다시 시작은 handleKeys에서 같은 묶음을 reset한다.
    const c = this.kind === 'challenge' ? this.challenge : undefined;
    const env = { track: this.track, gripScale: this.conditions.grip, assists: this.assist.assists };
    this.frameHit.clear();
    /** 벽에 닿은 채 미끄러지는 속도(m/s, 0 = 안 닿음): 긁힘 소리·떨림. */
    let scrape = 0;
    this.impact = 0;
    const racing = this.session.canDrive;
    let wallHit = false;
    /** 벽 충돌 손맛(흔들림·충돌음·불꽃·긁힘): 레이스는 CarPack, 기록 도전은 SoloRun 틱의 결과로 같은 길을 탄다. */
    const onWall = (j: number, contact: Contact, me: Vehicle = v): void => {
      if (j > 0) wallHit = true;
      this.crash = Math.max(this.crash, j / v.params.mass);
      this.frameHit.wall(contact, me);
      scrape = Math.max(scrape, contact.slide);
      if (j > 0) {
        this.shake = Math.max(this.shake, Math.min(1.3, j / (v.params.mass * 5)));
        this.impact = Math.max(this.impact, j / (v.params.mass * 7));
      }
    };
    /** 차끼리 충돌은 내가 낀 것만 화면 흔들림·소리를 낸다. */
    const onPair = (imp: number, contact: Contact, me: Vehicle = v): void => {
      this.shake = Math.max(this.shake, Math.min(1.1, imp / (v.params.mass * 4)));
      this.impact = Math.max(this.impact, imp / (v.params.mass * 6));
      this.crash = Math.max(this.crash, imp / v.params.mass);
      this.frameHit.pick(contact, me);
    };
    // 기록 도전 틱 결과(SoloTick은 다음 틱이 덮어쓰므로 루프 안에서 모은다).
    let recovered = false;
    let soloBanked = 0;
    const land = (v: Vehicle): void => {
      if (v.landingImpact > 1) this.shake = Math.max(this.shake, Math.min(1, v.landingImpact / 5));
    };
    // 친구 방은 여기서 방 시계만큼 다 돈다. 그 밖에는 아래 고리가 돈다.
    const run = room?.update(this.input, {
      tick: (j, contact, me) => {
        onWall(j, contact, me);
        land(me);
      },
      gate: (p) => this.readLap(true, p),
      pair: onPair,
      drift: (e) => this.hud.driftEvent(e),
    }, late);
    /** 떠난다: 대개 화면이 어두워진 뒤다(그동안 다시 불러도 한 번이다). 벌써 떠났으면 true. */
    const quit = (): boolean => {
      this.onRoomQuit?.();
      return this.roomRun !== room;
    };
    if (run?.lost && quit()) return;
    const end = room && (this.roomEnd = (this.quitting ? undefined : roomFinish(room, this.roomEnd)) ?? this.roomEnd);
    if ((end?.over || (end?.canLeave && this.keyboard.wasPressed('confirm'))) && quit()) return;
    // 창을 떠나 있다 돌아온 첫 화면인가: 그사이를 방금 한꺼번에 따라잡았거나, 가린 동안 이미 이어 왔다.
    const { unseen } = this;
    const back = run !== undefined && (run.idle || unseen > 0);
    this.unseen = 0;
    const { steps, alpha } = run ? { steps: 0, alpha: run.alpha } : this.stepper.advance(dt);
    for (let i = 0; i < steps; i++) {
      this.savePrev();
      this.rivals.savePrev();
      if (racing) {
        if (this.cooldown) coolDown(v, this.track, this.input);
        else if (this.autoDriver) this.autoDriver.update(STEP, this.racePack.cars, this.input);
      }
      if (c) {
        // 기록 도전: 차 상태는 SoloRun.tick만 바꾼다(복귀·물리·벽·드리프트 점수·부스트 충전). 상대 차 없음.
        if (racing) {
          const r = c.tick(this.input);
          recovered ||= r.recovered;
          soloBanked += r.banked;
          if (r.driftEvent) this.hud.driftEvent(r.driftEvent);
          onWall(r.wall, c.run.contact);
        }
      } else onWall(this.racePack.tick(racing, this.input, env, this.rivals, onPair), this.racePack.wall);
      land(v);
      this.input.shiftUp = false;
      this.input.shiftDown = false;
    }
    this.keyboard.endFrame();
    // 기록 도전 트랙 복귀(틱 안에서 했다): 보간이 옛 자리에서 끌려오지 않게 하고, 그린 자리에 카메라를 붙인다(carView.update 뒤).
    if (recovered) this.savePrev();
    if (back) this.endTurn();
    // 대기실의 불빛(준비한 사람의 전조등 · 늘 켠 AI)에서 달릴 때의 불빛으로 서서히 넘어간다
    const lights = this.conditions.headlights ? 1 : 0, { turn, turned } = this;
    this.carView.headlights = turn ? lerp(turn.light, lights, turned) : lights;
    this.carView.drl = turn ? lerp(turn.light, 1, turned) : 1;
    this.carView.update(v, room?.prev ?? this.prev, alpha);
    if (back) this.skipAhead();
    if (recovered || run?.recovered || back) {
      this.chase.snap(this.cameraTarget());
      this.far.snap(this.cameraTarget());
    }
    if (room) this.roomRivals.place(alpha, lerp(1, lights, turned));
    const { solids } = this.roomRivals;
    this.rivals.updateViews(alpha, lerp(1, lights, turned), this.camera.position, room && solids);
    // 빗길·눈길: 앞서 달리는 상대 차들도 물보라·눈을 일으킨다(가까운 차만, 같은 프레임 입자 갱신에 들어가게 fx.update 앞).
    for (const cars of [this.rivals.list, solids]) for (const r of cars) if (r.view.model.root.visible) this.fx.spray(dt, r.vehicle, r.view.model);
    // 배기 사건(오버런 팡팡·변속·리미터): 소리와 배기구 불꽃이 같은 일정을 쓴다.
    const e0 = v.params.engine;
    const ef = this.exhaust.update(dt, { rpm: v.rpm, throttle: v.throttle, gear: v.gearbox.gear, redline: e0.redlineRpm, electric: e0.electric, limiter: v.limiter });
    const { x, z } = this.carView.model.root.position;
    this.fx.update(dt, v, this.carView.model, this.frameHit.on({ x, z, yaw: v.yaw }), v.q.height, ef.pops);

    let rumble = 0;
    let skid = 0;
    for (const w of v.wheels) {
      rumble = Math.max(rumble, SURFACES[w.surface].rumble);
      skid = Math.max(skid, w.skid);
    }
    this.engineVoice?.update(v.rpm, v.throttle, v.limiter, v.gearbox.shifting, dt);
    this.roadVoice?.update(v.airborne ? 0 : skid, v.airborne ? 0 : rumble, v.speed);
    this.feelAudio(ef, scrape, dt);
    this.shake = damp(this.shake, 0, 3.5, dt);
    const feel = this.feel.update(dt, v.speed, v.nitroActive);
    const target = this.cameraTarget();
    // 고속 바람 떨림(시속 150km부터) + 노면 진동 + 니트로 켜는 순간 반동
    target.shake = this.shake + rumble * Math.min(1, Math.abs(v.speed) / 25) * 0.6 + smoothstep(40, 80, Math.abs(v.speed)) * 0.22 + feel.shake;
    target.fovKick = feel.fov;
    // GO 펀치: 화각 킥·흔들림(카메라 밀림은 applyShowCamera에서).
    const punch = this.show.punch();
    target.fovKick += punch.fov * this.feel.comfort;
    target.shake += punch.shake;
    // 올려 변속 킥 + 벽을 긁는 동안의 떨림
    const kick = this.shiftKick.update(dt, ef.upshift);
    target.fovKick += kick.fov;
    target.shake += kick.shake + smoothstep(2, 18, scrape) * 0.35;
    this.chase.update(dt, target);
    this.far.update(dt, target);
    this.applyCamera(target);
    this.applyShowCamera(punch.push * this.feel.comfort);
    this.turnCamera();
    // 반투명한 차는 카메라 자리가 정해진 뒤(가까우면 흐려진다·이름표 투영).
    const ghostOnMap = c ? this.updateGhost(c, alpha, dt) : false;
    if (room) {
      const { x, z } = this.carView.model.root.position;
      this.roomRivals.update(alpha, { x, z, yaw: v.yaw }, this.camera.position, dt);
      this.turnLobby(real);
    }
    // 연출 카메라(시네마틱·결승 회전)에서는 추적 카메라용 속도 효과를 끈다.
    const calm = this.show.camera === null ? 1 : 0;
    this.updatePassBy(dt);
    this.air.update(dt, this.camera, feel.air * calm);
    this.updateSlipFx(dt);
    if (feel.boostStarted) this.audio?.boost();

    const root = this.carView.model.root;
    // 항공 첫 컷 동안은 카메라가 보는 곳(차에서 멀다)에 그림자·가로등 불빛·비를 맞춘다. 낮게 나는 컷의 그림자는 카메라 둘레에(가까운 덤불이 떠 보이지 않게).
    const aerial = this.show.camera === 'intro' && introShot(this.show.t, this.introAerial) === 'aerial';
    if (aerial) this.focus.set(this.camPose.look.x, this.camPose.look.y, this.camPose.look.z);
    else this.focus.copy(root.position);
    this.env.update(dt, aerial ? aerialShade(this.camPose, this.introAerial!, this.shadeFocus) : this.focus, this.camera);
    this.lampLights.update(this.focus.x, this.focus.z, this.conditions.streetLights);
    this.precipitation.update(dt, this.camera, this.focus.y, this.focus.x, this.focus.z);
    this.headRig.position.copy(root.position);
    this.headRig.quaternion.copy(root.quaternion);
    for (const l of this.headLights) l.intensity = lights ? lerp(STAGE.roadLight, this.conditions.headlightCd, turned) * wallDim(v.q, v.yaw) : 0;

    // 속도감: 방사형 블러·색수차·속도선·카메라 모션 블러·속도 비네트(세기 표는 speedFeel.ts).
    const fx = this.pipeline.speed;
    if (fx) {
      fx.strength = feel.radial * calm;
      fx.aberration = feel.aberration * calm;
      fx.lines = feel.lines * calm;
    }
    const blur = this.pipeline.motionBlur;
    if (blur) {
      blur.strength = feel.motionBlur * calm;
      this.blurBodies.length = 0;
      this.blurBodies.push(root);
      for (const { view: { model } } of this.rivals.list) if (model.root.visible) this.blurBodies.push(model.root);
      // 반투명한 차는 깊이를 써서(treatAsOpaque) 차와 같이 움직이게 해야 멈춘 세계로 번지지 않는다.
      const ghostRoot = c ? this.ghost?.root : undefined;
      if (ghostRoot?.visible) this.blurBodies.push(ghostRoot);
      this.roomRivals.blurInto(this.blurBodies);
      blur.setBodies(this.blurBodies);
    }
    this.pipeline.finish.speedVignette = feel.vignette * calm;
    this.pipeline.finish.speedDesaturate = feel.desaturate * calm;
    // 번개 + GO·결승 통과 순간의 짧은 번쩍임.
    const flash = (punch.flash + this.finishFlash) * this.feel.comfort;
    this.finishFlash = Math.max(0, this.finishFlash - real * 0.6);
    this.pipeline.finish.setFlash(this.env.flash * 0.35 + flash * FLASH_TINT[0], this.env.flash * 0.38 + flash * FLASH_TINT[1], this.env.flash * 0.45 + flash * FLASH_TINT[2]);

    this.applyCarEnvironment();
    this.drawScene(real, this.turn ? [...this.probeCars, ...this.lobby!.cars.reflected] : undefined);
    const session = this.session;
    // 기록 도전: 결승선은 SoloRun이 틱 단위로 잰다 → 그 랩 시각으로 세션을 끝낸다(세션 랩 수는 Infinity라 스스로 끝나지 않는다).
    if (c?.run.lapMs !== undefined && session.phase !== 'finished') session.finishPlayer(c.run.lapMs);
    // 시네마틱 동안·기록 도전 안내 카드가 떠 있거나 목표를 기다리는 동안(내 기록 받기 · 되살리기 · 상대 받기)은 신호등 카운트다운을 시작하지 않는다.
    const holdFor = c ? this.holdStart(c) : 'mine';
    const held = this.introHold || this.targetHold;
    // 1초 넘게 붙잡으면 신호등 자리에 「내 기록을 불러오는 중」 · 상대를 받는 중이면 「상대 기록을 불러오는 중」(빠른 답에는 아무것도 없다 · 뜬 글자는
    // 풀릴 때까지 그대로다가 사라진다).
    if (this.targetHold) this.holdSince ??= this.frameAt;
    else this.holdSince = undefined;
    this.holdNote = this.show.phase === 'grid' ? holdNoteFor(this.holdNote, holdFor, this.holdSince, this.frameAt) : undefined;
    this.hud.setHoldNote(this.holdNote !== undefined, this.holdNote);
    // 친구 방의 세션은 틱마다 이미 갔고, 랩 · 섹터도 그때 읽었다.
    if (!room) {
      if (this.show.clockRunning && !held) session.update(dt);
      this.readLap(!c);
    }
    const pp = session.entrants[0]!.progress;
    // 막혔거나 거꾸로 달리는 동안: 경고 판을 붙잡아 두고, 조작 안내 판에 그때 누를 키를 보인다(updateShowScreen).
    this.lost = this.show.phase === 'race' ? this.lostWatch.update(dt, v, this.input, pp.wrongWay) : undefined;
    this.hud.setWarning(this.lost === 'wrong' ? 'WRONG WAY' : null);
    let banked = run && !back ? run.banked : soloBanked;
    if (!c && !room) {
      // 기록 도전은 드리프트 점수·부스트 충전을 SoloRun이 틱마다 했다(계기 사건도 틱 루프에서 넘겼다).
      banked = this.drift.update(dt, v.bodySlipAngle, Math.abs(v.speed), wallHit);
      if (banked > 0) this.reward(driftNitro(banked));
      // 드리프트 계기: 확정되면 +점수가 니트로 게이지로 날아가고, 벽에 부딪혀 잃으면 DRIFT FAILED.
      if (this.drift.lastEvent) this.hud.driftEvent(this.drift.lastEvent);
    }
    // 드리프트 소리: 각이 클수록 높아지는 타이어 비명, 확정되면 차임(소리는 첫 입력 뒤에 켜진다).
    if (this.audio && !this.driftVoice) this.driftVoice = new DriftVoice(this.audio);
    this.driftVoice?.update(v.bodySlipAngle, v.speed, !v.airborne);
    const drifted = banked >= DRIFT_MIN;
    if (drifted) this.driftVoice?.chime(banked);
    if (c) {
      // 혼자 달리기: 니어미스·추월·슬립스트림이 없고, 스킬 체인 보상 부스트는 차 상태를 바꾸므로 끈다(체인 HUD도 숨김).
      this.crash = 0;
    } else {
      // 확정된 드리프트도 스킬 체인에 잇는다.
      if (drifted && session.phase === 'racing') this.addSkill('drift', banked);
      // 친구 방은 화면이 아니라 레이스가 간 만큼: 창을 떠나 있던 동안의 여유도 흐른다.
      this.updateJuice(run ? (run.steps + unseen) * STEP : dt);
    }
    // 연출 단계(시네마틱 끝·GO·결승·결과표)와 출발 신호등(3D 갠트리 + 작은 HUD 알약).
    const endedMs = room?.endedMs;
    for (const ev of this.show.update(real, this.racing || this.quitting ? session.phase : 'finished', room && room.ticks * STEP, endedMs === undefined ? undefined : (room!.nowMs - endedMs) / 1000)) this.onShowEvent(ev);
    // 관중 흥분도: 시네마틱·신호등 대기에 술렁이고(박수·일부 기립), 결승에 일어나 환호한다.
    CROWD_HYPE.value = stepCrowdHype(CROWD_HYPE.value, crowdHypeTarget(this.show.phase, session.lightsOn), real);
    const counting = this.racing && session.phase === 'countdown' && this.show.phase === 'grid' && !held;
    this.hud.setStart(session.lightsOn, counting, real, counting && this.gantryInView());
    const lamps = counting ? session.lightsOn : 0;
    this.gantryLights?.set(lamps);
    const lamp = this.lampWatch.next(lamps, room !== undefined && interval > LATE_GO * 1000);
    if (lamp) this.startVoice?.light(lamp);
    this.updateShowScreen();
    this.standingsTimer -= dt;
    // 기록 도전은 순위표가 없다(타워 아래 칸은 숨김).
    if (room) this.hud.setSectors(this.sectorColors); // 순위표는 roomHud의 값으로 HUD가 그린다
    else if (!c && this.standingsTimer <= 0) {
      this.standingsTimer = 0.25;
      const rows: StandingRow[] = session.standings().map((r) => {
        // 상대 차: 드라이버 약칭 + 팀 색 띠(같은 차종이 여러 대여도 누가 누군지 보인다). 내 줄만 차 이름.
        const rival = this.rivals.list.find((x) => x.id === r.id);
        const row: StandingRow = { id: r.id, position: r.position, name: (rival?.spec ?? CARS[this.carIndex]!).model, gapMs: session.gapToLeaderMs(r.id), isPlayer: r.id === 'player' };
        if (rival) Object.assign(row, { tag: rival.driver.tag, color: rival.color });
        return row;
      });
      this.hud.setStandings(rows, this.sectorColors);
    }
    const e = v.params.engine;
    const st = this.hudState;
    st.speedKmh = Math.abs(v.speed) * 3.6;
    st.gear = v.gearbox.gear;
    st.rpm = v.rpm;
    st.idleRpm = e.idleRpm;
    st.redlineRpm = e.redlineRpm;
    st.electric = e.electric;
    st.limiter = v.limiter;
    st.nitro = v.nitro;
    st.nitroActive = v.nitroActive;
    st.gLong = v.accelLong / 9.81;
    st.gLat = v.accelLat / 9.81;
    st.drifting = v.drifting;
    st.driftAngleDeg = Math.abs(v.bodySlipAngle) * 57.3;
    st.chain = this.chain;
    if (c) {
      // 타워 기록 도전 표시: 이번 시각(카운트다운 중 0, 결승 뒤 이번 기록) · 목표와의 차이 · 「목표」(「직전」 칸은 없다).
      const run = c.run;
      st.drift = run.drift;
      st.slipstream = 0;
      st.lap = 1;
      st.lapTimeMs = run.lapMs ?? run.timeMs;
      st.deltaMs = c.gapMs();
      st.bestLapMs = this.shownOpponent(c)?.lapMs;
      st.lastLapMs = undefined;
      st.position = undefined;
      st.totalCars = 1;
      // 「첫 기록」은 그 코스의 첫 판만: 목표를 기다리는 동안(내 기록 받기 · 조작 기록 받기 · 되살리기), 목표를 모르고 출발한 판(내 기록을 받지 못했다),
      // 칸 최고가 있는데 반투명한 차로 풀지 못한 판(조작 기록을 받지 못함 · 되살리지 못함)은 띄우지 않는다.
      this.hud.setLapNote(c.opponent || !c.firstRun || this.targetHold || c.targetUnknown ? undefined : FIRST_RUN_NOTE);
    } else {
      st.drift = this.drift;
      st.slipstream = session.phase === 'racing' ? this.near.slip : 0;
      st.lap = Math.min(pp.lapsDone + 1, this.laps);
      st.lapTimeMs = session.phase === 'countdown' ? 0 : pp.lapTimeMs;
      st.deltaMs = undefined;
      st.bestLapMs = pp.bestLapMs;
      st.lastLapMs = pp.lastLapMs;
      st.position = room ? room.order.rankOf(room.me) : session.positionOf('player');
      st.totalCars = room ? room.runners.length : this.racePack.cars.length;
    }
    // 미니맵: 플레이어·상대 + (기록 도전) 반투명한 차 고리(기록이 끝나 사라지면 뗀다).
    this.markers.length = this.markerBase;
    if (ghostOnMap) this.markers.push(this.ghostMarker);
    const mk = this.markers[0]!;
    mk.x = root.position.x;
    mk.z = root.position.z;
    mk.yaw = v.yaw;
    this.rivals.list.forEach((r, i) => {
      const m = this.markers[i + 1];
      if (!m) return;
      m.x = r.vehicle.x;
      m.z = r.vehicle.z;
      m.yaw = r.vehicle.yaw;
    });
    const friends = this.roomHud?.update({
      cars: this.roomRivals.cars,
      camera: this.camera,
      view: this.viewport,
      me: { root, yaw: v.yaw, dims: CARS[this.carIndex]!.dims },
      shown: this.cameraMode !== 'hood' && !this.turning,
    });
    if (friends && this.quitting) friends.offline = false; // 떠나는 사람에게 「계속 달리세요」
    this.hud.update(st, this.markers, real, friends);
    if (room) this.drawRoomEnd();
    // 통과하는 방에서 앞지른 친구(부스트 · 스킬 보너스는 없다. 부딪히는 방은 updateJuice가 AI처럼 다룬다). hud.update 뒤에 부른다: 같은 프레임에 추월당했으면 그것이 먼저 뜬 알림을 끈다.
    if (room && !room.bump && !back) for (const i of room.order.passed) this.hud.overtake(room.runners[i]!.nick, false);
    this.debug.setExtra(`s ${v.q.s.toFixed(0)}m  lat ${v.q.lateral.toFixed(1)}  slip ${(v.bodySlipAngle * 57.3).toFixed(0)}°  ${this.time}/${this.weather}`);
    this.debug.update(dt, this.renderer);
    const info = this.renderer.info.render;
    const g = window as unknown as { __apex?: { calls: number; triangles: number; frames: number } };
    g.__apex ??= { calls: 0, triangles: 0, frames: 0 };
    g.__apex.calls = info.calls;
    g.__apex.triangles = info.triangles;
    g.__apex.frames++;
  }

  /** 방금 지난 랩 · 섹터를 읽는다(그 순간에만 서 있는 값이라 세션이 간 뒤마다). notify = 랩 알림을 띄운다. */
  private readLap(notify: boolean, pp = this.session.entrants[0]!.progress): void {
    const { session } = this;
    if (notify) {
      if (pp.lapDone && session.phase === 'racing') this.hud.notify(pp.lapsDone === this.laps - 1 ? 'FINAL LAP' : `LAP ${pp.lapsDone}  ${formatLapTime(pp.lastLapMs)}`, 'info');
      if (pp.newBest && pp.lapsDone > 1) this.hud.notify('NEW BEST LAP', 'record');
    }
    if (pp.sectorDone < 0) return;
    // 섹터 색: 보라 = 전체 최고, 초록 = 내 최고, 노랑 = 느림. 새 랩 첫 섹터에서 나머지는 지운다.
    const k = pp.sectorDone;
    const t = pp.lastSectorMs;
    const overall = session.bestSectorMs(k);
    const mine = pp.bestSectorsMs[k];
    if (k === 0) this.sectorColors.fill(null);
    this.sectorColors[k] = overall !== undefined && t <= overall + 0.5 ? 'purple' : mine !== undefined && t <= mine + 0.5 ? 'green' : 'yellow';
  }

  /** 친구 방에서 창을 떠나 있다 돌아왔다: 그사이의 GO · 흔들림 · 자국 · 번짐 · 보너스를 지금 것으로 치지 않는다. */
  private skipAhead(): void {
    this.hud.resetStart();
    this.shake = 0;
    this.fx.jumped();
    this.pipeline.motionBlur?.resetHistory();
    this.draft.reset();
    this.rememberOrder();
  }

  /** 새 레이스: 니어미스·추월·체인 기억을 비우고 그리드 순서를 기억한다. */
  private resetJuice(): void {
    this.chain.reset();
    this.draft.reset();
    this.crash = 0;
    this.rememberOrder();
  }

  /** 지금 순서를 추월의 기준으로 삼는다. */
  private rememberOrder(): void {
    const es = this.session.entrants;
    this.rivalDist.length = 0;
    for (let i = 1; i < es.length; i++) this.rivalDist.push(es[i]!.progress.distance);
    this.overtakes.reset(es[0]!.progress.distance, this.rivalDist);
  }

  /** 바람 터널: 슬립스트림을 주는 앞차(그려진 위치)에서 내 차로. 레이스 중이 아니면 사라진다. */
  private updateSlipFx(dt: number): void {
    const r = this.session.phase === 'racing' && this.near.lead >= 0 ? this.rivalAt(this.near.lead) : undefined;
    let lead: SlipLead | null = null;
    if (r) {
      const { root: { position: { x, y, z } }, yaw, halfLength } = r;
      lead = Object.assign(this.slipLeadPose, { x, y, z, yaw, halfLength });
    }
    this.slipFx.update(dt, lead, this.carView.model.root.position, r ? this.near.slip : 0);
  }

  /** 스킬 체인에 기술 하나를 잇고 HUD에 줄을 붙인다. */
  private addSkill(kind: SkillKind, points: number): void {
    this.chain.add(kind, points);
    this.hud.chainLink({ label: SKILL_LABEL[kind], points });
    // 체인을 이을 때마다 배수만큼 높아지는 똑(드리프트 확정은 자체 차임이 있어 뺀다).
    if (kind !== 'drift') this.rewardVoice?.link(this.chain.multiplier);
  }

  /** 니어미스·슬립스트림·추월을 체인에 잇고 니트로 보너스를 준다. 체인 확정·끊김도 여기서. */
  private updateJuice(dt: number): void {
    const session = this.session;
    const racing = session.phase === 'racing';
    if (!this.racing) {
      // 결승 뒤에는 새 기술·체인 연출을 내지 않는다(결승 연출과 겹치지 않게).
      this.chain.reset();
      this.draft.reset();
      this.near.nearMisses.length = 0;
      return;
    }
    for (const e of this.near.nearMisses) {
      const closeness = 1 - e.gap / NEAR_MISS.maxGap;
      this.reward(nearMissNitro(e.gap));
      this.addSkill('nearMiss', nearMissPoints(e.gap, e.relSpeed));
      this.hud.nearMiss(e.side, closeness);
      // 휙 소리 강조: 보통 차 휙보다 크고 깊게, 스친 쪽에서 + 낮은 웅
      this.rewardVoice?.nearMiss(closeness, e.relSpeed, e.side);
      this.juiceCount('nearMiss');
    }
    this.near.nearMisses.length = 0;
    const drafted = this.draft.update(dt, racing ? this.near.slip : 0);
    if (drafted > 0) this.addSkill('slipstream', drafted);
    if (racing) {
      const es = session.entrants;
      this.rivalDist.length = 0;
      for (let i = 1; i < es.length; i++) this.rivalDist.push(es[i]!.progress.distance);
      this.overtakes.update(dt, es[0]!.progress.distance, this.rivalDist, this.near.lead, this.near.slip, this.overtakeEvents);
      for (const e of this.overtakeEvents) {
        if (e.kind !== 'gained' || this.roomRun?.contends(e.index) === false) continue;
        // 슬립스트림에서 빠져나와 앞지른 순간: 탄 시간 점수를 먼저 확정해 SLIPSTREAM → SLIPSTREAM PASS 순으로 잇는다.
        const draft = e.slipstream ? this.draft.end() : 0;
        if (draft > 0) this.addSkill('slipstream', draft);
        this.reward(overtakeNitro(e.slipstream));
        this.addSkill(e.slipstream ? 'slipstreamPass' : 'overtake', overtakePoints(e.slipstream));
        // 앞지른 상대는 드라이버 이름으로(같은 차종이 여러 대라 차 이름으로는 누구를 제쳤는지 알 수 없다. 순위표의 약칭 = 성의 앞 세 글자).
        this.hud.overtake(this.rivalAt(e.index)?.name ?? '', e.slipstream);
        this.juiceCount(e.slipstream ? 'slipstreamPass' : 'overtake');
      }
      this.overtakeEvents.length = 0;
    }
    // 드리프트하는 동안에는 체인 여유가 멈춘다(따라가기만 하는 슬립스트림은 멈추지 않는다). 크게 부딪히면 끊긴다.
    this.chain.update(dt, this.drift.active);
    if (this.crash > CHAIN_BREAK) this.chain.break();
    this.crash = 0;
    const ce = this.chain.lastEvent;
    if (ce) {
      this.hud.chainEvent(ce);
      if (ce.kind === 'banked') {
        this.reward(chainNitro(ce.multiplier));
        this.rewardVoice?.bank(ce.multiplier);
      } else this.rewardVoice?.broken();
      this.juiceCount(ce.kind);
    }
  }

  /** 배기 팡팡·변속·리미터 소리, 벽 긁힘 쇳소리, 충돌음(프레임당 한 번, 잦으면 쉬었다가). 소리는 첫 입력 뒤에 켜진다. */
  private feelAudio(ef: ExhaustFrame, scrape: number, dt: number): void {
    const a = this.audio;
    if (!a) return;
    // 배기 소리는 엔진 소리의 문(gate)에 붙어야 하므로 엔진 소리가 선 뒤에 만든다.
    if (!this.exhaustVoice && this.engineVoice) {
      this.exhaustVoice = new ExhaustVoice(a, CARS[this.carIndex]!.engine);
      this.exhaustVoice.attach(this.engineVoice.gate);
    }
    this.exhaustVoice?.update(ef, this.vehicle.rpm);
    this.scrapeVoice ??= new ScrapeVoice(a);
    this.scrapeVoice.update(scrape, scrape > 0);
    this.rewardVoice ??= new RewardVoice(a);
    this.impactRest = Math.max(0, this.impactRest - dt);
    if (this.impact > 0.03 && (this.impactRest <= 0 || this.impact > this.lastImpact * 1.6)) {
      a.impact(this.impact);
      this.scrapeVoice.hit(this.impact);
      this.lastImpact = this.impact;
      this.impactRest = 0.09;
    }
  }

  /** 시험·확인용 세기(window.__apex.juice). */
  private juiceCount(key: string): void {
    const g = window as unknown as { __apex?: { juice?: Record<string, number> } };
    if (!g.__apex) return;
    const j = (g.__apex.juice ??= {});
    j[key] = (j[key] ?? 0) + 1;
  }

  /** 카메라 위치·수평 전방을 듣는 위치로 삼아 스치는 물체를 찾는다. */
  private updatePassBy(dt: number): void {
    const e = this.camera.matrixWorld.elements;
    const l = this.listener;
    const fx = -e[8]!;
    const fz = -e[10]!;
    const n = Math.hypot(fx, fz) || 1;
    l.x = e[12]!;
    l.z = e[14]!;
    l.fx = fx / n;
    l.fz = fz / n;
    this.rivalXs.length = 0;
    this.rivalZs.length = 0;
    const pass = (x: number, z: number): void => {
      this.rivalXs.push(x);
      this.rivalZs.push(z);
    };
    for (const { view: { model: { root: { position: { x, z } } } } } of this.rivals.list) pass(x, z);
    // 소식이 끊겨 사라진 친구는 멀리 있는 것으로 친다(빼면 자리가 밀려 모두의 기억이 비워진다)
    for (const { solid, root } of this.roomRivals.cars) if (solid) pass(root?.position.x ?? Infinity, root?.position.z ?? Infinity);
    this.passBy.update(dt, l, { xs: this.rivalXs, zs: this.rivalZs }, this.playWhoosh);
  }

  private applyCamera(target: ReturnType<Game['cameraTarget']>): void {
    const cam = this.camera;
    if (this.cameraMode === 'hood') {
      lookFromHood(cam, this.carView.model, hoodEyeOf(CARS[this.carIndex]!), target.yaw);
      cam.fov = 70 + Math.min(12, Math.abs(target.speed) * 0.12) + target.fovKick;
    } else {
      const ch = this.cameraMode === 'far' ? this.far : this.chase;
      cam.position.set(ch.position.x, ch.position.y, ch.position.z);
      cam.lookAt(ch.look.x, ch.look.y, ch.look.z);
      cam.rotateZ(ch.roll);
      // 어디서 온 흔들림이든 여기서 줄인다(부스트 · 변속의 것은 이미 줄어 있어 더 약하다)
      cam.translateX(ch.shakeOffset.x * this.feel.comfort);
      cam.translateY(ch.shakeOffset.y * this.feel.comfort);
      cam.fov = ch.fov + target.fovKick;
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}
