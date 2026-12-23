// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../src/online/api';
import { readInvite } from '../src/online/room/invite';
import type { RoomAnswer } from '../src/online/types';
import { classifyDevice } from './device';
import { copyText, mountInvite } from './invite';
import { fillHeadScript } from './params';

/**
 * 친구 방 초대 링크(/?room=)를 휴대폰 · 터치 전용에서 연 안내. 랜딩의 실제 HTML(머리 스크립트 · 안내 틀 · 틀을 까는 스크립트)로 돈다.
 */
const html = fillHeadScript(readFileSync('site/index.html', 'utf8'));
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
/** 게임(index.html)의 첫 인라인 스크립트. */
const gameScript = /<script>([\s\S]*?)<\/script>/.exec(readFileSync('index.html', 'utf8'))![1]!;
const template = /<template data-invite-page>[\s\S]*?<\/template>/.exec(html)![0];

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const KAKAO = `${IPHONE} KAKAOTALK 11.0.0`;
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

/** 랜딩 머리의 그리기 전 스크립트를(script로 게임 것을) 이 주소 · 기기로 돌린다. */
function head(path: string, { ua = IPHONE, coarse = true, fine = false } = {}, script = scripts[0]!) {
  const url = new URL(path, 'https://all-out-gt.vercel.app');
  const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string>, classList: { add: vi.fn(), remove: vi.fn() } };
  const replace = vi.fn<(to: string) => void>();
  const timers: [() => void, number][] = [];
  runInNewContext(script, {
    document: { documentElement: root },
    location: { pathname: url.pathname, search: url.search, hash: url.hash, replace },
    navigator: { userAgent: ua },
    matchMedia: (q: string) => ({ matches: q.includes('any-pointer: fine') ? fine : q.includes('pointer: coarse') ? coarse : true }),
    localStorage: { getItem: () => null },
    sessionStorage: { getItem: () => null },
    setTimeout: (f: () => void, ms: number) => timers.push([f, ms]),
    URLSearchParams,
  });
  return { root, replace, timers };
}

describe('그리기 전에 가르기', () => {
  it('휴대폰에서 초대 링크를 열면 게임으로 넘기지 않고 안내를 단다', () => {
    for (const ua of [IPHONE, KAKAO]) {
      const { root, replace } = head('/?room=482913', { ua });
      expect(replace).not.toHaveBeenCalled();
      expect(root.dataset).toMatchObject({ platform: 'touch', invite: '482913' });
    }
  });

  it('PC면 지금처럼 게임으로 넘긴다. 트랙패드를 붙인 아이패드도 PC다(랜딩의 판정 그대로)', () => {
    for (const device of [{ ua: MAC, coarse: false, fine: true }, { ua: MAC, coarse: true, fine: true }]) {
      const { root, replace } = head('/?room=482913#x', device);
      expect(replace).toHaveBeenCalledExactlyOnceWith('/play/?room=482913#x');
      expect(root.dataset.invite).toBeUndefined();
    }
    // 터치만 있는 태블릿은 게임을 할 수 없다
    expect(head('/?room=482913', { ua: MAC, coarse: true, fine: false }).root.dataset.invite).toBe('482913');
  });

  it('초대가 아닌 주소는 휴대폰에서도 지금 그대로다', () => {
    expect(head('/').root.dataset.invite).toBeUndefined();
    expect(head('/?utm_source=x').root.dataset.invite).toBeUndefined();
    const race = head('/?track=city');
    expect(race.replace).toHaveBeenCalledExactlyOnceWith('/play/?track=city');
    expect(race.root.dataset.invite).toBeUndefined();
  });

  it('주소의 코드를 게임과 똑같이 읽는다. 코드 꼴이 아니면 빈 값(안내는 「방을 찾을 수 없습니다」)', () => {
    for (const room of ['482913', '482+913', '482%20913', '482-913', '004201', '482913%EB%A1%9C', '48291', '4829131', 'abc', '']) {
      expect(head(`/?room=${room}`).root.dataset.invite, room).toBe(readInvite(new URLSearchParams(`room=${room}`).get('room')!) ?? '');
    }
  });

  it('랜딩 스크립트가 오지 못해도 1.2초 뒤에는 글이 보인다', () => {
    const { root, timers } = head('/?room=482913');
    expect(timers.map(([, ms]) => ms)).toEqual([1200]);
    expect(root.dataset.inviteShown).toBeUndefined();
    timers[0]![0]();
    expect(root.dataset.inviteShown).toBe('');
  });
});

