import { CARS } from '../src/data/cars';
import { isRecord, parseJson } from '../src/online/json';
import { SAVE_KEY } from '../src/save/store';

const CAR_IDS = new Set(CARS.map((c) => c.id));

/**
 * 다시 온 사람의 지난번 차: 게임 저장(apex-overdrive:save — 같은 주소라 랜딩에서도 읽힌다)의 last.carId. 게임이 아는 차일 때만.
 * 마지막으로 고른 차는 PC 설정이라 계정·저장 버전과 상관없이 읽는다(게임 SaveStore도 버전과 상관없이 남긴다). 기록은 계정에 있어 여기서 읽지 않는다
 * (site/auth.ts). 읽기만 하고 절대 쓰지 않는다. 저장이 깨졌거나 저장소를 못 쓰면 조용히 없음.
 * 게임 링크가 레이스로 바로 갈 때 이 차를 붙이고(site/links.ts), 시작 버튼에 손이 머물면 이 차 모델을 미리 받는다(site/prefetch.ts).
 */
export function readLastCar(storage: Pick<Storage, 'getItem'> | null): string | undefined {
  let raw: string | null | undefined;
  try {
    raw = storage?.getItem(SAVE_KEY);
  } catch {
    return undefined;
  }
  const save = raw ? parseJson(raw) : undefined;
  const carId = isRecord(save) && isRecord(save.last) ? save.last.carId : undefined;
  return typeof carId === 'string' && CAR_IDS.has(carId) ? carId : undefined;
}
