import './ui/styles/fonts';
import './ui/styles/global.css';
import { App } from './app/App';
import { parseLaunchParams } from './app/launchParams';
import { afterFirstPaint, artReady, BOOT_ART_ID, bootScreen, gameStyled, supportsWebGL2 } from './ui/bootScreen';

// 게임 스크립트가 돌기 시작했다(여기까지 오기 전의 오류 — 받지 못함·읽지 못함 — 는 index.html의 오류 지킴이가 로딩 화면에 알린다).
bootScreen()?.running();

// 시작하다 오류가 나면 막대를 멈추고 안내(끝없이 도는 로딩 화면을 남기지 않는다) — 까닭이 3D를 못 그리는 브라우저면 새로 고침 대신 브라우저 안내.
const start = (): void => {
  try {
    const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas')!;
    const uiRoot = document.querySelector<HTMLDivElement>('#ui-root')!;
    const app = new App(canvas, uiRoot, parseLaunchParams(location.search), location.search);
    app.start();
  } catch (e) {
    bootScreen()?.fail(supportsWebGL2() ? undefined : 'webgl');
    throw e;
  }
};

// 첫 화면 로딩(index.html의 #boot)이 한 번 그려지고 그 막대가 합성기에서 돌기 시작한 뒤에 무거운 시작(장면 짓기 — 주 스레드가 1~3초 멈춘다)을 한다.
// 사진(#boot-art)은 길어야 ART_WAIT_MS 기다려 그보다 먼저 그린다(무거운 시작 동안 도착하면 끝날 때까지 그려지지 않는다).
// 게임 CSS를 받지 못했으면 같은 안내를 하고 시작하지 않는다: 달리면 글자도 메뉴도 없이 차만 보인다.
if (gameStyled()) afterFirstPaint(start, { gate: artReady(document.querySelector<HTMLImageElement>(`#${BOOT_ART_ID} img`)) });
else bootScreen()?.fail();
