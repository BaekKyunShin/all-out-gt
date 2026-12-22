import '../src/ui/kit/tokens.css';
import { roomAi } from '../src/app/room/roomAi';
import { shortName } from '../src/data/drivers';
import { TRACKS } from '../src/data/tracks';
import { buildTrack } from '../src/sim/track/track';
import { h } from '../src/ui/hud/dom';
import { ControlsHint } from '../src/ui/hud/ControlsHint';
import type { HudState, MinimapMarker, RoomFinisher, RoomFinishState, RoomHudState, RoomRacer } from '../src/ui/hud/Hud';
import { finishCard } from '../src/ui/hud/roomFinishModel';
import { SHOW } from '../src/app/showtime';
import plateTags from './plates/race-tags.json';
import { CORNER, DAWN, EVERYONE, KYUN, LONG, MINSU, OWL, SEA, TURTLE, TWINS, paintOf, type Racer } from './roomRacers';
import { RoomHud, type ResultLine } from './roomHud';

/**
 * 친구 방 주행 · 결승 · 결과 시안(lab/hud.html?room=<상태> — 상태 없이 ?room이면 목록). 배경은 실제 게임 사진(lab/plates/race-*.jpg,
 * scripts/docs/race-plates.mjs)이고, 이름표는 그 사진 속 차 자리에 선다. 시계 · 추월 · 채워지는 줄은 움직인다(몇 초마다 되풀이).
 * &pause = 멈춘 화면(스크린샷), 움직임 줄이기 설정에서도 멈춘다.
 */

const params = new URLSearchParams(location.search);
const paused = params.has('pause') || matchMedia('(prefers-reduced-motion: reduce)').matches;

const CODE = '482913';
const SUB = '크레센트 베이 서킷 · 2랩 · 낮 · 맑음';
/** 사진 속 속도(m/s) — 거리를 시간 차로 바꾼다. */
const V = 64;

const PLATES = import.meta.glob<string>('./plates/race-*.jpg', { eager: true, import: 'default', query: '?url' });
type PlateName = keyof typeof plateTags;

/** 달리는 차 한 대: 내 차에서 몇 m 앞(+)인지. 줄은 앞선 차례로 선다. */
interface Runner {
  who: Racer | number;
  at: number;
  state?: RoomRacer['state'];
}

interface Scene {
  what: string;
  plate: PlateName;
  runners: readonly Runner[];
  /** 바뀌는 순간들(6초마다 되풀이). 멈춘 화면은 마지막 것(live는 뺀다) 직후다. */
  steps?: readonly Step[];
  banner?: string;
  /** 종료 시계의 남은 초. fresh = 막 떴다(누가 들어왔는지 보인다). */
  clock?: number;
  fresh?: boolean;
  /** 내 인터넷이 끊겼다. */
  offline?: boolean;
  /** Esc를 한 번 눌렀다. */
  quit?: boolean;
  /** 결승 순간: t초 뒤의 판. */
  finish?: (t: number) => RoomFinishState;
  track?: 'city';
  hud?: Partial<HudState>;
  /** 트랙 위 내 자리(진행거리 m). */
  s?: number;
  board?: Board;
  /** 출발 뒤 10초의 조작 안내(Esc가 방에서는 「레이스 포기」). */
  hint?: boolean;
}

interface Step {
  /** 몇 초 뒤. */
  at: number;
  runners: readonly Runner[];
  /** 이 순간 내가 앞지른 사람(추월당함은 순위 차례에서 HUD가 안다). */
  overtake?: string;
  /** 움직이는 화면에서만. */
  live?: boolean;
}

interface Table {
  title: string;
  sub?: string;
  /** 정해진 내 순위. */
  place?: number;
  rows: readonly ResultLine[];
}

interface Board extends Table {
  total: number;
  /** 채워지는 동안: 몇 초 뒤 이 표로 바뀐다. */
  then?: Table & { at: number };
  /** 채워지는 동안의 종료 시계. 없으면 다 찬 표(8초 뒤 대기실). */
  clock?: number;
}

