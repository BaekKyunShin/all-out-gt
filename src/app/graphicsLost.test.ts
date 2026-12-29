import { describe, expect, it, vi } from 'vitest';
import { graphicsLostNotice, onGraphicsLost } from './graphicsLost';

describe('onGraphicsLost — 그래픽 장치가 멈춘 것을 한 번 알린다', () => {
  const watch = () => {
    const canvas = new EventTarget(), win = new EventTarget(), told = vi.fn();
    onGraphicsLost(canvas, win, told);
    return { lose: () => canvas.dispatchEvent(new Event('webglcontextlost')), leave: () => win.dispatchEvent(new Event('pagehide')), told };
  };

  it('되살아났다가 다시 멈춰도 한 번이다(이미 안내가 떠 있다)', () => {
    const { lose, told } = watch();
    lose();
    lose();
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('게임을 떠나며 스스로 내놓는 것과 페이지가 사라지며 잃는 것은 멈춘 것이 아니다', () => {
    const { lose, leave, told } = watch();
    leave();
    lose();
    expect(told).not.toHaveBeenCalled();
  });
});

describe('graphicsLostNotice — 그래픽 장치가 멈췄을 때의 안내', () => {
  it('브라우저의 새로 고침 키를 알린다(윈도우 F5 · 맥 ⌘R) — 한 줄 알림이라 마침표는 없다', () => {
    expect(graphicsLostNotice(false)).toEqual(['그래픽 장치가 멈췄습니다', { keys: ['Ctrl', 'R'], label: '새로 고침' }]);
    expect(graphicsLostNotice(true)).toEqual(['그래픽 장치가 멈췄습니다', { keys: ['⌘', 'R'], label: '새로 고침' }]);
  });
});
