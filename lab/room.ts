import '../src/ui/styles/fonts';
import '../src/ui/styles/global.css';
import '../src/ui/kit/tokens.css';
import '../src/ui/kit/kit.css';
import '../src/ui/menu/menu.css';
import './leaderboard.css';
import '../src/ui/online/aiChip.css';
import './room.css';
import plateAi from './plates/room-ai.jpg';
import plateDuo from './plates/room-duo.jpg';
import plateFull from './plates/room-full.jpg';
import plateSolo from './plates/room-solo.jpg';
import plateTrioAll from './plates/room-trio-all.jpg';
import plateTrioClassGuest from './plates/room-trio-class-guest.jpg';
import plateTrioClassHost from './plates/room-trio-class-host.jpg';
import plateTrioClass from './plates/room-trio-class.jpg';
import plateTrioGuest from './plates/room-trio-guest.jpg';
import plateTrioLost from './plates/room-trio-lost.jpg';
import plateTrioNight from './plates/room-trio-night.jpg';
import plateTrioRain from './plates/room-trio-rain.jpg';
import plateTrio from './plates/room-trio.jpg';
import plateWait from './plates/room-wait.jpg';
import TAGS from './plates/room-tags.json';
import { CARS } from '../src/data/cars';
import { carThumbUrl } from '../src/data/carThumbs';
import { h, svg } from '../src/ui/kit/dom';
import { FocusScope } from '../src/ui/kit/focus';
import { dirFromCode } from '../src/ui/kit/focusNav';
import { button, focusable, stagger } from '../src/ui/kit/parts';
import { PromptBar, keycap, type Prompt } from '../src/ui/kit/promptBar';
import { SEAT_TEXT_COLORS } from './roomRacers';

/*
 * 친구 방 대기실 시안 3차(설계 docs/plans/2026-12-22-friend-rooms-design.md 2-2절): 모든 상태를 가짜 데이터로.
 * 화면 모양은 아직 이 폴더(room.css)에 있다 — 확정하면 src/ui/menu/screens/room.* 로 옮긴다.
 * 방장의 「레이스 설정」은 roomSetup.html, 등급이 정해진 방의 차고는 roomGarage.html.
 * 배경판(lab/plates/room-*.jpg): 실제 게임에서 UI를 걷고 방 사람들의 차를 출발 자리에 세워 찍은 장면
 * (scripts/docs/room-plates.mjs — 준비한 차만 전조등이 켜져 있다). 차 위 이름표 자리도 그 스크립트가 함께 내놓는다(room-tags.json).
 *
 * 주소: /lab/room.html                   상태 목록
 *       ?state=<이름>                    상태 하나(이름은 목록에)
 *       &focus=go|car|setup|invite|ai|chat|seat1…|none   포커스(흰 판) 자리
 * 화면 안에서도 조금 움직인다: Enter로 고르면 이어지는 상태로 넘어가고(NEXT), 한 번 눌러 둔 확인(빼고 출발 · 내보내기 · 나가기)은 포커스를 옮기면 풀린다.
 */

type SeatState = 'host' | 'ready' | 'idle' | 'over' | 'garage' | 'loading' | 'build' | 'lost' | 'racing' | 'ai';

interface Seat {
  nick: string;
  carId: string;
  state: SeatState;
  wins?: number;
  me?: boolean;
  /** 달리는 중: 지금 랩(「2/2랩」). */
  lap?: number;
}

/** 줄 끝 상태 칸. idle = 대기실에 있고 아직 준비하지 않음, over = 방의 등급 제한을 넘는 차를 타고 있어 준비할 수 없음, build = 옛 버전의 게임을 띄워 둔 사람. AI는 이름 앞 칩이 말한다. */
const STATE_TEXT: Record<SeatState, string> = {
  host: '방장',
  ready: '준비 완료',
  idle: '준비 전',
  over: '등급 초과',
  garage: '차 고르는 중',
  loading: '불러오는 중',
  build: '새로 고침 필요',
  lost: '연결 끊김',
  racing: '',
  ai: '',
};
/** 켜진 줄(온 밝기): 방장 · 준비한 사람 · 달리는 사람. 나머지는 닉네임 · 차가 흐리다(내 닉네임만은 늘 온 밝기). */
const lit = (s: SeatState): boolean => s === 'host' || s === 'ready' || s === 'racing';

const LAPS = 2;
const CODE = '482 913';
const LINK = 'https://all-out-gt.vercel.app/?room=482913';

const KYUN: Seat = { nick: 'Kyun', carId: 'lamborghini-aventador-svj', wins: 2, state: 'host' };
const TURTLE: Seat = { nick: '달리는거북이', carId: 'porsche-911-gt3-rs', state: 'ready' };
const MINSU: Seat = { nick: '민수_02', carId: 'nissan-gtr-nismo', wins: 1, state: 'garage' };
const ME_HOST: Seat = { ...KYUN, me: true };
/** 방장 화면의 기본: 한 사람이 아직 차를 고르는 중. */
const HOST_WAIT: readonly Seat[] = [ME_HOST, TURTLE, MINSU];
const HOST_READY: readonly Seat[] = [ME_HOST, TURTLE, { ...MINSU, state: 'ready' }];
/** 가장 긴 닉네임(12자). */
const LONG = '한밤중고속도로드리프트왕';
const EIGHT: readonly Seat[] = [
  ME_HOST,
  TURTLE,
  { ...MINSU, state: 'ready' },
  { nick: '새벽질주', carId: 'mclaren-720s', wins: 3, state: 'ready' },
  { nick: LONG, carId: 'audi-r8-v10', wins: 1, state: 'ready' },
  { nick: '코너킹', carId: 'bmw-m4-csl', state: 'loading' },
  { nick: 'NightOwl', carId: 'porsche-taycan-turbo-gt', wins: 1, state: 'ready' },
  { nick: '바다바람', carId: 'mazda-rx7', state: 'garage' },
];

const PLATES = {
  trio: plateTrio,
  'trio-all': plateTrioAll,
  'trio-guest': plateTrioGuest,
  'trio-night': plateTrioNight,
  'trio-rain': plateTrioRain,
  'trio-lost': plateTrioLost,
  'trio-class': plateTrioClass,
  'trio-class-guest': plateTrioClassGuest,
  'trio-class-host': plateTrioClassHost,
  duo: plateDuo,
  solo: plateSolo,
  wait: plateWait,
  full: plateFull,
  ai: plateAi,
} as const;
type PlateName = keyof typeof PLATES;