const me = (state?: RoomRacer['state']): Runner => ({ who: KYUN, at: 0, ...(state ? { state } : {}) });
/** 평소: 새벽질주 · 달리는거북이 · 나 · 민수_02 */
const FOUR: readonly Runner[] = [{ who: DAWN, at: 31 }, { who: TURTLE, at: 13 }, me(), { who: MINSU, at: -210 }];
const EIGHT: readonly Runner[] = [
  { who: CORNER, at: 46 },
  { who: DAWN, at: 30 },
  { who: LONG, at: 18 },
  { who: TURTLE, at: 9 },
  me(),
  { who: MINSU, at: -60 },
  { who: OWL, at: -310 },
  { who: SEA, at: -640 },
];
/** AI는 타워에 없고 트랙과 미니맵에만 있다. */
const WITH_AI: readonly Runner[] = [{ who: 3, at: 50 }, { who: 2, at: 36 }, { who: 1, at: 26 }, { who: TURTLE, at: 17 }, { who: 0, at: 9 }, me(), { who: 4, at: -160 }];
/** 같은 파랑 둘과 검정 하나가 모두 앞에. */
const SAME: readonly Runner[] = [{ who: TWINS[3]!, at: 27 }, { who: TWINS[2]!, at: 15 }, { who: TWINS[1]!, at: 7.5 }, me()];

const T = (min: number, sec: number): number => Math.round((min * 60 + sec) * 1000);
const line = (r: Racer, o: Partial<ResultLine>): ResultLine => ({ id: r.nick, name: r.nick, car: r.car, color: paintOf(r).mark, ...(r === KYUN ? { me: true } : {}), ...o });
const bot = (i: number, timeMs?: number, bestMs?: number): ResultLine => {
  const a = roomAi(CODE, i, null);
  return { id: `ai${i}`, name: shortName(a.driver), car: a.spec.model, color: a.color, ai: true, ...(timeMs ? { timeMs, bestMs } : { out: true }) };
};
/** 실제 규칙(같은 기록은 같은 순위)을 흉내 낸 순위 붙이기. AI와 달리는 줄 · 완주 못 한 줄은 순위가 없다. */
const ranked = (rows: readonly ResultLine[]): ResultLine[] => {
  let n = 0;
  let last: ResultLine | undefined;
  return rows.map((r) => {
    if (r.timeMs === undefined || r.ai) return r;
    n++;
    const tie = last?.timeMs !== undefined && last.timeMs === r.timeMs;
    const out = { ...r, rank: tie ? last!.rank! : n };
    last = out;
    return out;
  });
};
const TURTLE_IN = line(TURTLE, { timeMs: T(2, 31.124), bestMs: T(1, 14.702) });
const ME_IN = line(KYUN, { timeMs: T(2, 31.204), bestMs: T(1, 14.655) });
const DAWN_IN = line(DAWN, { timeMs: T(2, 33.918), bestMs: T(1, 15.94) });
const MINSU_IN = line(MINSU, { timeMs: T(2, 40.377), bestMs: T(1, 18.21) });
const run = (r: Racer, leftM: number, best: number): ResultLine => line(r, { leftM, bestMs: best });
/** 사람 둘 + AI 다섯의 결과. */
const BOTS_IN = [bot(3, T(2, 29.88), T(1, 13.9)), bot(1, T(2, 31.18), T(1, 14.88)), bot(2, T(2, 32.75), T(1, 15.33)), bot(0, T(2, 34.09), T(1, 15.81)), bot(4, T(2, 39.4), T(1, 17.2))];

/** 결승과 결과의 한 사람. 주지 않은 값이면 아직 멀리서 달리고 있고, 방금까지 소식이 있었다. */
const racer = (r: Racer, o: Partial<RoomFinisher> = {}): RoomFinisher => ({
  id: EVERYONE.indexOf(r), name: r.nick, car: r.car, color: paintOf(r).mark, ms: null, bestLapMs: null, laps: 1, leftM: 1480, heardMs: Infinity, state: undefined, ...o,
});
const came = (r: Racer, ms: number, bestLapMs: number): RoomFinisher => racer(r, { ms, bestLapMs, laps: 2, leftM: 0 });
const ME = came(KYUN, T(2, 31.204), T(1, 14.655));
const FIRST = came(TURTLE, T(2, 31.124), T(1, 14.702));
const race2 = (racers: readonly RoomFinisher[], o: Partial<RoomFinishState> = {}): RoomFinishState => ({
  racers, me: EVERYONE.indexOf(KYUN), laps: 2, nowMs: T(2, 31.3), deadlineMs: T(3, 1.124), course: SUB, ...o,
});

