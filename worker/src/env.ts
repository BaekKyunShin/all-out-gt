import { ROOM_SECRET_MIN } from '../../src/online/room/ticket';
import type { Budget } from './budget';
import type { Room } from './room';

/** wrangler.jsonc의 바인딩과 비밀값. */
export interface Env {
  ROOM: DurableObjectNamespace<Room>;
  BUDGET: DurableObjectNamespace<Budget>;
  /** 소켓을 열 수 있는 페이지의 출처(쉼표로 나눔). */
  ALLOWED_ORIGINS: string;
  /** 입장권 비밀값. 게임 서버(Vercel)의 것과 같아야 한다. */
  ROOM_SECRET?: string;
  /** 비밀값을 바꾸는 동안만 두는 옛 값. */
  ROOM_SECRET_OLD?: string;
}

/** 하루 예산 객체는 하나다. */
export const budgetOf = ({ BUDGET }: Env): DurableObjectStub<Budget> => BUDGET.getByName('all');

/** 입장권을 확인할 비밀값들. 없거나 짧거나 앞뒤에 빈칸이 딸려 왔으면 undefined(게임 서버의 server/http/env.ts와 같은 잣대). */
export function secretsOf({ ROOM_SECRET, ROOM_SECRET_OLD }: Env): string[] | undefined {
  const secrets = [ROOM_SECRET ?? '', ...(ROOM_SECRET_OLD ? [ROOM_SECRET_OLD] : [])];
  return secrets.every((s) => s.length >= ROOM_SECRET_MIN && s === s.trim()) ? secrets : undefined;
}
