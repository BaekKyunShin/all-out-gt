import { describe, expect, it } from 'vitest';
import { SaveStore, type StorageLike } from '../save/store';
import type { AssistLevel } from '../sim/vehicle/assistLevels';
import { linkSettings, type SettingsTarget } from './settingsLink';

function memoryStorage(): StorageLike {
  const data: Record<string, string> = {};
  return {
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => {
      data[k] = v;
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

function target(): SettingsTarget & { volumes: number[]; assists: AssistLevel[] } {
  const volumes: number[] = [];
  const assists: AssistLevel[] = [];
  return {
    volumes,
    assists,
    setVolume: (v) => {
      volumes.push(v);
    },
    setAssistLevel: (l) => {
      assists.push(l);
    },
  };
}

describe('저장된 설정 → 게임', () => {
  it('연결하는 순간 저장된 값을 적용한다(게임을 켰을 때)', () => {
    const save = new SaveStore(memoryStorage());
    save.update((d) => {
      d.settings.volume = 0.4;
      d.settings.assists = 2;
    });
    const t = target();
    linkSettings(save, t);
    expect(t.volumes).toEqual([0.4]);
    expect(t.assists).toEqual([2]);
  });

  it('설정 화면에서 값을 바꾸면(save.update) 그 즉시 적용한다', () => {
    const save = new SaveStore(memoryStorage());
    const t = target();
    linkSettings(save, t);
    save.update((d) => (d.settings.volume = 0));
    expect(t.volumes.at(-1)).toBe(0);
    save.update((d) => (d.settings.assists = 1));
    expect(t.assists.at(-1)).toBe(1);
  });

  it('설정이 아닌 저장(차 고르기·본 안내)에는 다시 적용하지 않는다', () => {
    const save = new SaveStore(memoryStorage());
    const t = target();
    linkSettings(save, t);
    save.update((d) => (d.last.carId = 'mazda-rx7'));
    save.update((d) => (d.seen.challengeIntro = true));
    expect(t.volumes).toHaveLength(1);
    expect(t.assists).toHaveLength(1);
  });

  it('연결을 끊으면 더 적용하지 않는다', () => {
    const save = new SaveStore(memoryStorage());
    const t = target();
    const off = linkSettings(save, t);
    off();
    save.update((d) => (d.settings.volume = 1));
    expect(t.volumes).toHaveLength(1);
  });
});