const LAST_LAP: Partial<HudState> = { lap: 2, lapTimeMs: 57_310, bestLapMs: T(1, 14.655), lastLapMs: T(1, 14.655) };

const SECTIONS: readonly { title: string; scenes: Record<string, Scene> }[] = [
  {
    title: '주행',
    scenes: {
      run: { what: '평소 — 친구 셋과. 바로 앞 친구의 이름표에 시간 차', plate: 'trio', runners: FOUR },
      full: { what: '여덟 명(12자 닉네임) — 이름표는 가까운 세 대만', plate: 'full', runners: EIGHT },
      ai: { what: '사람 둘 + AI 다섯 — 타워와 배지에는 사람만', plate: 'ai', runners: WITH_AI },
      over: { what: '바짝 붙음 — 겹친 차는 더 옅고, 이름표는 내 차에 닿지 않으면 남는다', plate: 'over', runners: [{ who: DAWN, at: 27 }, { who: TURTLE, at: 1.9 }, me(), { who: MINSU, at: -210 }] },
      overtake: {
        what: '내가 추월 — OVERTAKE와 닉네임, 배지가 초록으로',
        plate: 'last',
        runners: [{ who: DAWN, at: 31 }, { who: TURTLE, at: 2 }, me(), { who: MINSU, at: -210 }],
        steps: [{ at: 1.4, overtake: TURTLE.nick, runners: [{ who: DAWN, at: 31 }, me(), { who: TURTLE, at: -4 }, { who: MINSU, at: -210 }] }],
      },
      overtake2: {
        what: '잇달아 추월 — 판은 그대로, ×2로 올리고 이름은 마지막 사람(다시 추월당하면 초록 판이 바로 꺼진다)',
        plate: 'last',
        runners: [{ who: DAWN, at: 31 }, { who: TURTLE, at: 5 }, { who: MINSU, at: 2 }, me()],
        steps: [
          { at: 1.4, overtake: MINSU.nick, runners: [{ who: DAWN, at: 31 }, { who: TURTLE, at: 3 }, me(), { who: MINSU, at: -4 }] },
          { at: 2.3, overtake: TURTLE.nick, runners: [{ who: DAWN, at: 31 }, me(), { who: TURTLE, at: -4 }, { who: MINSU, at: -10 }] },
          { at: 3.3, live: true, runners: [{ who: DAWN, at: 31 }, { who: TURTLE, at: 3 }, me(), { who: MINSU, at: -10 }] },
        ],
      },
      passed: {
        what: '추월당함 — 글 없이 배지와 내 줄이 빨강으로, 앞지른 사람의 이름표가 0.6초 번쩍',
        plate: 'passed',
        runners: [{ who: DAWN, at: 27 }, me(), { who: TURTLE, at: -4 }, { who: MINSU, at: -210 }],
        steps: [{ at: 1.4, runners: [{ who: DAWN, at: 27 }, { who: TURTLE, at: 4.6 }, me(), { who: MINSU, at: -210 }] }],
      },
      lost: { what: '친구가 끊김 — 차가 옅어지고 줄에 「끊김」(돌아올 수 있다)', plate: 'lost', runners: [{ who: DAWN, at: 31 }, { who: TURTLE, at: 13, state: 'lost' }, me(), { who: MINSU, at: -210 }] },
      left: {
        what: '친구가 나감(포기 포함) — 줄이 맨 아래로, 그래서 오른 순위는 번쩍이지 않는다',
        plate: 'last',
        runners: [{ who: DAWN, at: 31 }, { who: TURTLE, at: 13, state: 'lost' }, me(), { who: MINSU, at: -210 }],
        steps: [{ at: 1.4, runners: [{ who: DAWN, at: 31 }, me(), { who: MINSU, at: -210 }, { who: TURTLE, at: -400, state: 'left' }] }],
      },
      offline: { what: '내 인터넷이 끊김 — 친구 차가 사라지고, 계속 달린다', plate: 'alone', runners: FOUR, offline: true },
      quit: { what: 'Esc 한 번 — 3초 안에 한 번 더 누르면 포기', plate: 'trio', runners: FOUR, quit: true },
      same: { what: '같은 색 둘 + 검정 하나(낮) — 색이 같으면 이름표와 타워의 닉네임이 가른다', plate: 'same-day', runners: SAME },
      'same-night': { what: '같은 장면 · 밤 비 — 어두운 색도 보이는지', plate: 'same-night', runners: SAME },
      snow: { what: '눈길 — 흰 길에서도 친구 차와 이름표가 보인다', plate: 'snow', runners: FOUR },
      city: { what: '네오 시티의 밤', plate: 'city', track: 'city', runners: FOUR, s: 640 },
      hint: { what: '출발 뒤 10초 — 조작 안내의 Esc는 「일시정지」가 아니라 「레이스 포기」', plate: 'lap', runners: FOUR, hint: true, s: 406, hud: { lapTimeMs: 7_140 } },
      final: { what: '마지막 랩', plate: 'lap', runners: FOUR, banner: 'FINAL LAP', s: 406, hud: { lap: 2, lapTimeMs: 430, bestLapMs: T(1, 14.655), lastLapMs: T(1, 14.655) } },
    },
  },
  {
    title: '결승',
    scenes: {
      clock: {
        what: '1등이 들어옴 — 시계는 늘 한자리, 누가 들어왔는지는 그 아래 4초만',
        plate: 'last',
        runners: [{ who: TURTLE, at: 990, state: 'done' }, { who: DAWN, at: 31 }, me(), { who: MINSU, at: -210 }],
        clock: 30,
        fresh: true,
        hud: LAST_LAP,
      },
      'clock-quit': {
        what: '종료 시계가 도는 중에 Esc 한 번 — 알림은 시계 아래 줄',
        plate: 'last',
        runners: [{ who: TURTLE, at: 1300, state: 'done' }, { who: DAWN, at: 31 }, me(), { who: MINSU, at: -210 }],
        clock: 22,
        quit: true,
        hud: { ...LAST_LAP, lapTimeMs: 62_310 },
      },
      clock10: {
        what: '10초부터 노랑',
        plate: 'alone',
        runners: [{ who: TURTLE, at: 2300, state: 'done' }, { who: DAWN, at: 1400, state: 'done' }, me(), { who: MINSU, at: -210 }],
        clock: 9,
        hud: { ...LAST_LAP, lapTimeMs: 78_310 },
      },
      fin: {
        what: '막 들어옴 — 순위가 정해지기 전 짧은 동안(보통 1초 안)만 FINISH, 곧 WINNER',
        plate: 'won',
        runners: [],
        finish: (t) => race2([ME, racer(TURTLE, t < 0.9 ? { heardMs: ME.ms! - 100, leftM: 4 } : {}), racer(DAWN), racer(MINSU)]),
      },
      'fin-lost': {
        what: '끊긴 친구가 있어 순위를 아직 모름',
        plate: 'won',
        runners: [],
        finish: () => race2([ME, racer(TURTLE), racer(DAWN), racer(MINSU, { state: 'lost', heardMs: T(1, 30) })]),
      },
      won: { what: '1위 — 지금 레이스와 같은 WINNER와 색종이', plate: 'won', runners: [], finish: () => race2([ME, racer(TURTLE), racer(DAWN), racer(MINSU)]) },
      'won-close': { what: '1위, 바로 뒤 사람과 1초 안쪽', plate: 'won', runners: [], finish: () => race2([ME, came(TURTLE, ME.ms! + 80, T(1, 14.702)), racer(DAWN), racer(MINSU)]) },
      close: { what: '0.08초 차이로 2위', plate: 'beaten', runners: [], finish: () => race2([FIRST, ME, racer(DAWN), racer(MINSU)]) },
      third: { what: '3위', plate: 'beaten', runners: [], finish: () => race2([FIRST, came(DAWN, T(2, 33.1), T(1, 15.94)), came(KYUN, T(2, 34.51), T(1, 14.655)), racer(MINSU)]) },
      fourth: { what: '4위 아래 — 지금 레이스처럼 순위와 기록만', plate: 'beaten', runners: [], finish: () => race2([FIRST, came(DAWN, T(2, 33.918), T(1, 15.94)), came(MINSU, T(2, 38.2), T(1, 18.21)), came(KYUN, T(2, 40.377), T(1, 14.655))]) },
      timeup: { what: '시간이 다 됨', plate: 'late', runners: [], finish: () => race2([FIRST, came(DAWN, T(2, 33.918), T(1, 15.94)), came(MINSU, T(2, 38.2), T(1, 18.21)), racer(KYUN, { state: 'out' })]) },
    },
  },
  {
    title: '결과표',
    scenes: {
      'res-fill': {
        what: '채워지는 중 — 달리는 줄은 남은 거리. 내 순위와 우승자가 정해졌으면 머리에 바로',
        plate: 'done',
        runners: [],
        board: {
          title: '달리는거북이 우승',
          place: 2,
          total: 4,
          rows: ranked([TURTLE_IN, ME_IN, run(DAWN, 200, T(1, 15.94)), run(MINSU, 1480, T(1, 18.21))]),
          then: { at: 3, title: '달리는거북이 우승', place: 2, rows: ranked([TURTLE_IN, ME_IN, DAWN_IN, run(MINSU, 1480, T(1, 18.21))]) },
          clock: 27,
        },
      },
      'res-late': {
        what: '끊긴 친구가 있어 순위를 모름 → 그 기록이 닿아 줄이 미끄러지고 3위로 정해진다',
        plate: 'done',
        runners: [],
        board: {
          title: 'FINISH',
          sub: '새벽질주의 기록을 기다리는 중',
          total: 4,
          // 정해진 순위만 숫자로 쓴다: 그 기록이 앞에 끼어들 수 있어 둘 다 비운다.
          rows: [TURTLE_IN, ME_IN, line(DAWN, { lost: true, bestMs: T(1, 14.61) }), run(MINSU, 620, T(1, 18.21))],
          then: {
            at: 2.5,
            title: '달리는거북이 우승',
            place: 3,
            rows: ranked([TURTLE_IN, line(DAWN, { timeMs: T(2, 31.166), bestMs: T(1, 14.61) }), ME_IN, run(MINSU, 620, T(1, 18.21))]),
          },
          clock: 26,
        },
      },
      'res-done': {
        what: '다 참 — 8초 뒤 대기실, Enter로 먼저',
        plate: 'done',
        runners: [],
        board: { title: '달리는거북이 우승', place: 2, total: 4, rows: ranked([TURTLE_IN, ME_IN, DAWN_IN, MINSU_IN]) },
      },
      'res-win': {
        what: '내가 우승',
        plate: 'done',
        runners: [],
        board: { title: 'VICTORY', place: 1, total: 4, rows: ranked([{ ...ME_IN, timeMs: T(2, 30.98) }, TURTLE_IN, DAWN_IN, MINSU_IN]) },
      },
      'res-out': {
        what: '내가 완주 못 함(민수_02도) — 달린 거리 순으로 아래에, 순위는 비운다',
        plate: 'done',
        runners: [],
        board: { title: '달리는거북이 우승', total: 4, rows: ranked([TURTLE_IN, DAWN_IN, line(KYUN, { out: true, bestMs: T(1, 21.302) }), line(MINSU, { out: true })]) },
      },
      'res-tie': {
        what: '내가 공동 우승 — 같은 기록은 같은 순위',
        plate: 'done',
        runners: [],
        board: { title: '공동 우승', place: 1, total: 4, rows: ranked([TURTLE_IN, { ...ME_IN, timeMs: TURTLE_IN.timeMs! }, DAWN_IN, MINSU_IN]) },
      },
      'res-tie-lost': {
        what: '다른 두 사람의 공동 우승 — 이름 둘은 길어 표에 맡기고 수만',
        plate: 'done',
        runners: [],
        board: { title: '2명 공동 우승', place: 3, total: 4, rows: ranked([TURTLE_IN, line(DAWN, { timeMs: TURTLE_IN.timeMs!, bestMs: T(1, 14.61) }), ME_IN, MINSU_IN]) },
      },
      'res-ai': {
        what: '사람 둘 + AI 다섯 — AI는 기록 순으로 사이에, 순위 칸은 비우고 이름 앞에 AI 칩',
        plate: 'done',
        runners: [],
        board: { title: '달리는거북이 우승', place: 2, total: 2, rows: ranked([BOTS_IN[0]!, TURTLE_IN, BOTS_IN[1]!, ME_IN, ...BOTS_IN.slice(2)]) },
      },
      'res-ai-full': {
        what: '사람 넷 + AI 넷 — 여덟 줄이 다 찬 표',
        plate: 'done',
        runners: [],
        board: { title: '달리는거북이 우승', place: 2, total: 4, rows: ranked([BOTS_IN[0]!, TURTLE_IN, BOTS_IN[1]!, ME_IN, BOTS_IN[2]!, DAWN_IN, BOTS_IN[3]!, MINSU_IN]) },
      },
      'res-full': {
        what: '여덟 명(12자 닉네임 · 완주 못 함 한 명)',
        plate: 'done',
        runners: [],
        board: {
          title: `${LONG.nick} 우승`,
          place: 4,
          total: 8,
          rows: ranked([
            line(LONG, { timeMs: T(2, 29.402), bestMs: T(1, 13.871) }),
            line(CORNER, { timeMs: T(2, 30.018), bestMs: T(1, 14.09) }),
            TURTLE_IN,
            ME_IN,
            DAWN_IN,
            line(OWL, { timeMs: T(2, 36.6), bestMs: T(1, 16.75) }),
            MINSU_IN,
            line(SEA, { out: true, bestMs: T(1, 24.118) }),
          ]),
        },
      },
      'res-duo': {
        what: '두 명',
        plate: 'done',
        runners: [],
        board: { title: '달리는거북이 우승', place: 2, total: 2, rows: ranked([TURTLE_IN, ME_IN]) },
      },
    },
  },
];
const SCENES = new Map(SECTIONS.flatMap((s) => Object.entries(s.scenes)));

