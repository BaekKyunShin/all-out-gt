import { describe, expect, it } from 'vitest';
import type { RoomLinkView } from './roomLink';
import { roomToReturn, roomUrl, watchRoom } from './roomPage';

const CODE = '482913';
const view = (link: RoomLinkView['link'], code: string | null = CODE): RoomLinkView => ({ code, link, you: null, room: null });
const off = (why: Extract<RoomLinkView['link'], { at: 'off' }>['why'], code: string | null = CODE): RoomLinkView => view({ at: 'off', why }, code);
const HOME = 'https://all-out-gt.vercel.app/play/';

describe('roomToReturn — 페이지를 다시 열면 돌아갈 방', () => {
  it('방에 있거나 들어가는 중이거나 끊겼으면 그 방', () => {
    for (const link of [{ at: 'entering' }, { at: 'on' }, { at: 'again', tries: 3, nextAt: null }] as const) expect(roomToReturn(view(link)), link.at).toBe(CODE);
  });

  it('다시 하면 들어갈 수 있는 까닭으로 끝났으면 그 방', () => {
    for (const why of ['offline', 'version', 'replaced', 'login', 'account', 'full', 'limited', 'budget', 'server', 'auth', 'flood'] as const) expect(roomToReturn(off(why)), why).toBe(CODE);
  });

  it('다시 들어갈 수 없는 방(내보내짐 · 닫힘 · 없음)이거나, 방이 없거나, 새 방의 코드를 아직 모르면 없다', () => {
    for (const why of ['kicked', 'idle', 'expired', 'missing'] as const) expect(roomToReturn(off(why)), why).toBeNull();
    expect(roomToReturn(null)).toBeNull();
    expect(roomToReturn(view({ at: 'entering' }, null))).toBeNull();
  });
});

describe('roomUrl — 주소의 방 코드', () => {
  it('메뉴에서 만든 방도 주소에 적는다. 다른 키와 #은 그대로다', () => {
    expect(roomUrl(HOME, view({ at: 'on' }))).toBe(`${HOME}?room=${CODE}`);
    expect(roomUrl(`${HOME}?quality=low&room=000123#a`, view({ at: 'on' }))).toBe(`${HOME}?quality=low&room=${CODE}#a`);
  });

  it('나갔으면 방 코드만 지운다', () => {
    expect(roomUrl(`${HOME}?quality=low&room=${CODE}#a`, null)).toBe(`${HOME}?quality=low#a`);
    expect(roomUrl(`${HOME}?room=${CODE}`, off('kicked'))).toBe(HOME);
  });

  it('레이스 주소로 연 페이지에서 방에 들어가면 레이스 키를 지운다: 남으면 새로 고침이 방이 아니라 그 레이스를 연다', () => {
    expect(roomUrl(`${HOME}?track=city&quality=low&mode=challenge&autostart`, view({ at: 'on' }))).toBe(`${HOME}?quality=low&room=${CODE}`);
    expect(roomUrl(`${HOME}?mode=challenge&room=${CODE}`, view({ at: 'on' }))).toBe(`${HOME}?room=${CODE}`);
    // 방에 들어가지 않았으면 그대로다
    expect(roomUrl(`${HOME}?track=city`, null)).toBe(`${HOME}?track=city`);
    expect(roomUrl(`${HOME}?track=city`, view({ at: 'entering' }, null))).toBe(`${HOME}?track=city`);
  });

  it('고칠 것이 없으면 주소를 글자 하나 바꾸지 않는다', () => {
    for (const href of [`${HOME}?fullscreen&room=${CODE}`, `${HOME}?room=482-913`]) expect(roomUrl(href, view({ at: 'on' })), href).toBe(href);
    expect(roomUrl(`${HOME}?fullscreen`, null)).toBe(`${HOME}?fullscreen`);
  });
});

/** 방 연결 · 문서 · 주소창을 흉내 낸다. */
function bench(href = HOME) {
  let hear: (v: RoomLinkView | null) => void = () => {};
  const seen: boolean[] = [], urls: string[] = [];
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const page = Object.assign(new EventTarget(), {
    document: doc,
    location: { href },
    history: {
      state: { kept: 1 },
      replaceState(state: unknown, _title: string, url: string): void {
        expect(state).toEqual({ kept: 1 });
        page.location.href = url;
        urls.push(url);
      },
    },
  });
  let fixes = 0, backs = 0;
  const room = { subscribe: (fn: typeof hear) => ((hear = fn), () => {}), setVisible: (on: boolean) => void seen.push(on), netBack: () => ++backs > 0 };
  return { doc, page, seen, urls, watch: () => watchRoom(room, page, () => fixes++), hear: (v: RoomLinkView | null) => hear(v), get fixes() { return fixes; }, get backs() { return backs; } };
}

describe('watchRoom — 방 연결을 이 페이지에 잇는다', () => {
  it('창이 보이는지를 처음과 바뀔 때마다 알린다', () => {
    const b = bench();
    b.doc.visibilityState = 'hidden';
    b.watch();
    expect(b.seen).toEqual([false]);
    b.doc.visibilityState = 'visible';
    b.doc.dispatchEvent(new Event('visibilitychange'));
    expect(b.seen).toEqual([false, true]);
  });

  it('인터넷이 돌아온 것을 알린다', () => {
    const b = bench();
    b.watch();
    expect(b.backs).toBe(0);
    b.page.dispatchEvent(new Event('online'));
    expect(b.backs).toBe(1);
  });

  it('주소는 방을 따라가고, 달라질 때만 고친다', () => {
    const b = bench(`${HOME}?room=${CODE}`);
    b.watch();
    expect(b.urls).toEqual([]);
    b.hear(view({ at: 'entering' }));
    b.hear(view({ at: 'on' }));
    expect(b.urls).toEqual([]);
    b.hear(off('idle'));
    b.hear(null);
    expect(b.urls).toEqual([HOME]);
  });

  it('쿠키가 다른 계정이라 끝났을 때만 계정을 바로잡는다', () => {
    const b = bench();
    b.watch();
    for (const v of [view({ at: 'on' }), off('login'), off('offline'), null]) b.hear(v);
    expect(b.fixes).toBe(0);
    b.hear(off('account'));
    expect(b.fixes).toBe(1);
  });
});
