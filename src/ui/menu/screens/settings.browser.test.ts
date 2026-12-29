import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../../styles/fonts';
import { mount, press, type Mounted } from './screenTestKit';

let m: Mounted;
beforeEach(() => {
  m = mount();
});
afterEach(() => m.dispose());

/** 설명 칸에 지금 보이는 것: 항목 이름 · 값 이름 · 보이는 설명 칸. */
const head = (): [string, string] => [m.$('.mn-set__dhead .k-label')!.textContent!, m.$('.mn-set__dvalue')!.textContent!];
const view = (): HTMLElement => {
  const on = m.$$('.mn-set__view.is-on');
  expect(on).toHaveLength(1);
  return on[0]!;
};
/** 보이는 설명 칸의 표: 켜진 줄의 이름 / 모든 줄의 이름 / 모든 줄의 값. */
const linesOn = (): string[] => [...view().querySelectorAll('.mn-set__line.is-on .mn-set__lname')].map((el) => el.textContent ?? '');
const lineNames = (): string[] => [...view().querySelectorAll('.mn-set__lname')].map((el) => el.textContent ?? '');
const lineValues = (): string[] => [...view().querySelectorAll('.mn-set__lvalue')].map((el) => el.textContent ?? '');
const option = (name: string): HTMLElement => m.$$('.k-seg__opt').find((b) => b.textContent === name)!;

describe('설정 — 항목 줄', () => {
  it('항목마다 한 줄(이름 · 값), 값은 세그먼트 — 묶음 이름 칸은 따로 두지 않는다', () => {
    m.menu.show('settings');
    expect(m.$$('.mn-set__group')).toHaveLength(0);
    expect(m.texts('.mn-set__name')).toEqual(['그래픽 품질', '주행 보조', '소리 크기']);
    expect(m.$$('[role="radiogroup"]').map((g) => g.getAttribute('aria-label'))).toEqual(['그래픽 품질', '주행 보조', '소리 크기']);
  });

  it('조작 안내 줄: ↑↓ 항목 · ←→ 값 바꾸기 · Esc 뒤로', () => {
    m.menu.show('settings');
    expect(m.prompts()).toBe('↑↓항목←→값 바꾸기Esc뒤로');
  });
});

