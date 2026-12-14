import { describe, expect, it } from 'vitest';
import { ScreenHistory } from './history';

type S = 'title' | 'main' | 'garage' | 'setup' | 'records' | 'settings';

/** 화면 이름만으로 이력을 다룬다(포커스 자리는 화면 이름을 그대로 쓴다). */
function make(): ScreenHistory<S, string> {
  return new ScreenHistory<S, string>();
}

/** from에서 to로 갔다고 적는다. */
function go(h: ScreenHistory<S, string>, from: S, to: S): void {
  h.leave({ screen: from, memo: `${from}의 포커스` }, to);
}

/** 이력이 빌 때까지 뒤로 가며 지나는 화면. */
function unwind(h: ScreenHistory<S, string>): S[] {
  const seen: S[] = [];
  for (let v = h.back(); v; v = h.back()) seen.push(v.screen);
  return seen;
}

describe('ScreenHistory — 온 화면으로 돌아간다', () => {
  it('처음에는 비어 있다', () => {
    const h = make();
    expect(h.depth).toBe(0);
    expect(h.back()).toBeUndefined();
  });

  it('지나온 차례의 거꾸로 돌아가고, 떠날 때 적어 둔 것(포커스 자리)을 돌려준다', () => {
    const h = make();
    go(h, 'main', 'garage');
    go(h, 'garage', 'setup');
    expect(h.depth).toBe(2);
    expect(h.back()).toEqual({ screen: 'garage', memo: 'garage의 포커스' });
    expect(h.back()).toEqual({ screen: 'main', memo: 'main의 포커스' });
    expect(h.back()).toBeUndefined();
  });

  it('메인 → 레이스 설정 → 차고(차 바꾸기): 뒤로 가면 레이스 설정, 그다음 메인', () => {
    const h = make();
    go(h, 'main', 'setup');
    go(h, 'setup', 'garage');
    expect(unwind(h)).toEqual(['setup', 'main']);
  });

  it('메인 → 기록 → 레이스 설정: 뒤로 가면 기록, 그다음 메인', () => {
    const h = make();
    go(h, 'main', 'records');
    go(h, 'records', 'setup');
    expect(unwind(h)).toEqual(['records', 'main']);
  });
});

describe('ScreenHistory — 같은 화면은 한 번만 남는다(순환)', () => {
  it('차고 ↔ 레이스 설정을 여러 번 오가도 이력은 자라지 않고, 뒤로 가면 바로 앞 화면이다', () => {
    const h = make();
    go(h, 'main', 'garage');
    for (let i = 0; i < 5; i++) {
      go(h, 'garage', 'setup');
      go(h, 'setup', 'garage');
    }
    // 지금 차고: 레이스 설정에서 왔다.
    expect(h.depth).toBe(2);
    expect(unwind(h)).toEqual(['setup', 'main']);
  });

  it('이미 지나온 화면으로 다시 가면 그 화면의 옛 자리는 지운다(뒤로 가다가 같은 화면을 두 번 만나지 않는다)', () => {
    const h = make();
    go(h, 'main', 'records');
    go(h, 'records', 'setup');
    go(h, 'setup', 'garage');
    go(h, 'garage', 'setup');
    // 지금 레이스 설정: 차고에서 왔다. 차고 앞의 옛 레이스 설정은 사라졌다.
    expect(unwind(h)).toEqual(['garage', 'records', 'main']);
  });

  it('포커스 자리는 가장 최근에 떠날 때의 것으로 바뀐다', () => {
    const h = make();
    h.leave({ screen: 'main', memo: '차고' }, 'garage');
    h.leave({ screen: 'garage', memo: '색상' }, 'setup');
    h.leave({ screen: 'setup', memo: '차 바꾸기' }, 'garage');
    h.leave({ screen: 'garage', memo: '911' }, 'setup');
    expect(h.back()).toEqual({ screen: 'garage', memo: '911' });
    expect(h.back()).toEqual({ screen: 'main', memo: '차고' });
    expect(h.back()).toBeUndefined();
  });

  it('같은 화면으로 가는 것은 적지 않는다', () => {
    const h = make();
    go(h, 'main', 'setup');
    go(h, 'setup', 'setup');
    expect(unwind(h)).toEqual(['main']);
  });
});

describe('ScreenHistory — 한 화면 잊기', () => {
  it('forget하면 그 화면만 빠지고 나머지 차례는 그대로다(메뉴의 로그인 문 — 문에 걸린 화면)', () => {
    const h = make();
    go(h, 'main', 'records');
    go(h, 'records', 'setup');
    go(h, 'setup', 'garage');
    h.forget('records');
    expect(unwind(h)).toEqual(['setup', 'main']);
  });

  it('이력에 없는 화면이면 아무 일도 없다', () => {
    const h = make();
    go(h, 'main', 'setup');
    h.forget('garage');
    expect(unwind(h)).toEqual(['main']);
  });
});

describe('ScreenHistory — 비우기', () => {
  it('clear하면 돌아갈 곳이 없다(메인·타이틀 도착, 레이스 시작)', () => {
    const h = make();
    go(h, 'main', 'garage');
    go(h, 'garage', 'setup');
    h.clear();
    expect(h.depth).toBe(0);
    expect(h.back()).toBeUndefined();
  });
});