describe('게임 주소(/play/?room=)로 온 초대: PC 주소창을 그대로 복사해 보낸 링크', () => {
  const game = (path: string, device = {}) => head(path, device, gameScript);

  it('휴대폰이면 그리기 전에 랜딩의 안내로 보낸다. 뒤로 가기로 게임에 돌아오지 않는다(replace)', () => {
    for (const ua of [IPHONE, KAKAO]) {
      const { root, replace } = game('/play/?fullscreen=1&room=482913#x', { ua });
      expect(replace).toHaveBeenCalledExactlyOnceWith('/?fullscreen=1&room=482913#x');
      expect(root.style.visibility).toBe('hidden');
    }
  });

  it('PC, 초대가 아닌 주소는 그대로 게임이다', () => {
    for (const { root, replace } of [game('/play/?room=482913', { ua: MAC, coarse: false, fine: true }), game('/play/'), game('/play/?track=city')]) {
      expect(replace).not.toHaveBeenCalled();
      expect(root.style).toEqual({});
    }
  });

  it('개발 서버는 /가 게임이라 거기서는 보내지 않는다(끝없이 되돈다)', () => {
    expect(game('/?room=482913').replace).not.toHaveBeenCalled();
  });

  it('기기 판정이 랜딩 · site/device.ts와 같다: 어긋나면 두 장이 서로 넘긴다', () => {
    const rule = (script: string) => /var mq = [\s\S]*?var mobileUa = .*/.exec(script)![0].replace(/\s+/g, ' ');
    expect(rule(gameScript)).toBe(rule(scripts[0]!));
    for (const ua of [IPHONE, MAC, 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0 Mobile Safari/537.36', 'Mozilla/5.0 (Linux; Android 14; SM-X710) Chrome/130.0 Safari/537.36'])
      for (const coarse of [true, false])
        for (const fine of [true, false]) {
          const touch = !classifyDevice({ coarse, anyFine: fine, userAgent: ua }).canPlay;
          const device = { ua, coarse, fine };
          expect(game('/play/?room=482913', device).replace.mock.calls, JSON.stringify(device)).toEqual(touch ? [['/?room=482913']] : []);
          expect(head('/?room=482913', device).replace.mock.calls, JSON.stringify(device)).toEqual(touch ? [] : [['/play/?room=482913']]);
        }
  });
});

/** 랜딩 몸통 자리에 안내를 깐다(본문 끝의 인라인 스크립트). 보이는 글을 읽는 함수를 준다. */
function lay(code: string): () => string {
  document.documentElement.dataset.invite = code;
  document.body.innerHTML = `<header class="gnb"></header><main id="main"></main>${template}`;
  runInNewContext(scripts.at(-1)!, { document });
  return () => {
    const page = document.querySelector('.invite')!.cloneNode(true) as HTMLElement;
    for (const el of page.querySelectorAll('[hidden]')) el.remove();
    return page.textContent!.replace(/\s+/g, ' ').trim();
  };
}

/** 안내를 깔고 스크립트를 붙인다. */
function open(code: string, answer: ApiResult<RoomAnswer> | Promise<ApiResult<RoomAnswer>> = { ok: true, value: { room: { host: 'Kyun' } } }, copied: boolean | Promise<boolean> = true) {
  const text = lay(code);
  const api = { room: vi.fn(async () => answer) };
  const copy = vi.fn(async (_text: string) => copied);
  const mounted = mountInvite({ api, copy, origin: 'https://all-out-gt.vercel.app' });
  return { mounted, api, copy, text, button: document.querySelector<HTMLButtonElement>('.invite__copy')! };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const shown = (): boolean => document.documentElement.dataset.inviteShown !== undefined;

describe('초대 안내', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    delete document.documentElement.dataset.invite;
    delete document.documentElement.dataset.inviteShown;
  });

  it('랜딩 몸통을 걷고 안내 한 장만 둔다. 코드는 스크립트를 기다리지 않는다', () => {
    lay('004201');
    expect([...document.body.children].map((el) => el.className)).toEqual(['invite']);
    expect(document.querySelector('.invite__code')!.textContent).toBe('004 201');
  });

  it('초대 주소가 아니면 랜딩은 그대로다', () => {
    document.body.innerHTML = `<main id="main"></main>${template}`;
    runInNewContext(scripts.at(-1)!, { document });
    expect(document.querySelector('#main')).not.toBeNull();
    expect(mountInvite({ api: { room: vi.fn() } })).toBe(false);
  });

  it('방장 이름을 물어 제목에 넣고 나서 글을 보인다', async () => {
    const { mounted, api, text } = open('482913');
    expect(mounted).toBe(true);
    expect(api.room).toHaveBeenCalledExactlyOnceWith('482913');
    expect(shown()).toBe(false);
    await settle();
    expect(shown()).toBe(true);
    expect(text()).toBe(
      'Kyun 님이 레이스에 초대했습니다 PC에서 all-out-gt.vercel.app에 접속해‘게임 시작’을 누른 뒤 ‘친구와 레이스’ 메뉴에서초대 코드를 입력하세요. 482 913 PC에서 링크를 열면 코드 없이 바로 들어갑니다. 초대 링크 복사',
    );
  });

  it('이름을 받지 못하면(답에 이름이 없어도) 「친구가」로 두고 코드는 그대로 보인다', async () => {
    for (const answer of [{ ok: false, error: 'offline' }, { ok: true, value: { room: {} as { host: string } } }] as const) {
      const { text } = open('482913', answer);
      await settle();
      expect(shown()).toBe(true);
      expect(text()).toContain('친구가 레이스에 초대했습니다');
      expect(text()).toContain('482 913');
    }
  });

  it('방장 이름은 글자 그대로 넣는다(태그로 읽지 않는다)', async () => {
    const { text } = open('482913', { ok: true, value: { room: { host: '<b>Kyun</b>' } } });
    await settle();
    expect(text()).toContain('<b>Kyun</b> 님이 레이스에');
  });

  it('닫힌 방이면 코드와 버튼 없이 새 링크를 받으라고 한다', async () => {
    const { text } = open('482913', { ok: true, value: {} });
    await settle();
    expect(shown()).toBe(true);
    expect(text()).toBe('방을 찾을 수 없습니다 이미 닫힌 방일 수 있습니다.친구에게 새 초대 링크를 받아 주세요.');
  });

  it('코드 꼴이 아니면 스크립트를 기다리지 않고 바로 같은 안내를 보인다. 서버에 묻지도 않는다', () => {
    const text = lay('');
    expect(shown()).toBe(true);
    expect(text()).toBe('방을 찾을 수 없습니다 이미 닫힌 방일 수 있습니다.친구에게 새 초대 링크를 받아 주세요.');
    const { mounted, api } = open('');
    expect(mounted).toBe(true);
    expect(api.room).not.toHaveBeenCalled();
  });

  it('초대 링크를 복사하면 2초 동안 「복사했습니다」', async () => {
    const { button, copy, text } = open('482913');
    await settle();
    button.click();
    await settle();
    expect(copy).toHaveBeenCalledExactlyOnceWith('https://all-out-gt.vercel.app/?room=482913');
    expect(button.textContent!.trim()).toBe('복사했습니다');
    expect(document.querySelector('.invite__check')!.hasAttribute('hidden')).toBe(false);
    await vi.advanceTimersByTimeAsync(1500);
    button.click(); // 다시 누르면 그때부터 다시 2초
    await vi.advanceTimersByTimeAsync(1500);
    expect(button.textContent!.trim()).toBe('복사했습니다');
    await vi.advanceTimersByTimeAsync(600);
    expect(button.textContent!.trim()).toBe('초대 링크 복사');
    expect(document.querySelector('.invite__check')!.hasAttribute('hidden')).toBe(true);
    expect(text()).not.toContain('복사하지 못했습니다');
  });

  it('복사하지 못하면 버튼 자리에 링크를 그대로 보인다', async () => {
    const { button, text } = open('482913', undefined, false);
    await settle();
    button.click();
    await settle();
    expect(text()).toMatch(/482 913 복사하지 못했습니다\.링크를 길게 눌러 복사해 주세요\. https:\/\/all-out-gt\.vercel\.app\/\?room=482913$/);
  });
});

