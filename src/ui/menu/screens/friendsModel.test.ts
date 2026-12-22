import { describe, expect, it } from 'vitest';
import type { RoomEnd } from '../../../online/room/client';
import type { RoomView } from '../../../online/room/protocol';
import type { RoomLinkView } from '../../online/menuRoom';
import { digitOf, EMPTY, entryOf, eraseDigit, typeDigit, type CodeField, type EndText } from './friendsModel';

const key = (value: string, code: string, shiftKey = false): string | undefined => digitOf({ key: value, code, shiftKey });

describe('숫자 키', () => {
  it('글자 줄과 숫자판의 숫자를 값으로 읽는다', () => {
    expect(key('4', 'Digit4')).toBe('4');
    expect(key('4', 'Numpad4')).toBe('4');
    expect(key('0', '')).toBe('0');
  });

  it('값이 숫자가 아니어도 숫자 키면 읽는다: Num Lock이 꺼진 숫자판, 숫자를 Shift로 치는 자판, 한글 입력기가 가로챈 키', () => {
    expect(key('ArrowLeft', 'Numpad4')).toBe('4');
    expect(key('&', 'Digit1')).toBe('1');
    expect(key('1', 'Digit1', true)).toBe('1');
    expect(key('Process', 'Digit7')).toBe('7');
  });

  it('기호와 글자는 숫자가 아니다', () => {
    expect(key('!', 'Digit1', true)).toBeUndefined();
    expect(key('t', 'KeyT')).toBeUndefined();
    expect(key('ㅅ', 'KeyT')).toBeUndefined();
    expect(key('F1', 'F1')).toBeUndefined();
    expect(key('Enter', 'NumpadEnter')).toBeUndefined();
  });
});

describe('초대 코드 칸', () => {
  const after = (field: CodeField, digits: string): CodeField => [...digits].reduce(typeDigit, field);

  it('여섯 자리까지 받고, 지우기는 끝 숫자부터', () => {
    expect(after(EMPTY, '482913').digits).toBe('482913');
    expect(after(EMPTY, '4829135').digits).toBe('482913');
    expect(eraseDigit(after(EMPTY, '482')).digits).toBe('48');
    expect(eraseDigit(EMPTY)).toEqual(EMPTY);
  });

  it('없는 코드는 견주어 보게 남기고, 다음 숫자는 새 코드의 첫 숫자다', () => {
    const wrong: CodeField = { digits: '482931', wrong: true };
    expect(typeDigit(wrong, '5')).toEqual({ digits: '5', wrong: false });
    // 끝 숫자만 틀렸으면 지우고 고쳐 친다
    expect(after(eraseDigit(wrong), '3')).toEqual({ digits: '482933', wrong: false });
  });
});

/** 방에 섰던 적이 있는 모습에만 있다(꼴은 보지 않는다). */
const ROOM = {} as RoomView;
const off = (why: Exclude<RoomEnd, 'left'>, more: Partial<RoomLinkView> & { retryAfterSec?: number } = {}): RoomLinkView => {
  const { retryAfterSec, ...view } = more;
  return { code: '482913', you: null, room: null, link: { at: 'off', why, ...(retryAfterSec !== undefined && { retryAfterSec }) }, ...view };
};
/** 한국 시각 2026-12-23 오후 3시. */
const NOON = Date.UTC(2026, 11, 23, 6);
const end = (view: RoomLinkView, now = NOON): EndText => {
  const at = entryOf(view, now);
  if (at.at !== 'end') throw new Error(at.at);
  return at.end;
};
const say = (view: RoomLinkView, now?: number): string => [end(view, now).title, ...end(view, now).more].join(' / ');