interface ChatLine {
  /** 없으면 방이 하는 말(「민수_02 님이 방장이 되었습니다」). */
  nick?: string;
  /** 그새 나간 사람: 말할 때의 자리(이름 색은 그대로 남는다). */
  seat?: number;
  text: string;
}
const TALK: readonly ChatLine[] = [
  { nick: '달리는거북이', text: '눈길 ㄱ?' },
  { nick: '민수_02', text: '차 좀 고르고ㅋㅋ' },
];
/** 한 사람이 보낼 수 있는 가장 긴 말(60자)만 모은 대화. */
const LONG_TALK: readonly ChatLine[] = [
  { nick: '새벽질주', text: '저번 판은 마지막 코너에서 벽만 안 박았어도 이기는 거였는데 너무 아깝네요 이번엔 진짜 천천히 돌겠습니다' },
  { nick: '달리는거북이', text: '이번 판은 눈길로 해 봐요 저번에 비 오는 밤도 재밌었는데 눈길이 훨씬 미끄러워서 다 같이 난리 날 것 같아요' },
  { nick: 'NightOwl', text: '저는 이 차 처음 타 보는데 브레이크를 얼마나 일찍 밟아야 하는지 모르겠어요 혹시 아시는 분 있으면 좀 알려 주세요' },
  { nick: '민수_02', text: '차 고르는 중인데 911이랑 GT-R 중에 뭐가 나을까요 저번에 911 탔다가 코너마다 뒤가 날아가서 고민입니다' },
  { nick: LONG, text: '다들 세팅 끝났어요? 저는 레이싱 라인 켜고 달릴게요 이번 판은 진짜 이깁니다 두고 보세요 지면 다음 판은 뒤에서 출발' },
];
/** 같은 말을 세 명이 나눠 한 것(이름 색은 방에 있는 사람의 것). */
const LONG_TALK_TRIO: readonly ChatLine[] = LONG_TALK.map((line, i) => ({ ...line, nick: HOST_READY[(i + 1) % 3]!.nick }));

/** 주 행동 버튼. band = 빨간 띠가 켜져 있다(지금 누르면 되는 일). */
interface Go {
  label: string;
  /** 말 앞의 닉네임(「민수_02 빼고 출발」): 자리가 모자라면 닉네임만 줄고 할 일은 언제나 남는다. */
  nick?: string;
  /** 버튼 안의 조용한 작은 글(「1명 기다리는 중」). */
  sub?: string;
  band?: boolean;
  check?: boolean;
  busy?: boolean;
  /** 받는 중(0~1): 버튼 바닥에 막대가 찬다. */
  progress?: number;
}

interface View {
  what: string;
  seats: readonly Seat[];
  plate: PlateName;
  /** 이름표를 다는 차(자리 번호). 사람은 네 명까지 모두, 다섯부터는 내 차와 방금 바뀐 차만. AI는 모두(흐리게). */
  tags?: readonly number[];
  tod?: 'day' | 'sunset' | 'night';
  weather?: 'clear' | 'rain';
  setup?: readonly string[];
  /** 방금 바뀐 설정(낱말 번호) — 잠깐 밝다. */
  changed?: number;
  go: Go;
  chat?: readonly ChatLine[];
  /** 지난 말을 이만큼(칸 높이의 배수) 올려 둔 모습. */
  scrolled?: number;
  /** 올려 보는 동안 새 말이 왔다. */
  fresh?: boolean;
  /** 채팅 칸에 치고 있는 글. */
  typing?: string;
  focus?: string;
  /** 한 번 눌러 둔 줄(자리 번호) — 한 번 더 누르면 내보낸다. */
  armed?: number;
  /** Esc를 한 번 눌렀다. */
  leaving?: boolean;
  /** 확인(빼고 출발)이 풀렸을 때의 주 버튼. */
  rest?: Go;
  /** 버튼 위 한 줄(끊김 · 복사 실패) — 주의 색. */
  note?: string;
  /** 버튼 위 한 줄(지금 일어나는 일 · 버튼이 평소와 다른 까닭) — 흰 글자. 둘이 겹치면(등급에 걸림 + 설정이 바뀜) 등급이 먼저다. */
  say?: string;
  /** 혼자 · 링크를 한 번이라도 복사한 뒤: 내 줄 아래 흐린 한 줄. */
  waiting?: boolean;
  /** 주 버튼이 차고로 간다(방에서 못 타는 등급의 차) — 「차 바꾸기」를 따로 두지 않는다. */
  mustSwap?: boolean;
  /** 내 연결이 끊겼다: 목록은 흐려지고 방을 바꾸는 행동은 걷힌다. */
  offline?: boolean;
  /** 복사 실패: 링크를 선택해 둔다. */
  link?: boolean;
}

const SETUP_DRY = ['크레센트 베이 서킷', `${LAPS}랩`, '노을', '맑음'];
const START_WAIT: Go = { label: '출발', sub: '1명 기다리는 중' };
const START: Go = { label: '출발', band: true };
const skip = (nick: string): Go => ({ nick, label: '빼고 출발', band: true });
const READY: Go = { label: '준비', band: true };
const COPY: Go = { label: '초대 링크 복사', band: true };
/** 등급을 정한 방: 설정 줄 끝의 말. 그 등급을 넘는 차를 탄 사람에게는 까닭 한 줄과 차고로 가는 주 버튼. */
const SETUP_A = [...SETUP_DRY, 'A 등급 이하'];
const SETUP_B = [...SETUP_DRY, 'B 등급만'];
const OVER_A = { say: '이 방에서는 S 등급 차를 탈 수 없습니다.', go: { label: 'A 등급 이하 차 고르기', band: true }, mustSwap: true } as const;
const OVER_B = { say: '이 방에서는 B 등급 차만 탈 수 있습니다.', go: { label: 'B 등급 차 고르기', band: true }, mustSwap: true } as const;

const ai = (nick: string, carId: string): Seat => ({ nick, carId, state: 'ai' });