describe('copyText', () => {
  const clipboard = (writeText?: (t: string) => Promise<void>) => vi.stubGlobal('navigator', { clipboard: writeText && { writeText } });
  /** 옛 방식(execCommand)이 고른 글. 된다고 답할지는 works. */
  const legacy = (works: boolean) => {
    const got: string[] = [];
    document.execCommand = ((cmd: string) => {
      const el = document.activeElement as HTMLTextAreaElement;
      if (cmd === 'copy') got.push(el.value.slice(el.selectionStart, el.selectionEnd));
      return works;
    }) as typeof document.execCommand;
    return got;
  };
  afterEach(() => void vi.unstubAllGlobals());

  it('클립보드가 되면 그것으로', async () => {
    const write = vi.fn(async () => {});
    clipboard(write);
    const old = legacy(true);
    expect(await copyText('a')).toBe(true);
    expect(write).toHaveBeenCalledExactlyOnceWith('a');
    expect(old).toEqual([]);
  });

  it('앱 안 브라우저처럼 클립보드가 없거나 막혔으면 옛 방식으로 복사하고 흔적을 남기지 않는다', async () => {
    document.body.innerHTML = '<main class="invite"><button>복사</button></main>';
    const button = document.querySelector('button')!;
    button.focus();
    for (const write of [undefined, async () => Promise.reject(new Error('NotAllowedError'))]) {
      clipboard(write);
      const old = legacy(true);
      expect(await copyText('https://a.test/?room=482913')).toBe(true);
      expect(old).toEqual(['https://a.test/?room=482913']);
      expect(document.querySelectorAll('textarea').length).toBe(0);
      expect(document.activeElement).toBe(button);
    }
  });

  it('둘 다 안 되면 거짓', async () => {
    document.body.innerHTML = '<main class="invite"></main>';
    clipboard(undefined);
    legacy(false);
    expect(await copyText('a')).toBe(false);
    document.execCommand = () => {
      throw new Error('막힘');
    };
    expect(await copyText('a')).toBe(false);
  });
});
