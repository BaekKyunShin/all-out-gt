import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GamePages, HOLD_MS } from './prefetch';

/** 게임 HTML 받기: 손을 올렸을 때 미리 받고, 누를 때 그것을 쓴다. */
describe('게임 HTML(GamePages)', () => {
  let answers: Response[] = [];
  const get = vi.fn<(url: string) => Promise<Response>>(() => Promise.resolve(answers.shift() ?? new Response('새 게임')));
  let now = 0;
  const pages = (): GamePages => new GamePages(get as unknown as typeof fetch, () => now);
  beforeEach(() => {
    answers = [];
    now = 0;
    get.mockClear();
  });

  it('게임 페이지를 받는다', async () => {
    await expect(pages().get()).resolves.toBe('새 게임');
    expect(get.mock.calls.map(([url]) => url)).toEqual(['/play/']);
  });

  it(`받은 지 ${HOLD_MS / 1000}초가 안 됐으면 다시 받지 않는다(손을 올렸다가 바로 누른다)`, async () => {
    const p = pages();
    await p.get();
    now = HOLD_MS - 1;
    await p.get();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('오래 열어 둔 랜딩이면 다시 받는다 — 그사이 게임이 새로 배포됐으면 옛 HTML은 없어진 파일을 가리킨다', async () => {
    const p = pages();
    answers = [new Response('옛 게임'), new Response('새 게임')];
    await p.get();
    now = HOLD_MS;
    await expect(p.get()).resolves.toBe('새 게임');
  });

  it('답이 멈추면 끊는다 — 다음에 누를 때 멈춘 요청을 다시 쓰지 않는다', () => {
    void pages().get();
    expect((get.mock.calls[0] as unknown as [string, RequestInit])[1].signal).toBeInstanceOf(AbortSignal);
  });

  it('오류 답이면 거절하고, 다음에는 다시 받는다', async () => {
    const p = pages();
    answers = [new Response('', { status: 500 })];
    await expect(p.get()).rejects.toThrow('500');
    await expect(p.get()).resolves.toBe('새 게임');
  });
});