const SECTIONS: readonly { title: string; states: Record<string, View> }[] = [
  {
    title: '방장',
    states: {
      host: { what: '세 명 · 한 사람이 차를 고르는 중(기본)', seats: HOST_WAIT, plate: 'trio', go: START_WAIT, chat: TALK },
      hostSkip: { what: '「출발」을 한 번 눌렀다 — 한 번 더 누르면 빼고 출발', seats: HOST_WAIT, plate: 'trio', go: skip('민수_02'), rest: START_WAIT, chat: TALK },
      hostSkipLong: { what: '같은 순간 · 12자 닉네임 — 닉네임만 줄어든다', seats: [ME_HOST, TURTLE, { ...MINSU, nick: LONG }], plate: 'trio', go: skip(LONG), rest: START_WAIT, chat: TALK.slice(0, 1) },
      hostSkipMany: { what: '같은 순간 · 둘 이상이 준비 전', seats: EIGHT, plate: 'full', tags: [0, 3], go: { label: '2명 빼고 출발', band: true }, rest: { label: '출발', sub: '2명 기다리는 중' }, chat: TALK },
      hostTwo: { what: '둘뿐인데 상대가 준비 전 — 혼자는 출발할 수 없다. 누르면 그 사람 줄이 잠깐 밝아진다', seats: [ME_HOST, { ...TURTLE, state: 'idle' }], plate: 'duo', go: START_WAIT, chat: TALK.slice(0, 1) },
      hostBuild: { what: '한 사람이 옛 버전 — 그 사람은 「새 버전이 나왔습니다」(roomEntry.html?state=update)를 본다', seats: [ME_HOST, TURTLE, { ...MINSU, state: 'build' }], plate: 'trio', go: START_WAIT, chat: TALK },
      hostReady: { what: '모두 준비 완료', seats: HOST_READY, plate: 'trio-all', go: START, chat: [...TALK, { nick: '민수_02', text: 'ㄱㄱ' }] },
      hostNight: { what: '같은 화면 · 밤', seats: HOST_WAIT, plate: 'trio-night', tod: 'night', setup: ['크레센트 베이 서킷', `${LAPS}랩`, '밤', '맑음'], go: START_WAIT, chat: TALK },
      hostPass: { what: '친구 차 통과로 바꾼 방(가장 긴 설정 줄 — 바뀐 낱말은 2.4초 동안 밝다)', seats: HOST_WAIT, plate: 'trio-night', tod: 'night', setup: ['크레센트 베이 서킷', `${LAPS}랩`, '노을', '안개', 'A 등급 이하', '친구 차 통과'], changed: 5, go: START_WAIT, chat: TALK },
      hostRain: { what: '같은 화면 · 낮 · 비', seats: HOST_WAIT, plate: 'trio-rain', tod: 'day', weather: 'rain', setup: ['크레센트 베이 서킷', `${LAPS}랩`, '낮', '비'], go: START_WAIT, chat: TALK },
      hostLimit: {
        what: '모두 준비했는데 이용이 많아 출발이 막혔다(하루 몫의 85%) — 「출발」을 누른 뒤에 뜬다. 오늘/내일은 시계로 고른다(roomEntry.html?state=limit)',
        seats: HOST_READY,
        plate: 'trio-all',
        go: { label: '출발' },
        say: '이용이 많아 내일 오전 9시부터 출발할 수 있습니다.',
        chat: TALK,
      },
      kick: { what: '남의 줄에 포커스', seats: HOST_WAIT, plate: 'trio', go: START_WAIT, chat: TALK, focus: 'seat2' },
      kickAgain: { what: '한 번 눌렀다 — 한 번 더 누르면 내보낸다', seats: HOST_WAIT, plate: 'trio', go: START_WAIT, chat: TALK, focus: 'seat2', armed: 2 },
    },
  },
  {
    title: '손님',
    states: {
      guest: { what: '들어왔다 — 준비 전', seats: [KYUN, { ...TURTLE, me: true, state: 'idle' }, { ...MINSU, state: 'ready' }], plate: 'trio-guest', go: READY, chat: TALK.slice(1) },
      guestReady: { what: '준비 완료 — 버튼은 「준비 취소」', seats: [KYUN, { ...TURTLE, me: true }, { ...MINSU, state: 'ready' }], plate: 'trio-all', go: { label: '준비 취소' }, chat: TALK.slice(1) },
      loading: { what: '트랙과 차를 받는 중', seats: [KYUN, { ...TURTLE, me: true, state: 'loading' }, { ...MINSU, state: 'ready' }], plate: 'trio-guest', go: { label: '불러오는 중 62%', progress: 0.62 }, chat: TALK.slice(1) },
      racing: {
        what: '레이스 중에 들어왔다 — 준비를 미리 눌러 둘 수 있다',
        seats: [
          { ...KYUN, state: 'racing', lap: 2 },
          { ...TURTLE, state: 'racing', lap: 1 },
          { ...MINSU, me: true, wins: 0, state: 'idle' },
        ],
        plate: 'wait',
        tags: [2],
        go: READY,
        say: '지금 레이스 중입니다. 다음 판부터 함께 달립니다.',
        chat: [],
      },
      guestReset: {
        what: '준비했는데 방장이 랩 수를 바꿨다 — 모두의 준비가 풀리고, 바뀐 낱말이 잠깐 밝다',
        seats: [KYUN, { ...TURTLE, me: true, state: 'idle' }, { ...MINSU, state: 'idle' }],
        plate: 'trio-class-host',
        changed: 1,
        go: READY,
        say: '방장이 설정을 바꿨습니다. 다시 준비해 주세요.',
        chat: TALK.slice(1),
      },
      guestClass: {
        what: '방은 「A 등급 이하」인데 내 차는 S 등급 — 차를 골라야 준비할 수 있다',
        seats: [{ ...KYUN, carId: 'audi-r8-v10' }, { ...TURTLE, carId: 'mclaren-720s', me: true, state: 'over' }, { ...MINSU, carId: 'bmw-m4-csl', state: 'ready' }],
        plate: 'trio-class-guest',
        setup: SETUP_A,
        ...OVER_A,
        chat: TALK.slice(1),
      },
    },
  },
  {
    title: '혼자',
    states: {
      alone: { what: '방을 막 만들었다', seats: [{ ...ME_HOST, wins: 0 }], plate: 'solo', go: COPY },
      aloneCopied: { what: '초대 링크를 복사했다 — 그 뒤로 「친구를 기다리는 중」', seats: [{ ...ME_HOST, wins: 0 }], plate: 'solo', go: { label: '복사했습니다', band: true, check: true }, waiting: true },
      aloneCopyFail: { what: '복사 실패 — 링크를 선택해 둔다', seats: [{ ...ME_HOST, wins: 0 }], plate: 'solo', go: COPY, note: '복사하지 못했습니다. Ctrl+C를 눌러 주세요.', link: true },
    },
  },
  {
    title: '여럿 · AI · 등급',
    states: {
      full: {
        what: '여덟 명 — 12자 닉네임 · 등급 섞임',
        seats: EIGHT,
        plate: 'full',
        tags: [0, 3],
        go: { label: '출발', sub: '2명 기다리는 중' },
        chat: [...TALK, { nick: LONG, text: '다들 세팅 끝났어요? 저는 레이싱 라인 켜고 달릴게요 이번 판은 진짜 이깁니다 두고 보세요' }],
      },
      chatFull: {
        what: '모두 60자까지 꽉 채워 말했다 — 몇 줄이 보이는지, 노면 위에서 읽히는지',
        seats: EIGHT,
        plate: 'full',
        tags: [0, 3],
        go: { label: '출발', sub: '2명 기다리는 중' },
        chat: LONG_TALK,
      },
      chatScroll: {
        what: '휠로 지난 말을 올려 보는 중 — 그사이 새 말이 왔다',
        seats: EIGHT,
        plate: 'full',
        tags: [0, 3],
        go: { label: '출발', sub: '2명 기다리는 중' },
        chat: [...TALK, ...LONG_TALK, ...TALK, { nick: 'Kyun', text: '비 오는 밤으로 갈까' }, { nick: '달리는거북이', text: '오 좋지' }, { nick: '민수_02', text: 'ㄱㄱ' }],
        scrolled: 1,
        fresh: true,
      },
      chatFullTrio: { what: '같은 말 · 세 명(차가 크게 선 구도)', seats: HOST_READY, plate: 'trio-all', go: START, chat: LONG_TALK_TRIO },
      chatFullRain: { what: '같은 말 · 낮 · 비(노면이 가장 밝다)', seats: HOST_WAIT, plate: 'trio-rain', tod: 'day', weather: 'rain', setup: ['크레센트 베이 서킷', `${LAPS}랩`, '낮', '비'], go: START_WAIT, chat: LONG_TALK_TRIO },
      ai: {
        what: '사람 둘 + AI 다섯',
        seats: [
          ME_HOST,
          TURTLE,
          ai('Elias Halden', 'mclaren-720s'),
          ai('Camille Wren', 'mercedes-amg-gt-black-series'),
          ai('Ines Quevara', 'bugatti-chiron-super-sport'),
          ai('Mina Tarsik', 'ferrari-812-competizione'),
          ai('Owen Fairlight', 'mercedes-amg-gt-black-series'),
        ],
        plate: 'ai',
        go: START,
        chat: TALK.slice(0, 1),
      },
      aiAdd: { what: '「AI 차 추가」에 포커스 — 설명이 옆에 뜬다', seats: HOST_READY, plate: 'trio-all', go: START, chat: TALK, focus: 'ai' },
      class: {
        what: '방장이 「A 등급 이하」로 정했다 — 설정 줄 끝에 한마디, 모두 A나 B',
        seats: [{ ...ME_HOST, carId: 'audi-r8-v10' }, TURTLE, { ...MINSU, carId: 'bmw-m4-csl', state: 'ready' }],
        plate: 'trio-class',
        setup: SETUP_A,
        go: START,
        chat: TALK,
      },
      hostClass: {
        what: '방장이 S 등급 차를 탄 채 막 그렇게 정했다 — 모두의 준비가 풀렸고, 방장도 차를 골라야 출발할 수 있다',
        seats: [ME_HOST, { ...TURTLE, state: 'idle' }, { ...MINSU, state: 'idle' }],
        plate: 'trio-class-host',
        setup: SETUP_A,
        ...OVER_A,
        chat: TALK,
      },
      hostClassB: {
        what: '같은 순간 · 「B만」 — A 등급 차를 탄 두 사람도 「등급 초과」',
        seats: [ME_HOST, { ...TURTLE, state: 'over' }, { ...MINSU, state: 'over' }],
        plate: 'trio-class-host',
        setup: SETUP_B,
        ...OVER_B,
        chat: TALK,
      },
      fullClass: {
        what: '여덟 명 · 까닭 줄이 붙어 채팅 자리가 가장 좁다(배경은 full과 같은 사진 — 새벽질주의 전조등은 실제로는 꺼진다)',
        seats: EIGHT.map((s) => (s.carId === 'mclaren-720s' ? { ...s, state: 'over' } : s)),
        plate: 'full',
        tags: [0, 3],
        setup: SETUP_A,
        ...OVER_A,
        chat: LONG_TALK,
      },
    },
  },
  {
    title: '채팅 · 나가기 · 끊김',
    states: {
      chat: {
        what: '채팅 치는 중',
        seats: HOST_WAIT,
        plate: 'trio',
        go: START_WAIT,
        chat: [...TALK, { nick: 'Kyun', text: '비 오는 밤으로 갈까' }, { nick: '달리는거북이', text: '오 좋지' }],
        typing: '설정 바꿨어 확인해 봐',
        focus: 'chat',
      },
      chatLeft: {
        what: '민수_02가 나간 뒤 — 지난 말의 이름은 말할 때의 색 그대로',
        seats: [ME_HOST, { ...TURTLE, state: 'idle' }],
        plate: 'duo',
        go: START_WAIT,
        chat: [TALK[0]!, { ...TALK[1]!, seat: 2 }, { nick: '달리는거북이', text: '민수 금방 다시 온대' }],
      },
      leave: { what: 'Esc를 한 번 눌렀다', seats: HOST_WAIT, plate: 'trio', go: START_WAIT, chat: TALK, leaving: true },
      lost: {
        what: '방장이 끊겨 내가 방장이 되었다',
        seats: [
          { ...KYUN, state: 'lost' },
          TURTLE,
          { ...MINSU, me: true, state: 'host' },
        ],
        plate: 'trio-lost',
        go: START_WAIT,
        chat: [...TALK, { text: '방장이 되었습니다.' }],
      },
      lostGuest: {
        what: '같은 순간 · 다른 사람의 화면',
        seats: [
          { ...KYUN, state: 'lost' },
          { ...TURTLE, me: true },
          { ...MINSU, state: 'host' },
        ],
        plate: 'trio-lost',
        go: { label: '준비 취소' },
        chat: [...TALK, { text: '민수_02 님이 방장이 되었습니다.' }],
      },
      offline: { what: '내 연결이 끊겼다 — 다시 잇는 중', seats: [KYUN, { ...TURTLE, me: true }, { ...MINSU, state: 'ready' }], plate: 'trio-all', go: { label: '다시 연결하는 중', busy: true }, note: '연결이 끊겼습니다.', offline: true, chat: [] },
      offlineFail: { what: '다시 잇지 못했다', seats: [KYUN, { ...TURTLE, me: true }, { ...MINSU, state: 'ready' }], plate: 'trio-all', go: { label: '다시 연결', band: true }, note: '다시 연결하지 못했습니다.', offline: true, chat: [] },
    },
  },
];
const STATES = new Map(SECTIONS.flatMap((s) => Object.entries(s.states)));

