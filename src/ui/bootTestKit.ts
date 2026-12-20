import indexHtml from '../../index.html?raw';

/**
 * 시험 도구(브라우저 시험 파일만 가져다 쓴다): 실제 index.html의 첫 화면 로딩(#boot)과 그 <style>, 게임 자리(#app)를 이 문서에 그대로 옮긴다.
 * 인라인 스크립트(오류 지킴이)는 돌지 않는다. 게임 자리의 배치는 global.css가 준다(부르는 시험이 가져온다).
 */
export function mountBoot(): { boot: HTMLElement; app: HTMLElement; cleanup(): void } {
  const src = new DOMParser().parseFromString(indexHtml, 'text/html');
  const style = [...src.head.querySelectorAll('style')].find((s) => s.textContent!.includes('#boot'))!;
  const styleEl = document.importNode(style, true);
  document.head.append(styleEl);
  const boot = document.importNode(src.getElementById('boot')!, true);
  const app = document.importNode(src.getElementById('app')!, true);
  document.body.append(boot, app);
  return {
    boot,
    app,
    cleanup() {
      boot.remove();
      app.remove();
      styleEl.remove();
    },
  };
}
