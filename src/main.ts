import './ui/styles/fonts';
import './ui/styles/global.css';
import { App } from './app/App';
import { parseLaunchParams } from './app/launchParams';
import { afterFirstPaint, bootScreen, supportsWebGL2 } from './ui/bootScreen';

// 게임 스크립트가 돌기 시작했다(여기까지 오기 전의 오류 — 받지 못함·읽지 못함 — 는 index.html의 오류 지킴이가 로딩 화면에 알린다).
bootScreen()?.running();

// 첫 화면 로딩(index.html의 #boot)이 한 번 그려지고 그 막대가 합성기에서 돌기 시작한 뒤에 무거운 시작(장면 짓기 — 주 스레드가 1~3초 멈춘다)을 한다.
// 시작하다 오류가 나면 막대를 멈추고 안내(끝없이 도는 로딩 화면을 남기지 않는다) — 까닭이 3D를 못 그리는 브라우저면 새로 고침 대신 브라우저 안내.
afterFirstPaint(() => {
  try {
    const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas')!;
    const uiRoot = document.querySelector<HTMLDivElement>('#ui-root')!;
    const app = new App(canvas, uiRoot, parseLaunchParams(location.search), location.search);
    app.start();
  } catch (e) {
    bootScreen()?.fail(supportsWebGL2() ? undefined : 'webgl');
    throw e;
  }
});
