// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 몇 명이 왔는지(Vercel Web Analytics). 공식 스크립트는 흉내로 바꿔 우리가 무엇을 시키는지만 본다.
 * 랜딩이 끝나면 남는 것이 없는지는 e2e/site.spec.ts가 진짜 이어받기로 본다.
 */
interface Va {
  va?: (...a: unknown[]) => void;
  vaq?: unknown[][];
  vai?: boolean;
}
const w = window as unknown as Va;
const SITE = { hostname: 'alloutgt.com', origin: 'https://alloutgt.com' };
let visits: typeof import('./visits');
let life: typeof import('./life');
const tag = () => document.querySelector<HTMLScriptElement>('script[src*="insights"]');
/** 지금까지 스크립트에 시킨 일(아직 오지 않았으면 줄에 쌓인다). */
const asked = () => (w.vaq ?? []).map((a) => [...a]);

beforeEach(async () => {
  document.head.innerHTML = '';
  delete w.va;
  delete w.vaq;
  delete w.vai;
  vi.resetModules();
  life = await import('./life');
  visits = await import('./visits');
});

describe('몇 명이 왔는지 세기', () => {
  it('첫 화면을 본 사람과 「게임 시작」을 누른 사람, 둘만 센다', () => {
    const count = visits.countVisits(SITE);
    expect(asked().filter(([what]) => what === 'pageview')).toEqual([['pageview', { path: '/' }]]);
    count.start();
    count.start(); // 옮기다 멈춰 다시 눌러도 한 사람이다
    expect(asked().filter(([what]) => what === 'pageview')).toEqual([
      ['pageview', { path: '/' }],
      ['pageview', { path: '/play/' }],
    ]);
  });

  it('공식 스크립트를 이 사이트에서 받되 스스로 세지 않게 한다(주소가 바뀔 때마다 세는 기능은 이력 함수를 바꾸고 리스너를 건다)', () => {
    visits.countVisits(SITE);
    expect(tag()!.getAttribute('src')).toBe('/_vercel/insights/script.js');
    expect(tag()!.dataset.disableAutoTrack).toBe('1');
    expect(tag()!.async).toBe(true);
    expect(tag()!.getAttribute('fetchpriority')).toBe('low');
  });

  it('주소의 물음표와 # 뒤는 보내지 않는다(초대 코드 · 광고 추적값)', () => {
    visits.countVisits(SITE);
    const [, trim] = asked().find(([what]) => what === 'beforeSend')! as [string, (e: { type: string; url: string }) => unknown];
    for (const url of ['https://alloutgt.com/?room=482913', 'https://alloutgt.com/#guide', 'https://alloutgt.com/?utm_source=x&gclid=1#faq']) expect(trim({ type: 'pageview', url })).toEqual({ type: 'pageview', url: 'https://alloutgt.com/' });
  });

  it('공개 주소에서만 센다(개발 · 미리보기 · 옛 주소에서는 받지도 않는다)', () => {
    for (const hostname of ['localhost', 'all-out-gt-abc123.vercel.app', 'all-out-gt.vercel.app']) {
      const count = visits.countVisits({ hostname });
      count.start();
      expect(tag(), hostname).toBeNull();
      expect([w.va, w.vaq], hostname).toEqual([undefined, undefined]);
    }
  });

  it('랜딩이 끝나면(게임이 이어받으면) 남긴 이름을 모두 거두고, 그 뒤에는 아무것도 하지 않는다', () => {
    const count = visits.countVisits(SITE);
    count.start();
    w.vai = true; // 스크립트가 와서 남긴 표시
    life.endLanding();
    expect(['va', 'vaq', 'vai'].filter((k) => k in w)).toEqual([]);
    count.start();
    expect('vaq' in w).toBe(false);
  });

  it('스크립트를 받지 못해도(광고 차단 · 꺼져 있음) 아무 일도 없다', () => {
    const count = visits.countVisits(SITE);
    tag()!.dispatchEvent(new Event('error'));
    expect(() => count.start()).not.toThrow();
  });
});

describe('랜딩이 부르는 자리', () => {
  const main = readFileSync('site/main.ts', 'utf8');

  it('초대 안내가 아닌 첫 화면에서 세고, 게임 시작은 누른 순간에 센다(게임이 도는 동안에는 보내지 않는다)', () => {
    const landing = /if \(!mountInvite\(\)\) \{([\s\S]*?)\n\}/.exec(main)![1]!;
    expect(landing).toContain('visits = countVisits();');
    const start = /function startGame\([\s\S]*?\n\}/.exec(main)![0];
    expect(start.indexOf('visits?.start()')).toBeGreaterThan(start.indexOf('enterFullscreen('));
    expect(start.indexOf('visits?.start()')).toBeLessThan(start.indexOf('handOver('));
  });

  it('게임 쪽 코드에는 없다', () => {
    expect(readFileSync('index.html', 'utf8')).not.toContain('insights');
  });
});
