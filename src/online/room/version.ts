import { SIM_VERSION } from '../../sim/version';

/** 방에서 달리는 규칙의 버전: 랩 세는 법 · 출발 자리 · 판의 시각 · 차끼리 부딪히는 모양(carOutlineMeta)처럼 물리(SIM_VERSION) 밖에서 저마다의 PC가 똑같이 정하는 것을 바꾸거나, 방에서 고를 수 있는 트랙을 더하거나(옛 탭은 그 트랙을 모른다) AI의 명단을 바꾸면 하나 올린다. */
export const ROOM_RULES = 7;

/** 첫인사에 싣는 게임 버전. 달릴 사람끼리 다르면 출발이 막힌다(새로 고치면 같아진다). 전송 꼴의 버전은 따로다(ROOM_PROTOCOL). */
export const ROOM_BUILD = `${SIM_VERSION}.${ROOM_RULES}`;
