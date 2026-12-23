/** 흰 판과 글자색이 함께 바뀌는지 보는 브라우저 시험 도구(시험 파일만 가져다 쓴다). */

type Rgb = readonly number[];
const PAPER: Rgb = [244, 245, 241], SCENE: Rgb = [11, 13, 17];
const linear = (v: number): number => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = (c: Rgb): number => 0.2126 * linear(c[0]!) + 0.7152 * linear(c[1]!) + 0.0722 * linear(c[2]!);
const over = (top: Rgb, alpha: number, below: Rgb): Rgb => below.map((v, i) => v + (top[i]! - v) * alpha);

/** 지금 그려진 모습에서 el의 글자와 그 밑(흰 판이 받치면 그만큼 희고, 아니면 어두운 장면)의 대비. */
function contrast(el: HTMLElement): number {
  const box = el.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  let plate = 0;
  for (const p of document.querySelectorAll('.k-plate')) {
    const r = p.getBoundingClientRect();
    if (x > r.left && x < r.right && y > r.top && y < r.bottom) plate = Math.max(plate, Number(getComputedStyle(p).opacity));
  }
  const [r, g, b, alpha = 1] = getComputedStyle(el).color.match(/[\d.]+/g)!.map(Number);
  const back = over(PAPER, plate, SCENE), text = over([r!, g!, b!], alpha, back);
  const [hi, lo] = [luminance(back), luminance(text)].sort((a, c) => c - a);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** 한 프레임이 그려진 바로 뒤까지. */
const painted = (): Promise<void> =>
  new Promise((done) => requestAnimationFrame(() => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); done(); };
    port2.postMessage(0);
  }));

/** (화면이 열리며 판이 떠오르는 연출이 끝난 뒤) act로 포커스를 옮기고 0.25초 동안 그려진 모든 프레임에서, 떠난 항목과 새 항목의 글자 대비 가운데 가장 낮은 값. */
export async function worstContrast(from: HTMLElement, to: HTMLElement, act: () => void): Promise<number> {
  await Promise.allSettled([...document.querySelectorAll('.k-plate')].flatMap((p) => p.getAnimations()).map((a) => a.finished));
  await painted();
  act();
  let worst = Infinity;
  for (const end = performance.now() + 250; performance.now() < end; ) {
    await painted();
    worst = Math.min(worst, contrast(from), contrast(to));
  }
  return worst;
}
