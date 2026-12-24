import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { TIMES_OF_DAY, WEATHERS } from '../../data/conditions';
import { TRACKS } from '../../data/tracks';
import { CHAT_MAX, LAPS_MAX, MSG_MAX_BYTES, parseClient } from './parse';
import type { ClientMsg, RoomConfig } from './protocol';

/** 방이 받는 글자 메시지 검사(브라우저가 보낸 것은 무엇이든 올 수 있다). */

const CONFIG: RoomConfig = { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null, bump: true };

/** 종류마다 정상 하나(꼴이 둘이면 배열). 메시지 종류를 더하면 여기가 타입 검사에 걸리고, 채우면 아래 시험이 검사를 빠뜨린 것을 알린다. */
type Samples = { [T in ClientMsg['t']]: Extract<ClientMsg, { t: T }> | Extract<ClientMsg, { t: T }>[] };
const GOOD = {
  car: { t: 'car', carId: 'porsche-911-gt3-rs', paint: 0x2366c4, carClass: 'S' },
  ready: { t: 'ready', on: true },
  away: { t: 'away', what: 'loading', pct: 62 },
  visible: { t: 'visible', on: false },
  chat: { t: 'chat', text: '차 좀 고르고ㅋㅋ' },
  config: { t: 'config', config: CONFIG },
  ai: [{ t: 'ai', add: true }, { t: 'ai', remove: 3 }],
  kick: { t: 'kick', id: 12_345 },
  start: { t: 'start', without: [7, 12_345] },
  lap: { t: 'lap', laps: 1, distance: 3301.25 },
  finish: { t: 'finish', ms: 151_234.567, bestLapMs: 74_799.5 },
  stop: { t: 'stop', distance: 5120.5 },
  time: { t: 'time', c: 98_765.4 },
  leave: { t: 'leave' },
} satisfies Samples;
const ALL: ClientMsg[] = Object.values(GOOD).flat();
const NAMED = ALL.map((msg) => [JSON.stringify(msg), msg] as const);

const parse = (v: unknown): ClientMsg | undefined => parseClient(JSON.stringify(v));