describe('들어가기 화면이 보일 것', () => {
  const link = (l: RoomLinkView['link'], more: Partial<RoomLinkView> = {}): RoomLinkView => ({ code: '482913', you: null, room: null, ...more, link: l });

  it('방이 없으면 들어가기, 들어가는 중이면 기다림, 방에 섰으면 대기실', () => {
    expect(entryOf(null, NOON).at).toBe('form');
    expect(entryOf(link({ at: 'entering' }), NOON).at).toBe('wait');
    expect(entryOf(link({ at: 'on' }, { room: ROOM }), NOON).at).toBe('room');
    // 방에 선 뒤의 끊김은 대기실이 알린다
    expect(entryOf(link({ at: 'again', tries: 2, nextAt: 5000 }, { room: ROOM }), NOON).at).toBe('room');
    expect(entryOf(off('offline', { room: ROOM }), NOON).at).toBe('room');
  });

  it('로그인을 기다리는 초대는 대기실 쪽으로 보낸다(로그인 문이 계정 카드를 연다). 있던 방에서 로그아웃된 것은 까닭이 먼저다', () => {
    expect(entryOf(off('login'), NOON).at).toBe('room');
    expect(entryOf(off('login', { room: ROOM }), NOON).at).toBe('end');
  });

  it('처음 잇기가 한 번 실패한 것은 말없이 다시 하고, 두 번째도 실패하면 서버에 연결할 수 없다고 알린다', () => {
    expect(entryOf(link({ at: 'again', tries: 1, nextAt: 5000 }), NOON).at).toBe('wait');
    expect(entryOf(link({ at: 'again', tries: 1, nextAt: null }), NOON).at).toBe('wait');
    expect(end(link({ at: 'again', tries: 2, nextAt: 5000 }))).toEqual(end(off('offline')));
    // 다시 해 보는 동안은 기다림이다(「다시 시도」의 막대)
    expect(entryOf(link({ at: 'again', tries: 2, nextAt: null }), NOON).at).toBe('wait');
  });
});

