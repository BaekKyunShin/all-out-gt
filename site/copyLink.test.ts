// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyText, mountCopy, mountHeroCopy } from './copyLink';

/** 링크 복사: 친구 방 초대 안내와 휴대폰 첫 화면이 같이 쓴다. */
const html = readFileSync('site/index.html', 'utf8');
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('복사 단추', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<button type="button"><svg hidden></svg><span>링크 복사</span></button>';
  });
  afterEach(() => void vi.useRealTimers());
  const button = () => document.querySelector('button')!;
  const checked = () => !document.querySelector('svg')!.hasAttribute('hidden');

  it('되면 2초 동안 확인 표시와 「복사했습니다」, 그 뒤 원래 글자로. 다시 누르면 그때부터 다시 2초', async () => {
    const copy = vi.fn(async (_text: string) => true);
    const failed = vi.fn();
    mountCopy(button(), 'https://alloutgt.com', failed, copy);
    button().click();
    await settle();
    expect(copy).toHaveBeenCalledExactlyOnceWith('https://alloutgt.com');
    expect([button().textContent, checked()]).toEqual(['복사했습니다', true]);
    await vi.advanceTimersByTimeAsync(1500);
    button().click();
    await vi.advanceTimersByTimeAsync(1500);
    expect(button().textContent).toBe('복사했습니다');
    await vi.advanceTimersByTimeAsync(600);
    expect([button().textContent, checked()]).toEqual(['링크 복사', false]);
    expect(failed).not.toHaveBeenCalled();
  });

  it('안 되면 복사했다고 하지 않고 부른 쪽에 알린다', async () => {
    const failed = vi.fn();
    mountCopy(button(), 'x', failed, async () => false);
    button().click();
    await settle();
    expect(failed).toHaveBeenCalledOnce();
    expect([button().textContent, checked()]).toEqual(['링크 복사', false]);
  });
});

describe('휴대폰 첫 화면', () => {
  /** 첫 화면의 휴대폰 글(그림 태그 사이의 글만). */
  const hero = /<div class="hero">[\s\S]*?<div class="band__nav"/.exec(html)![0];
  const note = /<p class="hero__note only-touch">([\s\S]*?)<\/p>/.exec(hero)![1]!;

  it('검색하라고 하지 않고 PC에서 열 주소를 한 줄로 말한다(검색에는 아직 나오지 않는다)', () => {
    expect(note.replace(/<[^>]+>/g, '')).toBe('PC 전용이에요. PC에서 alloutgt.com을 열어 보세요.');
    expect(html).not.toContain('검색해 보세요');
  });

  it('그 아래 「링크 복사」 단추: 이 사이트의 첫 주소를 복사하고, 막혔으면 손으로 옮기라고 알린다', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = hero;
    const copy = vi.fn(async (_text: string) => true);
    const toast = vi.fn();
    mountHeroCopy(toast, { copy, origin: 'https://alloutgt.com' });
    const button = document.querySelector<HTMLButtonElement>('.only-touch button')!;
    expect(button.textContent!.trim()).toBe('링크 복사');
    button.click();
    await settle();
    expect(copy).toHaveBeenCalledExactlyOnceWith('https://alloutgt.com');
    expect(button.textContent!.trim()).toBe('복사했습니다');
    expect(toast).not.toHaveBeenCalled();
    copy.mockResolvedValueOnce(false);
    button.click();
    await settle();
    expect(toast).toHaveBeenCalledExactlyOnceWith('복사하지 못했습니다. PC에서 alloutgt.com을 직접 열어 주세요.');
    vi.useRealTimers();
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

  it('초대 안내가 아닌 화면(첫 화면)에서도 옛 방식이 된다', async () => {
    document.body.innerHTML = '<main id="main"></main>';
    clipboard(undefined);
    const old = legacy(true);
    expect(await copyText('https://alloutgt.com')).toBe(true);
    expect(old).toEqual(['https://alloutgt.com']);
    expect(document.querySelectorAll('textarea').length).toBe(0);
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
