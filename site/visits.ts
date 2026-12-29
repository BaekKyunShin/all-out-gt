import { alive, onEnd } from './life';

/**
 * 몇 명이 왔는지(Vercel Web Analytics — 무료, 쿠키 없음): 첫 화면을 본 사람(`/`)과 「게임 시작」을 누른 사람(`/play/`) 둘만 센다.
 * Vercel 화면(Analytics)에서 켠 뒤 배포한 때부터 세어지고, 켜기 전이나 광고 차단으로 스크립트를 받지 못하면 아무 일도 하지 않는다.
 *
 * 게임이 도는 동안에는 아무것도 하지 않는다(랜딩이 남기는 것은 0 — site/life.ts): 공식 스크립트는 그대로 두면 주소가 바뀔 때마다 세려고 이력 함수를
 * 바꾸고 리스너를 건다 → 그 기능을 끄고(data-disable-auto-track — 공식 패키지가 쓰는 스위치) 셀 때만 부른다. 게임 주소(/play/)를 바로 연 것은 세지 않는다.
 */

/** 이 주소에서만 센다(개발 · 미리보기 · 옛 주소는 빼고). */
const SITE = 'alloutgt.com';

declare global {
  interface Window {
    /** 스크립트에 시키는 함수. 스크립트가 오기 전에는 할 일을 vaq에 쌓아 둔다(오면 차례대로 한다). */
    va?: (what: string, how?: unknown) => void;
    vaq?: unknown[];
    vai?: boolean;
  }
}

export interface Visits {
  /** 「게임 시작」을 눌렀다. */
  start(): void;
}

export function countVisits(at: Pick<Location, 'hostname'> = location): Visits {
  if (at.hostname !== SITE) return { start() {} };
  window.va = (...call) => void (window.vaq ??= []).push(call);
  // 주소의 ? 와 # 뒤(초대 코드 · 광고 추적값)는 보내지 않는다
  window.va('beforeSend', (seen: { url: string }) => ({ ...seen, url: seen.url.replace(/[?#].*$/, '') }));
  window.va('pageview', { path: '/' });
  const script = document.createElement('script');
  script.src = '/_vercel/insights/script.js';
  script.async = true;
  script.setAttribute('fetchpriority', 'low');
  script.dataset.disableAutoTrack = '1';
  document.head.append(script);
  onEnd(() => {
    delete window.va;
    delete window.vaq;
    delete window.vai;
  });
  let started = false;
  return {
    start() {
      if (started || alive.aborted) return;
      started = true;
      window.va?.('pageview', { path: '/play/' });
    },
  };
}