describe('설정 — 좁은 화면', () => {
  const initialViewport = { width: window.innerWidth, height: window.innerHeight };
  afterAll(() => page.viewport(initialViewport.width, initialViewport.height));

  it('1280×720에서도 항목 이름이 한 줄이다("그래픽 품질"이 두 줄로 꺾이지 않는다)', async () => {
    await page.viewport(1280, 720);
    await document.fonts.ready;
    m.menu.show('settings');
    const names = m.$$('.mn-set__name');
    expect(names).toHaveLength(3);
    const heights = names.map((n) => Math.round(n.getBoundingClientRect().height));
    expect(new Set(heights).size).toBe(1);
    expect(heights[0]!).toBeLessThan(parseFloat(getComputedStyle(names[0]!).fontSize) * 2);
    // 이름이 첫 값의 글자를 덮지 않는다.
    const nameText = document.createRange();
    nameText.selectNodeContents(names[0]!);
    const valueText = document.createRange();
    valueText.selectNodeContents(m.$('.mn-set__row .k-seg__opt')!);
    expect(nameText.getBoundingClientRect().right).toBeLessThan(valueText.getBoundingClientRect().left);
  });

  it('1280×720에서 드리프트 보조 설명은 쉼표에서 줄이 바뀐다(누르는 동안 / 뗀 뒤 — 2026-12-24 UI/UX 검토)', async () => {
    await page.viewport(1280, 720);
    await document.fonts.ready;
    m.menu.show('settings');
    await press('{ArrowDown}');
    const line = [...view().querySelectorAll('.mn-set__line')].find((el) => el.querySelector('.mn-set__lname')!.textContent === '드리프트 보조')!;
    const text = line.querySelector('.mn-set__lmid')!.firstChild as Text;
    const comma = text.data.indexOf(',');
    const tops = (from: number, to: number): number[] => {
      const r = document.createRange();
      r.setStart(text, from);
      r.setEnd(text, to);
      return [...new Set([...r.getClientRects()].map((c) => Math.round(c.top)))];
    };
    const first = tops(0, comma + 1);
    const second = tops(comma + 2, text.length);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(second[0]!).toBeGreaterThan(first[0]!);
  });

  /*
   * 설명 문장(2026-12-20 UI/UX 검토): 두 문장이면 문장마다 한 줄 — 고르게 나누기(balance)는 「…장식을 / 줄입니다」처럼 구절 한가운데서 꺾었다.
   * 문장이 칸 폭(1280×720에서 약 405px)을 넘어 감기지 않는지 모든 단계에서 본다.
   */
  it('1280×720에서도 설명 문장은 문장마다 한 줄(구절 가운데서 꺾이지 않는다) — 품질·주행 보조 모든 단계', async () => {
    await page.viewport(1280, 720);
    await document.fonts.ready;
    m.menu.show('settings');
    const check = (): void => {
      const summary = view().querySelector<HTMLElement>('.mn-set__summary')!;
      expect(getComputedStyle(summary).whiteSpace).toBe('pre-line');
      expect(getComputedStyle(summary).textWrap).not.toContain('balance');
      const sentences = summary.textContent!.split('\n');
      const line = parseFloat(getComputedStyle(summary).lineHeight);
      const label = `${head().join(' · ')}: ${summary.textContent}`;
      // 줄 수 = 문장 수(감긴 줄이 없다). 칸은 두 줄 높이를 늘 잡아 두므로(min-height) 글자 자체의 높이로 센다.
      const text = document.createRange();
      text.selectNodeContents(summary);
      expect(Math.round(text.getBoundingClientRect().height / line), label).toBe(sentences.length);
      for (const s of sentences) expect(s.trim().endsWith('.'), label).toBe(true);
    };
    for (const name of ['낮음', '중간', '높음']) {
      await userEvent.click(option(name));
      check();
    }
    await press('{ArrowDown}');
    for (const name of ['모두 켬', '드리프트만', '끔']) {
      await userEvent.click(option(name));
      check();
    }
  });
});

