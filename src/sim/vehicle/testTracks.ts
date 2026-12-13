import { DMath } from '../math/detMath';
import { buildTrack, type ControlPoint, type Track } from '../track/track';

/** 테스트용 트랙 모음. 노면은 전부 아스팔트라 도로 밖으로 나가도 그립이 같다. */

function ring(radius: number, n: number, height: (a: number) => number = () => 0, bank = 0): ControlPoint[] {
  return Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2;
    return { x: radius * DMath.sin(a), z: radius * DMath.cos(a), y: height(a), bank };
  });
}

/** 거의 직선처럼 쓰는 큰 평지 원(반경 4km). */
export function flatTrack(): Track {
  return buildTrack({ points: ring(4000, 400), defaultWidth: 80, defaultRunoff: 400, defaultRunoffSurface: 'asphalt' });
}

/** 고저차 ±40m 원(반경 1km). θ=0에서 오르막이 가장 가파르다(4%). */
export function slopeTrack(): Track {
  return buildTrack({ points: ring(1000, 160, (a) => 40 * DMath.sin(a)), defaultWidth: 40, defaultRunoff: 200, defaultRunoffSurface: 'asphalt' });
}

/** 파장 100m·높이 ±5m 굴곡이 이어지는 원(반경 3km). 고속이면 크레스트에서 뜬다. */
export function bumpyTrack(): Track {
  const radius = 3000;
  const n = 1200;
  return buildTrack({
    points: ring(radius, n, (a) => 5 * DMath.sin((a * radius) / (100 / (2 * Math.PI)))),
    defaultWidth: 40,
    defaultRunoff: 200,
    defaultRunoffSurface: 'asphalt',
  });
}

/** 반경 200m, 왼쪽으로 도는 24° 뱅크 원. */
export function bankedTrack(): Track {
  return buildTrack({ points: ring(200, 72, () => 0, 24), defaultWidth: 20, defaultRunoff: 30, defaultRunoffSurface: 'asphalt' });
}