describe('방 메시지 검사', () => {
  it.each(NAMED)('맞는 메시지는 그대로 읽는다: %s', (_, msg) => {
    expect(parse(msg)).toStrictEqual(msg);
  });

  it.each(NAMED)('모르는 칸은 버린다: %s', (text, msg) => {
    expect(parse({ ...msg, id2: 1, admin: true, constructor: { t: 'leave' } })).toStrictEqual(msg);
    const got = parseClient(`{"__proto__":{"admin":true},${text.slice(1)}`);
    expect(got).toStrictEqual(msg);
    expect(Object.getPrototypeOf(got)).toBe(Object.prototype);
  });

  it('설정 안의 모르는 칸도 버린다', () => {
    expect(parse({ t: 'config', config: { ...CONFIG, ai: 7 } })).toStrictEqual(GOOD.config);
  });

  it.each([
    '', 'p', '{', '{"t":"leave"', 'null', '42', '"leave"', '[]', '[{"t":"leave"}]', '{}', '{"t":null}', '{"t":["leave"]}',
    '{"t":"LEAVE"}', '{"t":"welcome"}', '{"t":"constructor"}', '{"t":"__proto__"}', '{"t":"toString"}', '{"__proto__":{"t":"leave"}}',
  ])('메시지가 아님: %s', (text) => {
    expect(parseClient(text)).toBeUndefined();
  });

  it('값이 무엇이든 던지지 않는다: 칸마다 엉뚱한 값 · 빠진 칸 · 잘린 글', () => {
    const junk = ['null', 'true', '-1', '1.5', '1e999', '""', '"x"', '"\\ud800"', '[]', '[[]]', '{}', '{"length":1}'];
    for (const [text, msg] of NAMED) {
      for (let n = 0; n < text.length; n++) expect(parseClient(text.slice(0, n)), text.slice(0, n)).toBeUndefined();
      const fields = Object.entries(msg);
      for (const [key] of fields) {
        const rest = fields.filter(([k]) => k !== key).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`);
        for (const j of junk) expect(() => parseClient(`{${[...rest, `"${key}":${j}`].join()}}`)).not.toThrow();
        if (key !== 'pct') expect(parseClient(`{${rest.join()}}`), `${text}에서 ${key} 빠짐`).toBeUndefined();
      }
    }
  });

  it('1KB까지만(글자 수가 아니라 UTF-8 바이트)', () => {
    const pad = (fill: string, bytes: number): string => {
      const head = '{"t":"leave","x":"';
      const size = new TextEncoder().encode(fill).length;
      const room = bytes - head.length - 2;
      return `${head}${fill.repeat(Math.floor(room / size))}${'a'.repeat(room % size)}"}`;
    };
    for (const fill of ['a', 'é', '가', '😀']) {
      const full = pad(fill, MSG_MAX_BYTES);
      expect(new TextEncoder().encode(full).length).toBe(1024);
      expect(parseClient(full), fill).toStrictEqual({ t: 'leave' });
      expect(parseClient(pad(fill, MSG_MAX_BYTES + 1)), fill).toBeUndefined();
    }
  });
});

describe('칸마다의 범위', () => {
  it.each<[string, unknown]>([
    ['기본 색', { ...GOOD.car, paint: null }],
    ['색 0', { ...GOOD.car, paint: 0 }],
    ['색 0xFFFFFF', { ...GOOD.car, paint: 0xffffff }],
    ['방이 모르는 차', { ...GOOD.car, carId: 'x'.repeat(32) }],
    ['준비 취소', { t: 'ready', on: false }],
    ['돌아옴', { t: 'away', what: null }],
    ['차고', { t: 'away', what: 'garage' }],
    ['0%', { t: 'away', what: 'loading', pct: 0 }],
    ['100%', { t: 'away', what: 'loading', pct: 100 }],
    ['퍼센트를 모르는 불러오는 중', { t: 'away', what: 'loading' }],
    ['방을 보고 있음', { t: 'visible', on: true }],
    ['1랩', { t: 'config', config: { ...CONFIG, laps: 1 } }],
    ['5랩 · 등급 둘 · 24자 트랙', { t: 'config', config: { ...CONFIG, laps: LAPS_MAX, classes: ['A', 'B'], trackId: 'x'.repeat(24) } }],
    ['그냥 지나가기', { t: 'config', config: { ...CONFIG, bump: false } }],
    ['등급 여덟(24자까지)', { t: 'config', config: { ...CONFIG, classes: [...'abcdefg', 'x'.repeat(24)] } }],
    ['AI 0번', { t: 'ai', remove: 0 }],
    ['AI 7번', { t: 'ai', remove: 7 }],
    ['모두 준비', { t: 'start', without: [] }],
    ['여덟 명 빼기', { t: 'start', without: [1, 2, 3, 4, 5, 6, 7, 8] }],
    ['마지막 랩', { t: 'lap', laps: 5, distance: 17_000 }],
    ['출발선 뒤에서 포기', { t: 'stop', distance: -1000 }],
    ['출발선 뒤로 돌아가 있는 랩', { ...GOOD.lap, distance: -0.1 }],
    ['1랩 판(최고 랩 = 기록, 더하기 오차 1ms까지)', { t: 'finish', ms: 74_800, bestLapMs: 74_801 }],
    ['한 시간 기록', { t: 'finish', ms: 3_600_000, bestLapMs: 0.5 }],
    ['벽시계로 잰 시각', { t: 'time', c: 1_797_897_600_000 }],
  ])('받는다: %s', (_, msg) => {
    expect(parse(msg)).toStrictEqual(msg);
  });

  it.each<[string, unknown]>([
    ['빈 차 id', { ...GOOD.car, carId: '' }],
    ['33자 차 id', { ...GOOD.car, carId: 'x'.repeat(33) }],
    ['25자 등급', { ...GOOD.car, carClass: 'x'.repeat(25) }],
    ['등급 없음(null)', { ...GOOD.car, carClass: null }],
    ['음수 색', { ...GOOD.car, paint: -1 }],
    ['색 0x1000000', { ...GOOD.car, paint: 0x1000000 }],
    ['정수가 아닌 색', { ...GOOD.car, paint: 1.5 }],
    ['글자 색', { ...GOOD.car, paint: '2366c4' }],
    ['준비 1', { t: 'ready', on: 1 }],
    ['보고 있음 글자', { t: 'visible', on: 'true' }],
    ['모르는 자리 비움', { t: 'away', what: 'lunch' }],
    ['−1%', { ...GOOD.away, pct: -1 }],
    ['101%', { ...GOOD.away, pct: 101 }],
    ['퍼센트 null', { ...GOOD.away, pct: null }],
    ['숫자 채팅', { t: 'chat', text: 42 }],
    ['설정 배열', { t: 'config', config: [CONFIG] }],
    ['0랩', { t: 'config', config: { ...CONFIG, laps: 0 } }],
    ['6랩', { t: 'config', config: { ...CONFIG, laps: 6 } }],
    ['2.5랩', { t: 'config', config: { ...CONFIG, laps: 2.5 } }],
    ['25자 트랙', { t: 'config', config: { ...CONFIG, trackId: 'x'.repeat(25) } }],
    ['25자 시간대', { t: 'config', config: { ...CONFIG, timeOfDay: 'x'.repeat(25) } }],
    ['25자 날씨', { t: 'config', config: { ...CONFIG, weather: 'x'.repeat(25) } }],
    ['25자 방 등급', { t: 'config', config: { ...CONFIG, classes: ['A', 'x'.repeat(25)] } }],
    ['등급 칸 빠진 설정', { t: 'config', config: { ...CONFIG, classes: undefined } }],
    ['아무 차도 고를 수 없는 설정(빈 등급 목록)', { t: 'config', config: { ...CONFIG, classes: [] } }],
    ['겹친 등급', { t: 'config', config: { ...CONFIG, classes: ['A', 'B', 'A'] } }],
    ['등급 아홉', { t: 'config', config: { ...CONFIG, classes: [...'abcdefghi'] } }],
    ['목록이 아닌 등급', { t: 'config', config: { ...CONFIG, classes: 'A' } }],
    ['글자가 아닌 등급', { t: 'config', config: { ...CONFIG, classes: ['A', null] } }],
    ['부딪히기 칸 빠진 설정(옛 탭)', { t: 'config', config: { ...CONFIG, bump: undefined } }],
    ['부딪히기 1', { t: 'config', config: { ...CONFIG, bump: 1 } }],
    ['AI 더하기 false', { t: 'ai', add: false }],
    ['AI 더하기와 빼기를 같이', { t: 'ai', add: true, remove: 1 }],
    ['AI −1번', { t: 'ai', remove: -1 }],
    ['AI 8번', { t: 'ai', remove: 8 }],
    ['AI 1.5번', { t: 'ai', remove: 1.5 }],
    ['0번 내보내기', { t: 'kick', id: 0 }],
    ['1.5번 내보내기', { t: 'kick', id: 1.5 }],
    ['정수로 셀 수 없는 번호', { t: 'kick', id: 2 ** 53 }],
    ['글자 번호', { t: 'kick', id: '7' }],
    ['아홉 명 빼기', { t: 'start', without: [1, 2, 3, 4, 5, 6, 7, 8, 9] }],
    ['같은 사람을 두 번 빼기', { t: 'start', without: [7, 7] }],
    ['정수가 아닌 사람 빼기', { t: 'start', without: [7, 1.5] }],
    ['배열이 아닌 빼기', { t: 'start', without: { length: 0 } }],
    ['0랩 마침', { ...GOOD.lap, laps: 0 }],
    ['6랩 마침', { ...GOOD.lap, laps: 6 }],
    ['1km 넘게 뒤에서 마친 랩', { ...GOOD.lap, distance: -1000.1 }],
    ['1km 넘게 뒤에서 포기', { t: 'stop', distance: -1000.1 }],
    ['너무 먼 거리', { t: 'stop', distance: 100_001 }],
    ['기록 0', { t: 'finish', ms: 0, bestLapMs: 0.5 }],
    ['한 시간 넘는 기록', { ...GOOD.finish, ms: 3_600_001 }],
    ['최고 랩 0', { ...GOOD.finish, bestLapMs: 0 }],
    ['기록보다 긴 최고 랩', { t: 'finish', ms: 74_800, bestLapMs: 74_801.1 }],
    ['음수 시각', { t: 'time', c: -1 }],
  ])('받지 않는다: %s', (_, msg) => {
    expect(parse(msg)).toBeUndefined();
  });

  it.each(['{"t":"lap","laps":1,"distance":1e999}', '{"t":"stop","distance":1e999}', '{"t":"finish","ms":1e999,"bestLapMs":1}', '{"t":"finish","ms":1,"bestLapMs":1e999}', '{"t":"time","c":1e999}', '{"t":"away","what":"loading","pct":1e999}'])(
    '무한대로 읽히는 수는 받지 않는다: %s',
    (text) => {
      expect(parseClient(text)).toBeUndefined();
    },
  );

  it('퍼센트는 불러오는 중에만 싣고 정수로 반올림한다(다른 때 온 것은 무엇이든 버리고 메시지는 받는다)', () => {
    expect(parse({ t: 'away', what: 'loading', pct: 61.5 })).toStrictEqual({ t: 'away', what: 'loading', pct: 62 });
    for (const what of ['garage', null]) {
      for (const pct of [40, 101, null, 'x']) expect(parse({ t: 'away', what, pct })).toStrictEqual({ t: 'away', what });
    }
  });

  it.each(['<img src=x onerror=1>', 'car a', 'car/../a', '차', 'a\u202eb', 'a\n', '"', ''])('id에는 영문 · 숫자 · . _ - 만 받는다: %j', (id) => {
    for (const key of ['carId', 'carClass']) expect(parse({ ...GOOD.car, [key]: id }), key).toBeUndefined();
    for (const key of ['trackId', 'timeOfDay', 'weather']) expect(parse({ t: 'config', config: { ...CONFIG, [key]: id } }), key).toBeUndefined();
    expect(parse({ t: 'config', config: { ...CONFIG, classes: ['A', id] } })).toBeUndefined();
  });

  it('게임의 차 · 트랙 · 시간대 · 날씨 · 등급 id는 모두 지난다(막히는 id가 생기면 방에서만 조용히 안 된다)', () => {
    for (const { id, carClass } of CARS) {
      expect(parse({ ...GOOD.car, carId: id, carClass }), id).toBeDefined();
      expect(parse({ t: 'config', config: { ...CONFIG, classes: [carClass] } }), carClass).toBeDefined();
    }
    for (const { id } of TRACKS) expect(parse({ t: 'config', config: { ...CONFIG, trackId: id } }), id).toBeDefined();
    for (const timeOfDay of TIMES_OF_DAY) expect(parse({ t: 'config', config: { ...CONFIG, timeOfDay } }), timeOfDay).toBeDefined();
    for (const weather of WEATHERS) expect(parse({ t: 'config', config: { ...CONFIG, weather } }), weather).toBeDefined();
  });
});

describe('채팅 글 다듬기', () => {
  /** 코드 포인트로 글자를 만든다(보이지 않는 글자를 소스에 그대로 두지 않는다). */
  const cp = (...codes: number[]): string => String.fromCodePoint(...codes);
  const ZWJ = 0x200d;
  const VS16 = 0xfe0f;
  const chat = (text: string): string | undefined => {
    const m = parse({ t: 'chat', text });
    return m?.t === 'chat' ? m.text : undefined;
  };

  it('풀어 쓴 자모는 완성형으로, 앞뒤 공백은 뗀다(가운데 공백은 그대로)', () => {
    expect(chat(`  ${cp(0x1100, 0x1161)}자  ㄱㄱ${cp(0x3000)}`)).toBe('가자  ㄱㄱ');
  });

  it.each<[string, number]>([
    ['줄바꿈', 0x0a], ['탭', 0x09], ['널', 0x00], ['지우기', 0x7f], ['다음 줄', 0x85], ['줄 나눔', 0x2028], ['문단 나눔', 0x2029],
    ['방향 뒤집기(RLO)', 0x202e], ['방향 끼움(LRE)', 0x202a], ['방향 가둠(LRI)', 0x2066], ['방향 가둠 끝(PDI)', 0x2069], ['방향 표시(RLM)', 0x200f],
    ['폭 없는 공백', 0x200b], ['폭 없는 떼기', 0x200c], ['글자 사이의 이모지 이음', ZWJ], ['단어 이음', 0x2060], ['BOM', 0xfeff],
    ['보이지 않는 하이픈', 0xad], ['한글 채움', 0x3164], ['글자에 붙은 이모지 꼴 표시', VS16], ['꼬리표 글자', 0xe0041], ['짝 없는 대리 문자', 0xd800],
    ['빈 점자', 0x2800], ['물건 자리', 0xfffc],
  ])('%s은(는) 지운다', (_, code) => {
    expect(chat(`출${cp(code)}발`)).toBe('출발');
    expect(chat(cp(code, code))).toBeUndefined();
  });

  it('보이지 않는 글자가 갈라놓은 자모도 지운 뒤 완성형이 된다', () => {
    expect(chat(cp(0x1100, 0x200b, 0x1161))).toBe('가');
  });

  it.each<[string, string]>([
    ['가족(이음 셋)', cp(0x1f468, ZWJ, 0x1f469, ZWJ, 0x1f467, ZWJ, 0x1f466)],
    ['살색 + 이음 + 꼴 표시', cp(0x1f3c3, 0x1f3fd, ZWJ, 0x2642, VS16)],
    ['불타는 하트', cp(0x2764, VS16, ZWJ, 0x1f525)],
    ['빨간 하트', cp(0x2764, VS16)],
    ['체커기', cp(0x1f3c1)],
    ['태극기', cp(0x1f1f0, 0x1f1f7)],
    ['숫자 단추', cp(0x31, VS16, 0x20e3)],
  ])('이모지는 깨지지 않는다: %s', (_, emoji) => {
    expect(chat(emoji)).toBe(emoji);
    expect(chat(`ㄱㄱ${emoji}!`)).toBe(`ㄱㄱ${emoji}!`);
  });

  it('이모지 뒤에 매달린 이음은 지운다', () => {
    expect(chat(`${cp(0x1f3c1, ZWJ)}출발`)).toBe(`${cp(0x1f3c1)}출발`);
    expect(chat(cp(0x1f3c1, ZWJ, ZWJ, 0x1f525))).toBe(cp(0x1f3c1, 0x1f525));
  });

  it('한 글자에 쌓은 결합 문자는 셋까지만 둔다(60자를 다 쌓으면 위의 채팅 줄들을 덮는다)', () => {
    const marks = (n: number): string => cp(0x0336).repeat(n);
    expect(chat(`ㄱ${marks(3)}`)).toBe(`ㄱ${marks(3)}`);
    expect(chat(`ㄱ${marks(4)}ㄴ${marks(100)}!`)).toBe(`ㄱ${marks(3)}ㄴ${marks(3)}!`);
    // 폭 없는 글자로 끊어 쌓아도 같다
    expect(chat(`ㄱ${(marks(3) + cp(0x200b)).repeat(5)}`)).toBe(`ㄱ${marks(3)}`);
    // 줄인 뒤에 60자를 센다
    expect(chat(`ㄱ${marks(70)}${'가'.repeat(56)}`)).toBe(`ㄱ${marks(3)}${'가'.repeat(56)}`);
  });

  it.each<[string, string, string]>([
    ['숫자 단추', cp(0x31, VS16, 0x20e3), cp(0x31, VS16, 0x20e3)],
    ['태국어', cp(0x0e17, 0x0e35, 0x0e48), cp(0x0e17, 0x0e35, 0x0e48)],
    ['풀어 쓴 베트남어', cp(0x65, 0x0302, 0x0301), cp(0x1ebf)],
  ])('제 몫을 하는 결합 문자는 그대로다: %s', (_, raw, want) => {
    expect(chat(raw.repeat(3))).toBe(want.repeat(3));
  });

  it('빈 글은 받지 않는다', () => {
    for (const text of ['', '   ', '\n\t', cp(0x3000, 0xa0)]) expect(chat(text), JSON.stringify(text)).toBeUndefined();
  });

  it('60자까지 두고 넘는 뒤는 자른다(이모지 하나 = 한 글자)', () => {
    expect(CHAT_MAX).toBe(60);
    for (const c of ['가', '😀']) {
      expect(chat(c.repeat(60))).toBe(c.repeat(60));
      expect(chat(c.repeat(61))).toBe(c.repeat(60));
    }
    // 지울 글자는 세지 않는다
    expect(chat(`${cp(0x200b).repeat(20)}${'가'.repeat(60)}`)).toBe('가'.repeat(60));
  });

  it('자른 끝에 공백이나 이모지 이음이 매달리지 않는다', () => {
    expect(chat(`${'가'.repeat(59)} 나`)).toBe('가'.repeat(59));
    expect(chat(`${'가'.repeat(58)}${cp(0x1f468, ZWJ, 0x1f469)}`)).toBe(`${'가'.repeat(58)}${cp(0x1f468)}`);
  });

  it('잘리지 않는 글은 다시 다듬어도 그대로다', () => {
    for (const raw of [` a${cp(ZWJ)}b `, cp(0x1f468, ZWJ, 0x1f469), cp(0x0958), cp(0x1100, 0x3164, 0x1161), `ㄱ${cp(0x0301, 0x0336).repeat(9)}`]) {
      const once = chat(raw)!;
      expect(chat(once)).toBe(once);
    }
  });
});