describe('설정 — 포커스한 값의 설명', () => {
  it('처음에는 첫 줄의 지금 값을 설명한다', () => {
    m.menu.show('settings');
    expect(head()).toEqual(['그래픽 품질', '높음']);
    expect(view().id).toBe('mn-set-quality');
    expect(view().textContent).toContain('가장 선명합니다');
    // 언제 적용되는지를 설명 문장 바로 아래 줄에 알린다(값 이름 옆이 아니다).
    const note = view().querySelector('.mn-set__dnote')!;
    expect(note.textContent).toBe('바꾼 품질은 설정에서 나갈 때 게임을 다시 열어 적용합니다.');
    expect(note.previousElementSibling?.classList.contains('mn-set__summary')).toBe(true);
    expect(m.$('.mn-set__dhead .mn-set__dnote')).toBeNull();
    expect(lineNames()).toEqual(['해상도', '계단 제거', '그림자', '장식 밀도']);
    expect(m.texts('.mn-set__row.is-active .mn-set__name')).toEqual(['그래픽 품질']);
  });

  it('설명 칸 머리는 이름표 한 줄("그래픽 품질 · 높음")이다 — 포커스한 값을 큰 글자로 되풀이하지 않고 설명 문장부터 읽힌다', async () => {
    m.menu.show('settings');
    const dhead = m.$('.mn-set__dhead')!;
    expect(dhead.textContent).toBe('그래픽 품질 · 높음');
    const label = m.$('.mn-set__dhead .k-label')!;
    const value = m.$('.mn-set__dvalue')!;
    // 한 줄, 같은 크기: 값이 이름표보다 크지 않다.
    expect(getComputedStyle(value).fontSize).toBe(getComputedStyle(label).fontSize);
    expect(dhead.getBoundingClientRect().height).toBeLessThan(parseFloat(getComputedStyle(label).fontSize) * 2);
    expect(value.getBoundingClientRect().left).toBeGreaterThan(label.getBoundingClientRect().right);
    // 칸에서 가장 큰 글자는 설명 문장이다.
    const summary = view().querySelector<HTMLElement>('.mn-set__summary')!;
    expect(parseFloat(getComputedStyle(summary).fontSize)).toBeGreaterThan(parseFloat(getComputedStyle(value).fontSize));
    await press('{ArrowDown}');
    await press('{ArrowRight}');
    expect(dhead.textContent).toBe('주행 보조 · 드리프트만');
  });

  it('↑↓로 줄을 옮기면 그 항목의 설명으로 바뀐다 — 화면은 다시 그리지 않는다', async () => {
    m.menu.show('settings');
    const screen = m.$('.mn-screen')!;
    const sheet = m.$('.mn-set__sheet')!;
    await press('{ArrowDown}');
    expect(head()).toEqual(['주행 보조', '모두 켬']);
    expect(view().id).toBe('mn-set-assists');
    expect(view().querySelector('.mn-set__dnote')).toBeNull();
    expect(m.texts('.mn-set__row.is-active .mn-set__name')).toEqual(['주행 보조']);
    await press('{ArrowDown}');
    expect(head()).toEqual(['소리 크기', '보통']);
    expect(view().id).toBe('mn-set-volume');
    expect(m.$('.mn-screen')).toBe(screen);
    expect(sheet.isConnected).toBe(true);
    expect(m.focused()?.textContent).toBe('보통');
  });

  it('←→로 값을 바꾸면 바로 저장되고, 설명과 장치 표가 따라 바뀐다(끝에서 돌지 않는다)', async () => {
    m.menu.show('settings');
    await press('{ArrowDown}');
    expect(linesOn()).toEqual(['ABS', '구동력 제어', '자세 제어', '드리프트 보조']);
    await press('{ArrowRight}');
    expect(m.save.data.settings.assists).toBe(1);
    expect(head()).toEqual(['주행 보조', '드리프트만']);
    expect(linesOn()).toEqual(['ABS', '드리프트 보조']);
    expect(lineValues()).toEqual(['켬', '끔', '끔', '켬']);
    await press('{ArrowRight}');
    expect(m.save.data.settings.assists).toBe(2);
    expect(linesOn()).toEqual([]);
    await press('{ArrowRight}');
    expect(m.save.data.settings.assists).toBe(2);
    expect(m.focused()?.textContent).toBe('끔');
    expect(m.screen()).toBe('settings');
  });

  it('그래픽 품질을 내리면 표의 수치가 그 단계의 값으로 바뀐다', async () => {
    m.menu.show('settings');
    expect(lineValues().slice(1)).toEqual(['MSAA 4×', '4096', '100%']);
    await press('{ArrowLeft}');
    await press('{ArrowLeft}');
    expect(m.save.data.settings.quality).toBe('low');
    expect(head()).toEqual(['그래픽 품질', '낮음']);
    expect(lineValues()).toEqual(['최대 1×', '끔', '1024', '55%']);
    // 낮음에서도 버거우면 해상도를 더 낮춘다
    expect(view().textContent).toContain('해상도를 자동으로 낮춰');
  });

  it('그래픽 품질을 직접 바꾸면 출발 전 품질 안내는 다시 묻지 않는다', async () => {
    m.menu.show('settings');
    expect(m.save.data.settings.qualityCheck).toBe('pending');
    await press('{ArrowLeft}');
    expect(m.save.data.settings.quality).toBe('medium');
    expect(m.save.data.settings.qualityCheck).toBe('answered');
  });

  it('소리 크기: 단계마다 한 줄(실제 크기만큼의 막대 — 숫자는 없다), 지금 단계만 켜진다', async () => {
    m.menu.show('settings');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    expect(lineNames()).toEqual(['끔', '작게', '보통', '크게']);
    expect(lineValues()).toEqual([]);
    expect(view().textContent).not.toContain('%');
    // 이름은 위의 단추가 이미 읽어 준다: 표는 읽지 않는다. 막대 밑에 줄을 깔면 줄 사이의 가는 선과 섞인다.
    expect(view().querySelector('.mn-set__table')!.getAttribute('aria-hidden')).toBe('true');
    expect(getComputedStyle(view().querySelector('.mn-set__bar')!, '::before').content).toBe('none');
    const bars = [...view().querySelectorAll<HTMLElement>('.mn-set__bar')];
    expect(bars.map((bar) => Math.round(Number(bar.style.getPropertyValue('--v')) * 140))).toEqual([0, 30, 90, 140]);
    // 가장 큰 막대가 표의 오른쪽 끝까지 간다(숫자가 빠진 자리를 남기지 않는다).
    expect(bars[3]!.getBoundingClientRect().right).toBeCloseTo(view().querySelector('.mn-set__line')!.getBoundingClientRect().right, 0);
    expect(linesOn()).toEqual(['보통']);
    await press('{ArrowLeft}');
    expect(m.save.data.settings.volume).toBe(0.4);
    expect(linesOn()).toEqual(['작게']);
  });

  it('마우스를 올리면 고르지 않고도 그 값의 설명을 미리 보여 준다', async () => {
    m.menu.show('settings');
    await userEvent.hover(option('드리프트만'));
    expect(head()).toEqual(['주행 보조', '드리프트만']);
    expect(linesOn()).toEqual(['ABS', '드리프트 보조']);
    expect(m.save.data.settings.assists).toBe(0);
  });

  it('설명 칸은 늘 같은 자리·같은 높이다(항목이나 값을 옮겨도 패널이 출렁이지 않는다)', async () => {
    m.menu.show('settings');
    // 배치 기준 값(진입 연출의 이동에 영향받지 않는다).
    const box = (): string => {
      const detail = m.$('.mn-set__detail')!;
      return `${detail.offsetTop} ${detail.offsetHeight} ${m.$('.mn-set__sheet')!.offsetHeight}`;
    };
    const first = box();
    for (const key of ['{ArrowLeft}', '{ArrowDown}', '{ArrowRight}', '{ArrowRight}', '{ArrowDown}', '{ArrowLeft}', '{ArrowLeft}']) {
      await press(key);
      expect(box(), key).toBe(first);
    }
  });

  it('세그먼트마다 그 설명 칸이 접근성 설명으로 이어져 있다', () => {
    m.menu.show('settings');
    for (const group of m.$$('[role="radiogroup"]')) {
      const id = group.getAttribute('aria-describedby')!;
      expect(m.$(`#${id}`)?.classList.contains('mn-set__view')).toBe(true);
    }
  });
});

describe('설정 — 나갈 때', () => {
  it('메인으로 나오면 게임에 알린다(바꾼 품질을 적용할 때다): 메인에서 포커스가 놓인 자리(「설정」)와 함께', async () => {
    m.menu.show('main');
    for (let i = 0; i < 3; i++) await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard('{Enter}');
    expect([m.screen(), m.calls.leftSettings]).toEqual(['settings', []]);
    await userEvent.keyboard('{Escape}');
    expect(m.screen()).toBe('main');
    expect(m.focused()!.textContent).toContain('설정');
    const all = m.$$('.k-f');
    expect(m.calls.leftSettings).toEqual([{ index: all.indexOf(m.focused()!), count: all.length }]);
    // 그 자리를 주고 메인을 열면 같은 항목이다(다시 열린 페이지)
    m.menu.show('main', m.calls.leftSettings[0]);
    expect(m.focused()!.textContent).toContain('설정');
    expect(m.calls.leftSettings).toHaveLength(1);
  });
});