/** Enter로 이어지는 상태: 〈상태〉.〈누른 것〉 → 상태, 또는 다른 시안 페이지(./로 시작). */
const NEXT: Record<string, string> = {
  'host.go': 'hostSkip',
  'host.seat2': 'kickAgain',
  'kick.seat2': 'kickAgain',
  'full.go': 'hostSkipMany',
  'hostBuild.go': 'hostSkip',
  'guest.go': 'guestReady',
  'guestReady.go': 'guest',
  'alone.go': 'aloneCopied',
  'offlineFail.go': 'offline',
  'hostReady.ai': 'ai',
  'aiAdd.ai': 'ai',
  'host.setup': './roomSetup.html',
  'class.setup': './roomSetup.html?class=a',
  'hostClass.setup': './roomSetup.html?class=a',
  'guestReset.go': 'guestReady',
  'fullClass.setup': './roomSetup.html?class=a',
  'hostClassB.setup': './roomSetup.html?class=b',
  'guestClass.go': './roomGarage.html',
  'fullClass.go': './roomGarage.html',
  'hostClassB.go': './roomGarage.html?class=b',
  'hostClass.go': './roomGarage.html',
};

const params = new URLSearchParams(location.search);
const uiRoot = document.querySelector<HTMLElement>('#ui-root')!;
const plate = document.querySelector<HTMLImageElement>('#lab-plate')!;
const CAR = new Map(CARS.map((c) => [c.id, c]));

