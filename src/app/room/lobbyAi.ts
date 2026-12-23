import type { RoomView } from '../../online/room/protocol';
import { aiClassOf } from '../../ui/online/classLimit';
import type { RivalEntry } from '../lineup';
import { roomAi } from './roomAi';

/**
 * 대기실에 있는 AI들(room.ai의 차례대로). 방장 차의 등급에서 뽑으므로 방장이 차나 제한을 바꾸면 함께 바뀐다. 달리는 판의 AI는 race.aiClass로 굳어 있다.
 * RoomLink에 두지 않는다: 드라이버 명단이 간판 그림까지 불러와, 방 연결을 쓰는 서버 시험에 화면 코드가 딸려 간다.
 */
export function lobbyAi(room: RoomView): RivalEntry[] {
  const carClass = aiClassOf(room.config.classes, room.seats.find((s) => s.id === room.hostId)?.carClass ?? '');
  return room.ai.map((n) => roomAi(room.code, n, carClass));
}
