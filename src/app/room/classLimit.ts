import { canDrive } from '../../online/room/protocol';
import type { RoomConfig } from '../../online/room/protocol';
import type { CarClass } from '../../sim/vehicle/types';
import { CLASS_ORDER } from '../../ui/menu/model';

/**
 * 방의 차 등급 제한. 방장은 상한(「A 이하」)을 고르고, 등급의 순서를 모르는 방은 고를 수 있는 등급의 목록만 안다(RoomConfig.classes).
 * 둘 사이는 여기서만 바꾼다.
 */

type Classes = RoomConfig['classes'];

/** 이 등급의 차를 고를 수 있나(방이 준비와 출발을 막는 규칙 그대로). */
export { canDrive };

/** 방장이 고르는 상한(null = 제한 없음), 느슨한 것부터. 가장 높은 등급 이하는 제한 없음과 같아 없다. */
export const CLASS_CAPS: readonly (CarClass | null)[] = [null, ...CLASS_ORDER.slice(0, -1).reverse()];

/** 상한 → 방에 보내는 목록(높은 등급부터). */
export const classesUpTo = (cap: CarClass | null): Classes =>
  cap === null || cap === CLASS_ORDER.at(-1) ? null : CLASS_ORDER.slice(0, CLASS_ORDER.indexOf(cap) + 1).reverse();

/** 목록 → 상한. */
export function classCapOf(classes: Classes): CarClass | null {
  const top = topOf(classes);
  return top === undefined || top === CLASS_ORDER.at(-1) ? null : top;
}

/** 대기실에 보일 AI의 등급: 방장 차의 등급. 방장이 아직 제한에 걸리는 차를 타고 있으면 고를 수 있는 가장 높은 등급이다. */
export const aiClassOf = (classes: Classes, hostClass: string): string => (canDrive(classes, hostClass) ? hostClass : topOf(classes) ?? hostClass);

const topOf = (classes: Classes): CarClass | undefined => CLASS_ORDER.findLast((c) => classes?.includes(c));
