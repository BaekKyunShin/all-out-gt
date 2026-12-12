import type { Surface } from '../data/challenge';
import type { AssistLevel } from '../sim/vehicle/assistLevels';

/**
 * 기록 올리기 한 건(브라우저가 보내고 서버가 검증한다, 설계 3-3). 칸(트랙·노면·차·보조)과 조작 기록만 보낸다 —
 * 서버는 이것으로 같은 판을 짓고(soloStart) 다시 달려 랩을 낸다. 움직임·표지·날짜·시작 자리는 보내지 않는다(믿지 않으므로).
 */
export interface Submission {
  trackId: string;
  surface: Surface;
  carId: string;
  assists: AssistLevel;
  /** 기록할 때의 SIM_VERSION. */
  sim: number;
  /** base64(encodeInputs(조작 기록)). */
  inputs: string;
  /** 브라우저가 잰 랩(서버는 믿지 않고 비교 로그에만 쓴다). */
  clientLapMs?: number;
}
