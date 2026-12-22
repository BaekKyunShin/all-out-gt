import { hashString } from '../../core/rng';
import { CARS } from '../../data/cars';
import { lineupFrom, type RivalEntry } from '../lineup';

/**
 * 방의 AI 한 대(드라이버 · 차 · 팀 색). 방은 AI 번호만 알고, 저마다의 PC가 방 코드와 번호로 똑같이 뽑는다.
 * 앞 번호부터 차례로 정해지므로 뒤 번호가 있든 없든, 가운데 번호를 뺐든 같은 번호는 같은 AI다.
 * carClass = 그 등급 차만(대기실은 aiClassOf, 레이스는 race.aiClass가 늘 하나를 준다). null(시안)이거나 모르는 등급이면 모든 차에서 뽑는다.
 */
export function roomAi(code: string, index: number, carClass: string | null): RivalEntry {
  const pool = CARS.filter((c) => c.carClass === carClass);
  return lineupFrom(pool.length ? pool : CARS, index + 1, hashString(code))[index]!;
}
