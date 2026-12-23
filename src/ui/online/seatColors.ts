import type { SeatView } from '../../online/room/protocol';

/**
 * 방의 자리마다 하나씩인 색(0번 자리부터). 같은 사람을 여러 곳에서 알아보게 한다: 대기실의 채팅 이름과 자리 줄의 세로 띠.
 * 어두운 바탕의 작은 글자로 읽히는 밝기이고, 「준비 완료」 초록 · 경고 빨강과 떨어져 있다. 색약에게는 이름 뒤의 쌍점과 굵기가 함께 가른다.
 */
export const SEAT_TEXT_COLORS = ['#f79a48', '#74b1ff', '#ff8fc8', '#cdea58', '#4cc3cf', '#d9ccff', '#e0c39a', '#f0907f'] as const;

/** 그 사람의 색: 목록의 차례가 아니라 방이 준 자리 번호로 고른다(누가 나가도 남은 사람의 색은 그대로다). */
export const colorOf = ({ slot }: Pick<SeatView, 'slot'>): string => SEAT_TEXT_COLORS[slot]!;
