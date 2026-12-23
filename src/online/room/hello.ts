import { isNum, isRecord, parseJson } from '../json';
import { fits, isShort, parseCar, parseConfig } from './parse';
import { ROOM_PROTOCOL } from './protocol';
import type { RoomConfig } from './protocol';
import type { CarPick } from './state';

/**
 * 소켓을 열 때 주소에 싣는 첫인사. 방은 게임을 몰라 버전 · 차 · 처음 설정을 모두 브라우저가 준다.
 * 주소에 싣는 까닭: 방이 첫 메시지를 기다리지 않고 바로 앉힐 수 있다(앉지 않은 채 열려 있는 소켓이 없다).
 */
export interface Hello {
  /** 전송 규칙의 버전(ROOM_PROTOCOL). */
  v: number;
  /** 게임 버전. 섞이면 출발만 막힌다. */
  build: string;
  car: CarPick;
  /** 방 설정. 방을 새로 지을 때만 쓰지만 늘 싣는다 — 만든 사람의 입장권은 코드로 다시 와도 방을 새로 지을 수 있고, 답에는 그 구분이 없다. */
  config: RoomConfig;
  /** 창 번호: 방과의 연결을 쥔 창(RoomClient)마다 하나인 무작위 글자. 한 사람이 창을 둘 열면 방이 이것으로 어느 창의 자리인지 가린다. */
  win: string;
  /** 이 창이 이 방에 들어온 적이 있다(환영을 한 번이라도 받았다). */
  again: boolean;
}

export const writeHello = ({ v, build, car, config, win, again }: Hello): string => JSON.stringify({ v, build, car, config, win, again });

/**
 * 첫인사 읽기(방 서버). 아는 칸만 담은 새 객체, 틀린 꼴이면 undefined(던지지 않는다).
 * 전송 규칙의 버전이 다르면 나머지는 보지 않고 'version'이다: 꼴이 바뀌어 버전이 오른 것이라 옛 눈으로는 읽을 수 없고,
 * 버리면 그 사람은 까닭 없이 못 들어온다. 부르는 쪽은 소켓을 받은 뒤 CLOSE.version으로 닫아 새로 고침을 안내한다.
 */
export function readHello(text: string): Hello | 'version' | undefined {
  const h = fits(text) ? parseJson(text) : undefined;
  if (!isRecord(h) || !isNum(h.v)) return undefined;
  if (h.v !== ROOM_PROTOCOL) return 'version';
  const car = parseCar(h.car);
  const config = parseConfig(h.config);
  const { v, build, win, again } = h;
  return isShort(build) && car && config && isShort(win) && typeof again === 'boolean' ? { v, build, car, config, win, again } : undefined;
}

/** 입장권으로 들어가는 소켓 주소. url은 입장권 답의 것(끝에 / 없음). */
export const joinUrl = (url: string, ticket: string, hello: Hello): string => address(url, { ticket, hello: writeHello(hello) });

/** 재입장 토큰으로 다시 잇는 소켓 주소. 토큰만으로는 어느 방인지 몰라 코드도 싣는다. */
export const resumeUrl = (url: string, code: string, resume: string, hello: Hello): string => address(url, { code, resume, hello: writeHello(hello) });

const address = (url: string, query: Record<string, string>): string => `${url}/ws?${new URLSearchParams(query)}`;