describe('끝난 까닭의 문구와 할 일(설계 2-6)', () => {
  it('확정한 문구 그대로', () => {
    const rows: [RoomLinkView, string, string, string][] = [
      [off('missing'), '방을 찾을 수 없습니다 / 이미 닫힌 방일 수 있습니다. / 친구에게 새 초대 링크를 받거나 방을 직접 만들어 보세요.', '방 만들기', 'create'],
      [off('full'), '방이 가득 찼습니다 / 한 방에는 8명까지 들어갈 수 있습니다. / 자리가 나면 다시 시도해 주세요.', '다시 시도', 'retry'],
      [off('kicked', { room: ROOM }), '방장이 나를 방에서 내보냈습니다 / 이 방에는 다시 들어갈 수 없습니다.', '방 만들기', 'create'],
      [off('replaced', { room: ROOM }), '다른 창이나 PC에서 같은 계정으로 들어왔습니다 / 같은 계정으로는 한 곳에서만 달릴 수 있습니다. / 이 창에서 이어서 하려면 아래 버튼을 눌러 주세요.', '여기서 계속', 'retry'],
      [off('version', { room: ROOM }), '게임이 새 버전으로 바뀌었습니다 / 새로 고침하면 이 방으로 바로 돌아옵니다.', '새로 고침', 'reload'],
      [off('login', { room: ROOM }), '로그아웃되어 방에서 나왔습니다 / 다시 로그인하면 이 방으로 돌아옵니다.', '로그인', 'login'],
      // 이미 바뀐 계정으로 로그인되어 있다: 로그아웃됐다거나 다시 로그인하라고 하지 않는다
      [off('account', { room: ROOM }), '계정이 바뀌어 방에서 나왔습니다 / 지금 계정으로 다시 들어갈 수 있습니다.', '다시 들어가기', 'retry'],
    ];
    for (const [view, text, label, act] of rows) expect([say(view), end(view).label, end(view).act]).toEqual([text, label, act]);
  });

  it('내보내진 방에 다시 들어가려 한 것은 방금 내보내진 것과 다르다', () => {
    expect(say(off('kicked'))).toBe('이 방에는 다시 들어갈 수 없습니다 / 방장이 내보낸 적이 있는 방입니다.');
    expect(end(off('kicked')).act).toBe('create');
  });

  it('들어가다가 계정이 바뀐 것을 알았으면 방에서 나온 것이 아니다', () => {
    expect(say(off('account'))).toBe('계정이 바뀌었습니다 / 지금 계정으로 다시 들어갈 수 있습니다.');
    expect([end(off('account')).label, end(off('account')).act]).toEqual(['다시 들어가기', 'retry']);
  });

  it('오늘 몫이 다 찼으면 새 방과 들어가기를 갈라 말하고, 풀리는 날은 시계로 고른다', () => {
    const solo = '혼자 하는 레이스는 지금도 할 수 있습니다.';
    expect(say(off('budget', { code: null }))).toBe(`이용이 많아 지금은 새 방을 만들 수 없습니다 / 내일 오전 9시부터 다시 만들 수 있습니다. / ${solo}`);
    expect(say(off('budget'))).toBe(`이용이 많아 지금은 방에 들어갈 수 없습니다 / 내일 오전 9시부터 다시 할 수 있습니다. / ${solo}`);
    expect(say(off('budget'), Date.UTC(2026, 11, 22, 23, 59))).toContain('오늘 오전 9시');
    expect(end(off('budget')).act).toBe('menu');
  });

  it('새 방을 만들다 새 버전이 나왔으면 돌아올 방이 없으니 돌아온다고 하지 않는다', () => {
    expect(end(off('version', { code: null })).more).toEqual([]);
    expect(end(off('version', { code: null })).act).toBe('reload');
  });

  it('방이 닫힌 까닭을 가른다: 오래 쉬었거나, 6시간이 다 됐다(방금까지 달리던 방에 레이스가 없었다고 하지 않는다)', () => {
    const more = '새 방을 만들면 친구를 다시 초대할 수 있습니다.';
    expect(say(off('idle', { room: ROOM }))).toBe(`오랫동안 레이스가 없어 방이 닫혔습니다 / ${more}`);
    expect(say(off('expired', { room: ROOM }))).toBe(`방이 열린 지 6시간이 지나 닫혔습니다 / ${more}`);
    for (const why of ['idle', 'expired'] as const) expect(end(off(why, { room: ROOM })).act).toBe('create');
  });

  it('서버 쪽 까닭은 모두 한 문구이고 다시 해 볼 수 있다', () => {
    for (const why of ['server', 'auth', 'offline'] as const) {
      expect(say(off(why)), why).toBe('서버에 연결할 수 없습니다 / 잠시 뒤 다시 시도해 주세요. / 혼자 하는 레이스는 지금도 할 수 있습니다.');
      expect(end(off(why)).act).toBe('retry');
    }
  });

  it('너무 자주 시도했으면 언제 다시 되는지 말한다', () => {
    expect(say(off('limited', { retryAfterSec: 600 }))).toBe('지금은 방에 들어갈 수 없습니다 / 10분 뒤 다시 시도해 주세요.');
    expect(say(off('limited', { code: null, retryAfterSec: 3600 }))).toBe('지금은 새 방을 만들 수 없습니다 / 1시간 뒤 다시 시도해 주세요.');
    expect(say(off('limited'))).toContain('잠시 뒤 다시 시도해 주세요.');
  });

  it('모든 까닭에 제목과 할 일이 있고, 온점은 설명에만 있다. 쓰지 않기로 한 말이 없다', () => {
    const whys: Exclude<RoomEnd, 'left'>[] = ['replaced', 'version', 'kicked', 'idle', 'expired', 'budget', 'flood', 'full', 'missing', 'auth', 'account', 'limited', 'server', 'offline'];
    const views = whys.flatMap((why) => [off(why), off(why, { room: ROOM }), off(why, { code: null })]);
    for (const view of [...views, off('login', { room: ROOM })].filter((v) => entryOf(v, NOON).at === 'end')) {
      const { title, more, label } = end(view);
      expect(title).toMatch(/[가-힣]$/);
      expect(label).toMatch(/[가-힣]$/);
      for (const line of more) expect(line).toMatch(/\.$/);
      expect([title, label, ...more].join()).not.toMatch(/로비|호스트|고스트|무료|한도|사용량/);
    }
  });
});
