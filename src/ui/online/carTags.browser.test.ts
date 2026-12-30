import '../kit/tokens.css';
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { CarTags, type TagCar } from './carTags';

const car = (more: Partial<TagCar> = {}): TagCar => ({ key: 'p1', human: true, name: '달리는거북이', mine: false, host: false, ready: false, ahead: 0, shown: true, arrived: true, changedAt: -Infinity, x: 0.6, half: 0.04, roof: 0.5, floor: 0.62, depth: 12, ...more });
const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
let tags: CarTags | undefined;
/** 크기를 잰 다음 프레임까지 그린다. */
async function draw(cars: TagCar[], more: Partial<Parameters<CarTags['update']>[0]> = {}): Promise<HTMLElement[]> {
  tags ??= new CarTags(document.body);
  for (let i = 0; i < 3; i++) {
    tags.update({ cars, humans: cars.filter((c) => c.human).length, rows: false, now: 0, width: innerWidth, height: innerHeight, left: 0, shade: 0, ...more });
    await frame();
  }
  return [...document.querySelectorAll<HTMLElement>('.car-tag')];
}
afterEach(() => {
  tags?.dispose();
  tags = undefined;
});

/** 찍은 화면에서 글자와 글자 바로 둘레(2px 안)의 밝기를 견준다(WCAG 대비). */
async function contrast(name: HTMLElement): Promise<number> {
  const box = name.getBoundingClientRect(), w = Math.ceil(box.width) + 8, h = Math.ceil(box.height) + 8;
  const shoot = async (): Promise<Uint8ClampedArray> => {
    const png = await page.screenshot({ element: document.body, save: false });
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const g = new OffscreenCanvas(w, h).getContext('2d')!;
    g.drawImage(img, 4 - Math.floor(box.left), 4 - Math.floor(box.top));
    return g.getImageData(0, 0, w, h).data;
  };
  const shown = await shoot();
  // 글자의 모양만: 검은 바탕에 흰 글자
  const only = document.head.appendChild(document.createElement('style'));
  only.textContent = 'body { background: #000 !important } .car-tag { color: #fff !important; text-shadow: none !important }';
  const shape = await shoot();
  only.remove();
  const ink = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : shape[(y * w + x) * 4]! / 255);
  const linear = (v: number): number => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const text: number[] = [], around: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4, light = 0.2126 * linear(shown[k]!) + 0.7152 * linear(shown[k + 1]!) + 0.0722 * linear(shown[k + 2]!);
      if (ink(x, y) > 0.7) text.push(light);
      else if (ink(x, y) < 0.05 && [-2, -1, 0, 1, 2].some((dy) => [-2, -1, 0, 1, 2].some((dx) => ink(x + dx, y + dy) > 0.5))) around.push(light);
    }
  expect(text.length).toBeGreaterThan(50);
  const mean = (a: number[]): number => a.reduce((sum, v) => sum + v, 0) / a.length;
  return (mean(text) + 0.05) / (mean(around) + 0.05);
}