function check(parent: Element): void {
  const mark = svg('svg', { viewBox: '0 0 16 16', class: 'rm-check', 'aria-hidden': 'true' }, parent);
  svg('path', { d: 'M3 8.5 6.5 12 13 4.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, mark);
}

/** 방장 표시: 금색 왕관(목록의 「방장」 앞 · 차 위 이름표). */
function crown(parent: Element): void {
  const mark = svg('svg', { viewBox: '0 0 16 16', class: 'rm-crown', 'aria-hidden': 'true' }, parent);
  svg('path', { d: 'M2.6 13h10.8M2.9 10.9h10.2l1.2-6.1-3.5 2.3L8 3 5.2 7.1 1.7 4.8z', fill: 'currentColor', stroke: 'currentColor', 'stroke-width': 1.1, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, mark);
}

/** 숫자와 말이 섞인 짧은 글: 숫자만 숫자 글꼴로(「우승 2번」 · 「2/2랩」). */
function mixedNum(parent: Element, before: string, num: string, after: string): void {
  if (before) h('span', '', parent, before);
  h('span', 'k-num', parent, num);
  h('span', '', parent, after);
}

/**
 * 자리 한 줄: [닉네임 · 우승 n번] [차 · 등급 칩] [상태]. 등급 칩은 방 안의 등급이 섞였을 때만(mixed).
 * color = 그 사람의 자리 색(닉네임 앞 띠 — 채팅의 이름 색과 같다). 혼자이거나 AI면 없다.
 * act = 방장이 이 줄에 할 수 있는 일(남은 사람 「내보내기」 · AI 「빼기」). 있으면 줄이 포커스를 받고, 그때 상태 자리에 칩이 나온다.
 */
function seatRow(parent: Element, s: Seat, opts: { mixed: boolean; alone: boolean; color?: string; act?: string; armed?: boolean; onAct?: () => void }): HTMLElement {
  const car = CAR.get(s.carId)!;
  const cls = `rm-seat${s.me ? ' is-me' : ''}${s.state === 'ai' ? ' is-ai' : ''}${lit(s.state) ? '' : ' is-dim'}${opts.armed ? ' is-armed' : ''}`;
  const item = h('div', 'rm-seats__item', parent);
  item.setAttribute('role', 'listitem');
  const row = opts.act ? focusable(item, cls, '', opts.onAct ?? (() => {})) : h('div', cls, item);
  if (opts.act) row.setAttribute('aria-label', `${s.nick} ${opts.act}`);

  const who = h('span', `rm-seat__who${opts.color ? ' has-color' : ''}`, row);
  if (opts.color) who.style.setProperty('--seat', opts.color);
  if (s.state === 'ai') h('span', 'rm-ai', who, 'AI');
  h('span', 'rm-seat__nick', who, s.nick);
  if (s.wins) mixedNum(h('span', 'rm-seat__wins', who), '우승', String(s.wins), '번');

  const ride = h('span', 'rm-seat__ride', row);
  const thumb = h('img', 'rm-seat__car', ride);
  thumb.src = carThumbUrl(s.carId);
  thumb.alt = car.shortName;
  if (opts.mixed) h('span', 'rm-cls', ride, car.carClass);

  const st = h('span', `rm-seat__state is-${s.state}`, row);
  if (s.lap) mixedNum(st, '', `${s.lap}/${LAPS}`, '랩');
  else if (!opts.alone) {
    // 혼자면 「방장」도 뺀다(나밖에 없다).
    if (s.state === 'ready') check(st);
    if (s.state === 'host') crown(st);
    h('span', '', st, STATE_TEXT[s.state]);
  }
  if (opts.act) {
    const chip = h('span', 'rm-seat__act', row);
    chip.setAttribute('aria-hidden', 'true');
    if (opts.armed) {
      h('span', 'rm-seat__warn', chip, '다시 못 들어옵니다.');
      h('span', '', chip, '한 번 더 누르면 내보냅니다.');
    } else {
      keycap(chip, 'Enter');
      h('span', '', chip, opts.act);
    }
  }
  return item;
}

/** 방 코드: 이름표 + 숫자(숫자 글꼴, 세 자리씩). */
function codeTag(parent: Element, cls = ''): HTMLElement {
  const el = h('span', `rm-code ${cls}`.trim(), parent);
  h('span', 'rm-code__k', el, '초대 코드');
  h('span', 'rm-code__v k-num', el, CODE);
  return el;
}

/** 목록 끝에 더하는 줄(「＋ 초대 링크 복사」 · 「＋ AI 차 추가」). */
function addRow(parent: Element, label: string, onClick: () => void): { row: HTMLElement; btn: HTMLButtonElement } {
  const row = h('div', 'rm-add', parent);
  const btn = focusable(row, 'rm-add__btn', '', onClick);
  const plus = svg('svg', { viewBox: '2 2 12 12', class: 'rm-plus', preserveAspectRatio: 'xMinYMid', 'aria-hidden': 'true' }, btn);
  svg('path', { d: 'M8 2.5v11M2.5 8h11', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3, 'stroke-linecap': 'round' }, plus);
  h('span', '', btn, label);
  return { row, btn };
}

/**
 * 차에 붙는 이름표: 판 없이 닉네임과 표시 하나(준비 완료는 초록 ✓와 전조등, 방장은 금색 왕관)만. 지붕 위가 자리지만, 뒤에 다른 차가 서 있으면(under) 뒤차의 이름처럼 보인다 →
 * 앞 범퍼 아래 노면에 놓는다.
 */
function nameTag(parent: Element, s: Seat, box: readonly number[], under: boolean, alone: boolean): HTMLElement {
  const tag = h('div', `rm-tag${under ? ' is-under' : ''}${s.state === 'ai' ? ' is-ai' : ''}`, parent);
  tag.style.left = `${box[0]}%`;
  tag.style.top = `${under ? box[2]! + 0.9 : box[1]! - 1.1}%`;
  if (s.state === 'ai') h('span', 'rm-ai', tag, 'AI');
  h('span', '', tag, s.nick);
  if (s.state === 'ready') check(tag);
  if (s.state === 'host' && !alone) crown(tag);
  return tag;
}

/**
 * AI 이름표는 지붕 위에 두고, 앞차의 이름표와 겹치면 겹치지 않을 때까지 위로 올린다(앞줄부터 — 자리 순서가 곧 앞뒤 순서).
 * 왼쪽 열(edge)에 조금 걸리면 오른쪽으로 비키고, 많이 걸리면(좁은 창에서 차가 목록 뒤에 있다) 달지 않는다.
 */
function liftTags(all: readonly HTMLElement[], edge: number): void {
  const placed: DOMRect[] = [];
  for (const tag of all) {
    tag.style.margin = '';
    tag.hidden = false;
    let r = tag.getBoundingClientRect();
    if (tag.classList.contains('is-ai')) {
      const shift = Math.max(0, edge + r.height - r.left);
      if (shift > r.width / 4) {
        tag.hidden = true;
        continue;
      }
      tag.style.marginLeft = `${shift}px`;
      r = tag.getBoundingClientRect();
      let up = 0;
      for (let hit = placed.find((o) => clash(r, o)); hit && up < 400; hit = placed.find((o) => clash(r, o))) {
        up += r.bottom - hit.top + 4;
        tag.style.marginTop = `${-up}px`;
        r = tag.getBoundingClientRect();
      }
    }
    placed.push(r);
  }
}
const clash = (a: DOMRect, b: DOMRect): boolean => a.left < b.right + 8 && b.left < a.right + 8 && a.top < b.bottom + 2 && b.top < a.bottom + 2;

let stop: AbortController | null = null;

interface ShowOptions {
  /** 처음 포커스(targets의 이름). */
  focus?: string;
  /** 한 번 눌러 둔 확인이 풀렸다. */
  rested?: boolean;
  /** Esc를 한 번 눌렀다. */
  leaving?: boolean;
  /** 화면 안에서 바뀐 것이라 진입 연출이 없다. */
  quiet?: boolean;
}

function show(name: string, opts: ShowOptions = {}): void {
  const base = STATES.get(name)!;
  const st: View = opts.rested ? { ...base, go: base.rest ?? base.go, armed: undefined, leaving: false } : opts.leaving ? { ...base, leaving: true } : base;
  stop?.abort();
  stop = new AbortController();
  uiRoot.replaceChildren();
  document.title = `${name} — Room Lab`;
  plate.src = PLATES[st.plate];
  const seats = st.seats;

  const root = h('div', 'mn k-root', uiRoot);
  root.dataset.screen = 'room';
  root.dataset.tod = st.tod ?? 'sunset';
  root.dataset.weather = st.weather ?? 'clear';
  const view = h('section', `mn-screen mn-screen--room${st.offline ? ' is-offline' : ''}`, root);
  const bar = new PromptBar(root, 'mn-bar');
  const focus = new FocusScope(root);
  const act = (what: string) => (): void => {
    const next = NEXT[`${name}.${what}`];
    if (!next) return;
    if (next.startsWith('./')) {
      location.assign(next);
      return;
    }
    history.replaceState(null, '', `?state=${next}`);
    params.delete('focus');
    show(next, { quiet: true });
  };

  // 배경판과 같은 덮기(4:3 판을 화면 폭에 맞추고 위아래를 자른다) 위의 좌표.
  const tags = h('div', 'rm-tags', view);
  tags.setAttribute('aria-hidden', 'true');
  const boxes: readonly (readonly number[])[] = TAGS[st.plate];
  const shown = (st.tags ?? seats.map((_, i) => i)).flatMap((seat) => {
    const box = st.plate === 'wait' ? boxes[0] : boxes[seat];
    const s = seats[seat]!;
    return box ? [nameTag(tags, s, box, s.state !== 'ai' && seats.length > 4, seats.length === 1)] : [];
  });

  h('h1', 'k-title mn-head k-enter', view, '친구와 레이스');
  const setup = h('p', 'rm-setup k-enter', view);
  (st.setup ?? SETUP_DRY).forEach((t, i) => {
    if (i > 0) h('span', 'rm-setup__dot', setup, '·');
    h('span', i === st.changed ? 'rm-setup__new' : '', setup, t);
  });

  const me = seats.find((s) => s.me)!;
  const host = me.state === 'host';
  const alone = seats.length === 1;
  const mixed = new Set(seats.map((s) => CAR.get(s.carId)!.carClass)).size > 1;
  const targets: Record<string, HTMLElement | undefined> = {};
  // ?state=full&focus=seat4&armed=1: 아무 줄이나 눌러 둔 모습(긴 닉네임 확인용).
  const armed = st.armed ?? (params.has('armed') && !opts.rested ? Number(params.get('focus')?.slice(4)) : undefined);

  const col = h('div', 'rm-col', view);
  const body = h('div', 'rm-body', col);
  const list = h('div', `rm-seats${alone ? ' is-alone' : ''}${seats.length > 5 ? ' is-many' : ''}`, body);
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', '방에 있는 사람');
  // 자리 색: 들어온 순서대로. 시안은 목록의 순서가 곧 자리다(실제로는 방이 준 자리 번호 — 누가 나가도 남은 사람의 색은 그대로).
  const colors = new Map(seats.filter((s) => s.state !== 'ai').map((s, i) => [s.nick, SEAT_TEXT_COLORS[i]!]));
  seats.forEach((s, i) => {
    const can = host && !s.me && s.state !== 'lost' ? (s.state === 'ai' ? '빼기' : '내보내기') : undefined;
    const item = seatRow(list, s, { mixed, alone, color: alone ? undefined : colors.get(s.nick), act: can, armed: armed === i, onAct: act(`seat${i}`) });
    item.classList.add('k-enter');
    if (can) targets[`seat${i}`] = item.querySelector<HTMLElement>('.k-f')!;
  });

  const people = seats.filter((s) => s.state !== 'ai').length;
  if (!alone && !st.offline) {
    if (people < 8) {
      const { row, btn } = addRow(body, '초대 링크 복사', act('invite'));
      row.classList.add('k-enter');
      targets.invite = btn;
      codeTag(row);
    }
    if (host && seats.length < 8) {
      const { row, btn } = addRow(body, 'AI 차 추가', act('ai'));
      row.classList.add('k-enter');
      targets.ai = btn;
      const hint = h('span', 'rm-add__hint', row);
      h('span', '', hint, '컴퓨터가 운전하는 차입니다.');
      h('span', '', hint, '친구 차는 통과하지만 AI 차는 부딪힙니다.');
    }
  }

  if (st.note || st.say) {
    const note = h('p', `rm-note${st.note ? '' : ' is-plain'} k-enter`, body, st.note ?? st.say);
    note.setAttribute('role', 'status');
    if (st.link) {
      const url = h('span', 'rm-link', body, LINK);
      getSelection()?.selectAllChildren(url);
    }
  }

  // 주 행동: 세 상태 모두 같은 자리 · 같은 크기(혼자 = 초대 링크 복사 · 방장 = 출발 · 손님 = 준비).
  const actions = h('div', 'rm-actions k-enter', body);
  const press = act('go');
  const go = button(
    actions,
    '',
    () => {
      press();
      if (name === 'hostTwo') call();
    },
    'go',
  );
  /** 둘뿐이라 출발할 수 없다: 기다리는 사람의 줄이 잠깐 밝아진다(누구를 기다리는지). */
  const call = (): void => {
    const row = list.querySelector('.rm-seat.is-dim:not(.is-me)');
    row?.classList.add('is-called');
    setTimeout(() => row?.classList.remove('is-called'), 900);
  };
  go.classList.add('rm-go');
  go.classList.toggle('is-quiet', !st.go.band);
  go.classList.toggle('is-busy', !!st.go.busy);
  if (st.go.check) check(go);
  const label = h('span', 'rm-go__label', go);
  if (st.go.nick) h('span', 'rm-go__nick', label, st.go.nick);
  h('span', '', label, st.go.label);
  if (st.go.sub) h('span', 'rm-go__sub', go, st.go.sub);
  if (st.go.progress !== undefined) h('span', 'rm-go__fill', go).style.setProperty('--p', String(st.go.progress));
  targets.go = go;
  if (!st.offline) {
    if (!st.mustSwap) targets.car = button(actions, '차 바꾸기', act('car'));
    if (host) targets.setup = button(actions, '레이스 설정', act('setup'));
  }
  if (alone) {
    // 혼자: 주 행동이 「초대 링크 복사」이고, 말로 불러 줄 코드는 그 아래 한 줄(사용자 2026-12-22 — 코드가 가장 크면 무엇을 누를지 망설인다).
    const invite = h('div', 'rm-invite k-enter', body);
    codeTag(invite, 'rm-code--alone');
    if (st.waiting) h('p', 'rm-waiting', invite, '친구를 기다리는 중');
  }

  const lift = (): void => liftTags(shown, col.getBoundingClientRect().right);
  lift();
  void document.fonts.ready.then(lift);

  const typing = st.typing !== undefined;
  if (st.chat && !st.offline) {
    // 채팅: 왼쪽 열 아래(조작 안내 줄 바로 위), 상자 없이 맨 글자. 새 말이 아래에 붙고, 자리가 모자라면 오래된 말부터 통째로 빠진다.
    const chat = h('aside', 'rm-chat k-enter', col);
    chat.setAttribute('aria-label', '채팅');
    const log = h('div', 'rm-chat__log', chat);
    for (const { nick, seat, text } of [...st.chat].reverse()) {
      const p = h('p', nick ? 'rm-chat__line' : 'rm-chat__line is-room', log);
      if (nick) h('span', 'rm-chat__nick', p, `${nick}:`).style.color = colors.get(nick) ?? SEAT_TEXT_COLORS[seat!]!;
      h('span', '', p, text);
    }
    // 휠로 지난 말을 올려 본다. 끝이 더 있는 쪽만 옅게.
    const edges = (): void => {
      const more = log.scrollHeight - log.clientHeight + log.scrollTop;
      log.classList.toggle('has-older', more > 1);
      log.classList.toggle('has-newer', log.scrollTop < -1);
    };
    log.addEventListener('scroll', edges, { passive: true });
    if (st.scrolled) log.scrollTop = -st.scrolled * log.clientHeight;
    edges();
    void document.fonts.ready.then(edges);
    const input = focusable(chat, `rm-chat__input${typing ? ' is-typing' : ''}${st.chat.length ? '' : ' is-empty'}`, '', act('chat'));
    input.setAttribute('aria-label', '채팅');
    if (typing) {
      h('span', '', input, st.typing);
      h('span', 'rm-caret', input);
    } else {
      keycap(input, 'T');
      h('span', '', input, '채팅');
      if (st.fresh) {
        const fresh = h('span', 'rm-chat__new', input, '새 메시지 ↓');
        log.addEventListener('scroll', () => { if (log.scrollTop > -2) fresh.remove(); }, { passive: true });
        fresh.addEventListener('click', (e) => { e.stopPropagation(); log.scrollTo({ top: 0, behavior: 'smooth' }); });
      }
    }
    targets.chat = input;
  }

  // 조작 안내 줄은 지금 듣는 키만: ↑↓는 줄이 여럿일 때, ←→는 버튼이 나란할 때. 채팅 칸에서는 Enter · Esc가 칸의 것(보내기 · 닫기).
  // 평소 줄에는 「T 채팅」을 적지 않는다 — 칸에 키캡이 있다.
  const rows = Object.keys(targets).some((k) => k !== 'go' && k !== 'car' && k !== 'setup');
  const prompts: Prompt[] = typing
    ? [
        { keys: ['Enter'], label: '보내기' },
        { keys: ['Esc'], label: '닫기' },
      ]
    : st.leaving
      ? [{ keys: ['Esc'], label: '한 번 더 누르면 방에서 나갑니다.' }]
      : [
          ...(rows ? [{ keys: ['↑', '↓'], label: '항목' }] : []),
          ...(targets.car || targets.setup ? [{ keys: ['←', '→'], label: '이동' }] : []),
          ...(st.go.busy ? [] : [{ keys: ['Enter'], label: '선택' }]),
          { keys: ['Esc'], label: '나가기' },
        ];
  bar.set(prompts);
  bar.el.classList.toggle('is-asking', !!st.leaving);
  if (opts.quiet) view.querySelectorAll('.k-enter').forEach((el) => el.classList.remove('k-enter'));
  stagger(view);

  const key = opts.focus ?? params.get('focus') ?? st.focus;
  focus.reset(view, key === 'none' ? false : ((key ? targets[key] : undefined) ?? targets.go!), null, !opts.quiet);

  // 한 번 눌러 둔 확인(빼고 출발 · 내보내기 · 나가기)은 포커스를 옮기면 풀린다.
  if (!opts.rested && (st.rest || armed !== undefined || st.leaving)) {
    const at = focus.current;
    root.addEventListener(
      'focusin',
      () => {
        if (focus.current === at) return;
        const to = Object.keys(targets).find((k) => targets[k] === focus.current);
        queueMicrotask(() => show(name, { focus: to, rested: true, quiet: true }));
      },
      { signal: stop.signal },
    );
  }

  // 시안 키: 방향키 포커스 · Enter 선택 · T 채팅 칸 · Esc 나가기(두 번).
  addEventListener(
    'keydown',
    (e) => {
      if (typing) {
        // 치는 중: 글자는 칸의 것. Enter · Esc는 칸을 닫고, ↑는 주 버튼으로.
        if (e.code !== 'Enter' && e.code !== 'Escape' && e.code !== 'ArrowUp') return;
        e.preventDefault();
        history.replaceState(null, '', '?state=host');
        show('host', { quiet: true, focus: e.code === 'ArrowUp' ? 'go' : 'chat' });
        return;
      }
      const dir = dirFromCode(e.code);
      if (e.code === 'Tab') {
        e.preventDefault();
        focus.tab(e.shiftKey);
      } else if (e.code === 'KeyT' && targets.chat && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        focus.focus(targets.chat);
      } else if (e.code === 'Escape') {
        e.preventDefault();
        if (st.leaving) location.assign('./roomEntry.html?state=menu');
        else show(name, { leaving: true, quiet: true, focus: Object.keys(targets).find((k) => targets[k] === focus.current) });
      } else if (dir === 'up' && focus.current === targets.chat) {
        // 채팅 칸은 폭이 넓어 가까운 버튼이 가운데 것이다 — 언제나 주 버튼으로.
        e.preventDefault();
        focus.focus(targets.go!);
      } else if (dir) {
        e.preventDefault();
        focus.move(dir);
      } else if (e.code === 'Enter' && !e.repeat) {
        e.preventDefault();
        focus.current?.click();
      }
    },
    { signal: stop.signal },
  );
}

function index(): void {
  plate.src = plateTrio;
  const page = h('div', 'lab-index k-root', uiRoot);
  h('h1', 'k-title', page, '친구 방 대기실 시안');
  h('p', 'lab-index__lead', page, '상태를 고르세요. 주소 뒤에 &focus=go · car · setup · invite · ai · chat · seat1 · none');
  for (const s of SECTIONS) {
    const sec = h('section', 'lab-index__sec', page);
    h('h2', 'lab-index__h', sec, s.title);
    const ul = h('ul', 'lab-index__list', sec);
    for (const [name, st] of Object.entries(s.states)) {
      const li = h('li', '', ul);
      h('a', 'lab-index__a', li, name).href = `?state=${name}`;
      h('span', 'lab-index__what', li, st.what);
    }
  }
}

const want = params.get('state');
if (want && STATES.has(want)) show(want);
else index();