const isAi = (r: Runner): r is Runner & { who: number } => typeof r.who === 'number';
const colorOf = (r: Runner): string => (isAi(r) ? roomAi(CODE, r.who, null).color : paintOf(r.who as Racer).mark);

type Person = Runner & { who: Racer };
const peopleOf = (runners: readonly Runner[]): Person[] => runners.filter((r): r is Person => !isAi(r));

/** 이 판의 사람들(HUD가 판 내내 읽는 객체). 자리와 차이는 pose가 채운다. */
const racersOf = (runners: readonly Runner[]): RoomRacer[] =>
  peopleOf(runners).map((r, i) => ({ id: i, name: r.who.nick, color: colorOf(r), rank: 0, gapMs: undefined, state: undefined, x: 0, z: 0, yaw: 0, tagX: 0, tagY: 0, distance: Infinity, forward: 0 }));

const nextFrame = (): Promise<number> => new Promise(requestAnimationFrame);

async function show(name: string, st: Scene): Promise<void> {
  document.title = `${name} — 친구 방 주행 시안`;
  const uiRoot = document.querySelector<HTMLElement>('#ui-root')!;
  document.querySelector('canvas')?.remove();
  const img = h('img', 'hr-plate');
  img.src = PLATES[`./plates/race-${st.plate}.jpg`]!;
  uiRoot.before(img);
  const room = new RoomHud(uiRoot);
  (window as unknown as { room: RoomHud }).room = room;
  if (st.hint) {
    const hint = new ControlsHint(uiRoot);
    hint.setVisible(true);
    for (const el of uiRoot.querySelectorAll('.ctl-hint .keys__item')) {
      if (el.querySelector('kbd')?.textContent === 'Esc') el.querySelector('.keys__label')!.textContent = '레이스 포기';
    }
  }
  const def = TRACKS.find((t) => t.id === (st.track ?? 'coast'))!;
  const track = buildTrack(def.layout);
  room.hud.setTrack({ xs: track.px.subarray(0, track.count), zs: track.pz.subarray(0, track.count) }, Math.round(def.startS / track.spacing) % track.count);
  const shot = (plateTags as unknown as Record<string, { kmh: number; me: readonly [number, number, number, number]; tags: { nick: string; x: number; y: number; d: number }[] }>)[st.plate]!;
  const s = st.s ?? 3000;

  let runners = st.runners;
  // 사진은 16:9를 화면 가득 채워 자른다(object-fit: cover) — 이름표와 내 차 자리도 같은 배율로.
  const px = (x: number): number => innerWidth / 2 + (x / 100 - 0.5) * 1920 * Math.max(innerWidth / 1920, innerHeight / 1080);
  const py = (y: number): number => innerHeight / 2 + (y / 100 - 0.5) * 1080 * Math.max(innerWidth / 1920, innerHeight / 1080);
  /** 트랙 위 내 앞 at미터의 자리. */
  const spot = (at: number): { x: number; z: number; yaw: number } => {
    const i = Math.round((((s + at) % track.length) + track.length) / track.spacing) % track.count;
    const j = (i + 4) % track.count;
    return { x: track.px[i]!, z: track.pz[i]!, yaw: Math.atan2(track.px[j]! - track.px[i]!, track.pz[j]! - track.pz[i]!) };
  };
  /** 방의 판(결승 · 결과 화면에는 없다). 이름표는 사진 속 차 자리에. */
  const newRace = (): RoomHudState | undefined => {
    const racers = racersOf(runners);
    return racers.length ? { racers, me: racers.findIndex((r) => r.name === KYUN.nick), order: [], car: undefined, grid: false, offline: !!st.offline } : undefined;
  };
  let race = newRace();
  const pose = (): void => {
    if (!race) return;
    const people = peopleOf(runners);
    const at = (nick: string): number => race!.racers.findIndex((r) => r.name === nick);
    race.order = people.map((r) => at(r.who.nick));
    race.car = { l: px(shot.me[0]), t: py(shot.me[1]), r: px(shot.me[2]), b: py(shot.me[3]) };
    people.forEach((r, k) => {
      const t = shot.tags.find((x) => x.nick === r.who.nick);
      Object.assign(race!.racers[at(r.who.nick)]!, {
        rank: k + 1,
        gapMs: r.who === KYUN ? undefined : (Math.abs(r.at) / V) * 1000,
        state: r.state,
        ...spot(r.at),
        forward: r.at,
        ...(t ? { tagX: px(t.x), tagY: py(t.y), distance: t.d } : { distance: Infinity }),
      });
    });
  };
  const state = (): HudState => {
    const people = peopleOf(runners);
    return {
      speedKmh: shot.kmh,
      gear: 6,
      rpm: 7420,
      idleRpm: 1000,
      redlineRpm: 8500,
      electric: false,
      limiter: false,
      nitro: 0.62,
      nitroActive: false,
      gLong: 0,
      gLat: 0,
      drifting: false,
      driftAngleDeg: 0,
      lap: 1,
      totalLaps: 2,
      lapTimeMs: 57_310,
      ...st.hud,
      position: people.findIndex((r) => r.who === KYUN) + 1,
      totalCars: people.length,
    };
  };
  const markers = (): MinimapMarker[] => [...runners.filter(isAi).map((r): MinimapMarker => ({ ...spot(r.at), kind: 'rival' })), { ...spot(0), kind: 'player' }];

  const draw = (dt: number): void => {
    pose();
    room.hud.update(state(), markers(), dt, race);
  };
  const board = (t: number): void => {
    const b = st.board!;
    const now: Table = b.then && (paused ? params.has('after') : t >= b.then.at) ? b.then : b;
    // 달리는 사람의 남은 거리는 줄어든다.
    const rows = now.rows.map((r) => (r.leftM === undefined || paused ? r : { ...r, leftM: Math.max(0, r.leftM - t * V) }));
    const done = rows.filter((r) => !r.ai && r.timeMs !== undefined).length;
    room.setBoard({
      title: now.title,
      sub: now.sub ?? (b.clock === undefined ? SUB : `${b.total}명 중 ${done}명 완주`),
      ...(now.place ? { place: now.place } : {}),
      total: b.total,
      rows,
      ...(b.clock === undefined ? { back: 8 - (paused ? 0 : t % 8) } : { clock: b.clock - (paused ? 0 : t) }),
    });
  };

  /** 종료 시계: 1등은 달리는거북이. */
  const clock = (left: number): void => room.hud.setFinishClock(race2([FIRST, racer(KYUN), racer(DAWN), racer(MINSU)], { nowMs: T(3, 1.124) - left * 1000 }));
  const finish = (t: number): void => {
    const card = st.finish && finishCard(st.finish(t));
    if (!card) return;
    room.hud.setCinema(true);
    room.cinema.update({ letterbox: SHOW.finishBars, title: 0, fade: 0, skippable: false });
    room.cinema.showRoomFinish(card);
  };
  if (st.clock !== undefined && !st.fresh) clock(st.clock + 5);
  finish(0);
  draw(1);
  if (st.board) board(0);
  /** 잠깐 떴다 사라지는 것을 가장 잘 보이는 때에 세운다. */
  const freeze = (root: Element, ms: number): void => {
    for (const a of root.getAnimations({ subtree: true })) {
      a.pause();
      a.currentTime = ms;
    }
  };
  const steps = st.steps?.filter((x) => !paused || !x.live) ?? [];
  const turn = (x: Step): void => {
    runners = x.runners;
    if (x.overtake) room.hud.overtake(x.overtake, false);
    draw(1 / 60);
  };
  window.addEventListener('resize', () => draw(1 / 60));
  if (paused) {
    // 이름표의 크기를 재는 데 한 프레임이 든다.
    await nextFrame();
    await nextFrame();
    for (let i = 0; i < 90; i++) draw(1 / 60);
    for (const x of steps) turn(x);
    if (st.banner) room.hud.notify(st.banner);
    if (st.clock !== undefined) clock(st.clock);
    if (st.quit) room.hud.setQuitNote(0.72);
    freeze(room.root, st.board ? 2000 : steps.length ? 260 : 700);
    // 결승 자막은 다음 프레임에 켜진다. 색종이는 한창 떨어지는 때에.
    await nextFrame();
    await nextFrame();
    freeze(uiRoot.querySelector('.cine')!, 1900);
    document.documentElement.dataset.ready = '1';
    return;
  }
  const t0 = performance.now();
  let last = t0;
  let loop = -1;
  let next = 0;
  const frame = (now: number): void => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = (now - t0) / 1000;
    const k = Math.floor(t / 6);
    if (k !== loop) {
      loop = k;
      next = 0;
      if (steps.length && k > 0) {
        runners = st.runners;
        race = newRace();
      }
      if (st.banner) room.hud.notify(st.banner);
      if (st.finish) room.cinema.clear();
    }
    while (steps[next] && t % 6 > steps[next]!.at) turn(steps[next++]!);
    finish(t % 6);
    if (st.clock !== undefined) clock(st.clock - (t % st.clock));
    if (st.quit) room.hud.setQuitNote(t % 6 < 3 ? 1 - (t % 6) / 3 : undefined);
    if (st.board) board(t % 24);
    draw(dt);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function index(): void {
  const page = h('div', 'hr-index', document.querySelector<HTMLElement>('#ui-root')!);
  h('h1', '', page, '친구 방 주행 · 결승 · 결과 시안');
  for (const s of SECTIONS) {
    h('h2', '', page, s.title);
    const ul = h('ul', '', page);
    for (const [name, st] of Object.entries(s.scenes)) {
      const li = h('li', '', ul);
      h('a', '', li, name).href = `?room=${name}`;
      h('span', '', li, st.what);
    }
  }
}

export async function roomLab(): Promise<void> {
  await document.fonts.ready;
  const name = params.get('room') ?? '';
  const st = SCENES.get(name);
  if (!st) return index();
  // 이름표 폭은 글꼴이 온 뒤에 잰다.
  await Promise.all(['600 16px "Wanted Sans Variable"', '600 16px "Barlow Semi Condensed"', '700 16px "Zalando Sans SemiExpanded Variable"'].map((f) => document.fonts.load(f, '가A1')));
  await show(name, st);
}