describe('대기실 차 위 이름표', () => {
  it('닉네임만 쓴다. 준비한 사람은 초록 ✓, 방장은 왕관, AI는 칩과 이름', async () => {
    const [host, ready, idle, ai] = await draw([
      car({ key: 'p1', name: 'Kyun', host: true }), car({ key: 'p2', x: 0.3, ready: true }), car({ key: 'p3', x: 0.9, name: '민수_02' }), car({ key: 'ai0', x: 0.6, roof: 0.3, human: false, name: '강태호' }),
    ]);
    expect(host!.textContent).toBe('Kyun');
    expect(host!.querySelector('.rm-crown')).not.toBeNull();
    expect(ready!.querySelector('.rm-check')).not.toBeNull();
    expect(idle!.querySelector('svg')).toBeNull();
    expect(ai!.textContent).toBe('AI강태호');
    expect(parseFloat(getComputedStyle(ai!).fontSize)).toBeLessThan(parseFloat(getComputedStyle(host!).fontSize));
    expect(document.querySelector('.car-tags')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('AI 이름은 사람보다 흐리지만, 밝은 눈길과 번진 전조등 위에서도 읽힌다', async () => {
    document.body.style.cssText = 'margin: 0; height: 100vh; background: rgb(172, 170, 166)';
    const [human, ai] = await draw([car({ mine: true, x: 0.3 }), car({ key: 'ai0', human: false, name: 'Matteo Rivaldi', x: 0.7 })]);
    for (const a of document.getAnimations()) a.finish();
    const seen = await contrast(ai!.querySelector('span:not(.rm-ai)')!);
    document.body.removeAttribute('style');
    expect(seen).toBeGreaterThan(3.8);
    expect(getComputedStyle(ai!).color).not.toBe(getComputedStyle(human!).color);
  });

  it('혼자 있으면 왕관을 달지 않는다', async () => {
    const [me] = await draw([car({ mine: true, host: true })]);
    expect(me!.querySelector('svg')).toBeNull();
  });

  it('닉네임은 글로만 넣는다', async () => {
    const [bad] = await draw([car({ name: '<img src=x onerror=alert(1)>' }), car({ key: 'p2' })]);
    expect(bad!.querySelector('img')).toBeNull();
    expect(bad!.textContent).toContain('<img');
  });

  it('차의 지붕 위 가운데에 서고, 차를 따라간다', async () => {
    const at = async (x: number) => (await draw([car({ x })]))[0]!.getBoundingClientRect();
    const a = await at(0.5), b = await at(0.7);
    expect((a.left + a.right) / 2).toBeCloseTo(0.5 * innerWidth, 0);
    expect((b.left + b.right) / 2).toBeCloseTo(0.7 * innerWidth, 0);
    expect(a.bottom).toBeLessThan(0.5 * innerHeight);
  });

  it('바뀌지 않은 프레임에는 DOM을 건드리지 않는다. 준비하면 그 표시만 바뀌고, 나간 사람의 이름표는 사라진다', async () => {
    const two = [car(), car({ key: 'p2', x: 0.3 })];
    await draw(two);
    const seen: MutationRecord[] = [], watch = new MutationObserver((r) => void seen.push(...r));
    watch.observe(document.querySelector('.car-tags')!, { subtree: true, childList: true, attributes: true, characterData: true });
    const first = await draw(two);
    seen.push(...watch.takeRecords());
    expect(seen).toEqual([]);
    watch.disconnect();
    const next = await draw([car({ ready: true })]);
    expect(next).toHaveLength(1);
    expect(next[0]).toBe(first[0]);
    expect(next[0]!.querySelector('.rm-check')).not.toBeNull();
  });

  it('뒤에 줄이 생기면 지붕 위의 이름을 뗐다가 범퍼 아래에 다시 단다: 보이는 채로 건너뛰지 않는다', async () => {
    const top = (el: HTMLElement): number => el.getBoundingClientRect().top;
    const [el] = await draw([car()]);
    const roof = top(el!);
    await draw([car()], { rows: true, now: 1 });
    expect(el!.classList.contains('is-on')).toBe(false);
    expect(top(el!)).toBe(roof);
    await draw([car()], { rows: true, now: 1.3 });
    expect(el!.classList.contains('is-on')).toBe(true);
    expect(top(el!)).toBeGreaterThan(0.62 * innerHeight);
  });

  it('비킬 자리가 바뀌면 미끄러져 간다: 이름이 튀지 않는다. 차를 따라가는 것은 바로다', async () => {
    const left = (el: HTMLElement): number => el.getBoundingClientRect().left;
    const near = car({ key: 'near', depth: 10 }), behind = (x: number): TagCar => car({ key: 'far', x, depth: 11 });
    const el = (await draw([near, behind(0.6 + 0.01)]))[1]!;
    const up = el.getBoundingClientRect().top, aside = left(el);
    await draw([near, behind(0.9)], { now: 0.01 });
    expect(Math.abs(left(el) - aside - 0.29 * innerWidth), '차가 옮긴 만큼은 바로').toBeLessThan(2);
    expect(el.getBoundingClientRect().top, '높이는 아직 내려오는 중').toBeLessThan(up + 10);
    await draw([near, behind(0.9)], { now: 2 });
    expect(el.getBoundingClientRect().bottom).toBeCloseTo(document.querySelector('.car-tag')!.getBoundingClientRect().bottom, 0);
  });

  it('장면이 어두운 사이에는 바로 옮긴다', async () => {
    const [el] = await draw([car()]);
    await draw([car()], { rows: true, now: 1, shade: 1 });
    expect(el!.classList.contains('is-on')).toBe(true);
    expect(el!.getBoundingClientRect().top).toBeGreaterThan(0.62 * innerHeight);
  });

  it('장면이 어두워지면 같이 흐려지고, 떼어 낸 이름표는 서서히 사라진다', async () => {
    await draw([car()], { shade: 1 });
    expect(getComputedStyle(document.querySelector('.car-tags')!).opacity).toBe('0');
    const [off] = await draw([car({ shown: false })]);
    expect(off!.classList.contains('is-on')).toBe(false);
  });
});
