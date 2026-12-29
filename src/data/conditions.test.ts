import { describe, expect, it } from 'vitest';
import { ALPINE_CIRCUIT } from './tracks/alpine';
import { CANYON_CIRCUIT } from './tracks/canyon';
import { CITY_CIRCUIT } from './tracks/city';
import { COAST_CIRCUIT } from './tracks/coast';
import { resolveConditions, TIMES_OF_DAY, WEATHERS, SKY_META, type Conditions, type TimeOfDay, type TrackLook, type Weather } from './conditions';

describe('resolveConditions(트랙마다의 빛 — TrackLook)', () => {
  const look: TrackLook = { sunAzimuthDeg: { day: 238, night: 40 }, moonIntensity: 0.6, exposureBias: 0.45, hazeM: 25000 };

  it('look이 없으면(해안·도심) 값이 하나도 바뀌지 않고, 정하지 않은 항목은 원래 값이다', () => {
    for (const t of TIMES_OF_DAY) for (const w of WEATHERS) expect(resolveConditions(t, w, {})).toEqual(resolveConditions(t, w));
    expect(resolveConditions('sunset', 'clear', look).sunAzimuthDeg).toBe(resolveConditions('sunset', 'clear').sunAzimuthDeg);
    expect(resolveConditions('sunset', 'clear', { sunElevationDeg: { sunset: 7 } }).sunElevationDeg).toBe(7);
    expect(resolveConditions('day', 'clear', { sunElevationDeg: { sunset: 7 } }).sunElevationDeg).toBe(resolveConditions('day', 'clear').sunElevationDeg);
  });

  it('해 방위를 바꾸면 하늘 사진도 같은 만큼 돈다(사진 속 해와 그림자가 어긋나지 않게)', () => {
    const a = resolveConditions('day', 'clear');
    const b = resolveConditions('day', 'clear', look);
    expect(b.sunAzimuthDeg).toBe(238);
    expect(b.skyRotationDeg - a.skyRotationDeg).toBeCloseTo(238 - a.sunAzimuthDeg, 9);
  });

  it('달 세기는 밤에만, 노출 기준은 모든 시간에 더한다', () => {
    expect(resolveConditions('night', 'clear', look).sunIntensity).toBeCloseTo(0.6, 9);
    expect(resolveConditions('day', 'clear', look).sunIntensity).toBe(resolveConditions('day', 'clear').sunIntensity);
    expect(resolveConditions('day', 'snow', look).autoExposure.refLog2 - resolveConditions('day', 'snow').autoExposure.refLog2).toBeCloseTo(0.45, 9);
  });

  it('공기층(hazeM)은 음수 밀도 = 지수 안개: 맑으면 4.6km 산이 또렷하고, 눈이면 조금 흐리고, 비·안개면 가려진다', () => {
    const seen = (w: Weather, m: number): number => {
      const d = resolveConditions('day', w, look).fogDensity;
      expect(d).toBeLessThan(0);
      return Math.exp(d * m);
    };
    expect(seen('clear', 4600)).toBeGreaterThan(0.8);
    expect(seen('snow', 4600)).toBeGreaterThan(0.55);
    expect(seen('snow', 4600)).toBeLessThan(0.75);
    expect(seen('rain', 4600)).toBeLessThan(0.12);
    expect(seen('fog', 600)).toBeLessThan(0.05);
    expect(seen('fog', 40)).toBeGreaterThan(0.7);
  });
});

describe('resolveConditions(달빛이 밝은 고장 — TrackLook.nightSky)', () => {
  const plain: TrackLook = { countryside: true };
  const look: TrackLook = { ...plain, nightSky: { gain: 1.9, flatten: 1.6, tint: [0.56, 0.88, 1.45], moon: [0.62, 0.66, 0.78] } };
  /** 하늘 사진의 한 점(저장된 밝기 s)이 화면에서 갖는 밝기(sky.ts photoSky와 같은 셈). */
  const shown = (c: Conditions, s: number): number => (s * c.skyIntensity) / (1 + c.skyFlatten * s);

  it('맑은 밤하늘의 어두운 쪽은 두 배 가까이 밝아지고, 이미 환한 달 쪽은 거의 그대로다', () => {
    const [a, b] = [resolveConditions('night', 'clear', plain), resolveConditions('night', 'clear', look)];
    expect(shown(b, 0.04) / shown(a, 0.04)).toBeGreaterThan(1.6);
    expect(shown(b, 0.04) / shown(a, 0.04)).toBeLessThan(2);
    expect(shown(b, 0.6) / shown(a, 0.6)).toBeLessThan(1.15);
    expect(b.sunIntensity).toBe(a.sunIntensity);
  });

  it('하늘은 더 푸르고 달빛은 덜 푸르다: 붉은 바위가 잿빛이 되지 않는다', () => {
    const [a, b] = [resolveConditions('night', 'clear', plain), resolveConditions('night', 'clear', look)];
    expect(b.skyTint[2] / b.skyTint[0]).toBeGreaterThan(a.skyTint[2] / a.skyTint[0]);
    expect(b.sunColor[2] / b.sunColor[0]).toBeLessThan((a.sunColor[2] / a.sunColor[0]) * 0.85);
    expect(b.skyZenithTint).toEqual(b.skyTint);
  });

  it('다른 시간과 흐린 밤은 그대로다', () => {
    for (const t of TIMES_OF_DAY) for (const w of WEATHERS) if (t !== 'night' || w !== 'clear') expect(resolveConditions(t, w, look), `${t} ${w}`).toEqual(resolveConditions(t, w, plain));
  });
});

describe.each([['레드 캐니언', CANYON_CIRCUIT.look], ['알프스', ALPINE_CIRCUIT.look]])('resolveConditions(공기에 뜬 것이 받는 빛 — TrackLook.airLight): %s', (_name, look) => {
  const at = (t: TimeOfDay, w: Weather): Conditions => resolveConditions(t, w, look);
  const y = (c: readonly number[]): number => c[0]! * 0.2126 + c[1]! * 0.7152 + c[2]! * 0.0722;
  /** 볕 드는 곳에서 흰 알갱이가 내는 밝기. */
  const open = (t: TimeOfDay, w: Weather): number => y(at(t, w).air!.sky) + y(at(t, w).air!.sun);

  it('흐린 노을은 흐린 낮의 절반이 안 되고, 흐린 밤은 1/12도 안 된다(어두운 길 위에 흰 덩어리로 뜨지 않게)', () => {
    for (const w of ['rain', 'fog', 'snow'] as const) {
      expect(open('sunset', w), w).toBeLessThan(open('day', w) * 0.5);
      expect(open('night', w), w).toBeLessThan(open('day', w) / 12);
    }
  });

  it('밤에 바퀴가 튀긴 물과 눈은 뒤의 하늘보다 조금 밝다: 미등과 전조등이 되비친다(안 보이면 빗길과 눈길의 속도감이 사라진다)', () => {
    for (const w of ['rain', 'snow'] as const) expect(open('night', w) / y(at('night', w).fogColor), w).toBeGreaterThan(1.2);
  });

  it('맑은 날의 볕은 그늘보다 세 배 넘게 밝고, 노을의 볕은 붉다', () => {
    const { air } = at('day', 'clear');
    expect((y(air!.sky) + y(air!.sun)) / y(air!.sky)).toBeGreaterThan(3);
    const dusk = at('sunset', 'clear').air!;
    expect(dusk.sun[0] / dusk.sun[2]).toBeGreaterThan(4);
  });

  it('그 자리의 하늘과 같은 밝기다: 흐린 날의 흰 알갱이는 보이는 하늘의 0.6~1.7배', () => {
    for (const t of TIMES_OF_DAY) for (const w of ['rain', 'fog', 'snow'] as const) {
      const ratio = open(t, w) / y(at(t, w).fogColor);
      expect(ratio, `${t} ${w}`).toBeGreaterThan(0.6);
      expect(ratio, `${t} ${w}`).toBeLessThan(1.7);
    }
  });
});

describe('resolveConditions(airLight를 켜지 않은 서킷)', () => {
  it('해안과 도심에는 공기의 빛이 없다(시간대마다 정해 둔 밝기 그대로)', () => {
    for (const look of [COAST_CIRCUIT.look, CITY_CIRCUIT.look]) for (const t of TIMES_OF_DAY) for (const w of WEATHERS) expect(resolveConditions(t, w, look).air).toBeUndefined();
  });

  it('켜도 하늘 · 해 · 안개 · 노출은 그대로다: 떠 있는 것의 밝기만 더한다', () => {
    const { airLight: _, ...plain } = ALPINE_CIRCUIT.look!;
    for (const t of TIMES_OF_DAY) for (const w of WEATHERS) {
      const { air, ...rest } = resolveConditions(t, w, ALPINE_CIRCUIT.look);
      expect(air).toBeDefined();
      expect(rest).toEqual(resolveConditions(t, w, plain));
    }
  });
});

describe('빗길에 비친 차의 밑을 어둡게(TrackLook.darkUnderside)', () => {
  it('알프스와 레드 캐니언에서만 켠다', () => {
    const on = [COAST_CIRCUIT, ALPINE_CIRCUIT, CITY_CIRCUIT, CANYON_CIRCUIT].filter((t) => t.look?.darkUnderside).map((t) => t.id);
    expect(on).toEqual(['alpine', 'canyon']);
  });
});

describe('resolveConditions(도시 불빛이 없는 산골 — TrackLook.countryside)', () => {
  const wild = (t: TimeOfDay, w: Weather): Conditions => resolveConditions(t, w, { countryside: true });
  const y = (c: readonly number[]): number => c[0]! * 0.2126 + c[1]! * 0.7152 + c[2]! * 0.0722;
  const CLOUDY: readonly Weather[] = ['rain', 'fog', 'snow'];

  it('맑은 낮과 노을은 그대로다', () => {
    for (const t of ['day', 'sunset'] as const) expect(wild(t, 'clear')).toEqual(resolveConditions(t, 'clear'));
  });

  it('맑은 밤: 하늘은 조금 더 밝고 푸르다(능선이 하늘에 드러난다). 달빛과 색은 옅어 길이 파랗게 물들지 않는다', () => {
    const c = wild('night', 'clear'), town = resolveConditions('night', 'clear');
    expect(y(c.fogColor)).toBeGreaterThan(y(town.fogColor) * 1.4);
    expect(c.fogColor[2]! / c.fogColor[0]!).toBeGreaterThan(1.8);
    expect(c.sunColor[2]! / c.sunColor[0]!).toBeLessThan(1.7);
    expect(c.saturation).toBeLessThan(1.1);
  });

  it('흐린 밤: 구름에 비칠 도시가 없어 하늘과 안개가 푸른 잿빛이고 도시보다 어둡지만, 능선이 읽힐 만큼은 밝다', () => {
    for (const w of CLOUDY) {
      const c = wild('night', w), town = resolveConditions('night', w);
      for (const col of [c.fogColor, c.skyHorizon, c.skyZenith]) expect(col[2], `${w} 파랑 ≥ 빨강`).toBeGreaterThan(col[0]!);
      expect(y(c.fogColor), w).toBeLessThan(y(town.fogColor) * 0.75);
      expect(y(c.fogColor), w).toBeGreaterThan(0.006);
      expect(y(c.skyZenith), `${w} 천정이 더 어둡다`).toBeLessThan(y(c.skyHorizon));
    }
    expect(y(wild('night', 'snow').fogColor), '눈밭이 되비춰 눈 오는 밤이 가장 밝다').toBeGreaterThan(y(wild('night', 'rain').fogColor));
  });

  it('흐린 노을: 온기만 남은 잿빛이다(화면 전체가 갈색 사진이 되지 않는다)', () => {
    for (const w of CLOUDY) {
      const c = wild('sunset', w), town = resolveConditions('sunset', w);
      expect(c.fogColor[0]! / c.fogColor[2]!, w).toBeLessThan(1.3);
      expect(c.fogColor[0]! / c.fogColor[2]!, w).toBeGreaterThan(1);
      expect(c.temperature, w).toBeLessThan(town.temperature * 0.6);
      expect(c.skyZenith[2]!, `${w} 머리 위 구름은 푸른 잿빛`).toBeGreaterThan(c.skyZenith[0]!);
      expect(y(c.fogColor), `${w} 낮보다 어둡다`).toBeLessThan(y(wild('day', w).fogColor) * 0.7);
    }
  });

  it('흐린 노을과 밤의 해·달은 구름 뒤다(젖은 길 위에 해가 비치지 않게). 흐린 밤은 등 없는 길도 읽히게 노출이 밝고, 투광등은 그만큼 약하다', () => {
    for (const w of CLOUDY) {
      for (const t of ['sunset', 'night'] as const) expect(wild(t, w).sunIntensity, `${t} ${w}`).toBeLessThan(resolveConditions(t, w).sunIntensity * 0.5);
      expect(wild('night', w).streetLights, w).toBeLessThan(resolveConditions('night', w).streetLights);
      expect(wild('night', w).autoExposure.refLog2, w).toBeGreaterThan(resolveConditions('night', w).autoExposure.refLog2 + 0.5);
    }
  });

  it('밤에는 전조등이 길을 더 멀리 밝힌다(가로등이 없다). 다른 조건과 다른 트랙은 320cd 그대로다', () => {
    for (const t of TIMES_OF_DAY) for (const w of WEATHERS) {
      expect(resolveConditions(t, w).headlightCd).toBe(320);
      expect(wild(t, w).headlightCd > 320, `${t} ${w}`).toBe(t === 'night');
    }
  });

  it('달릴 때 화면이 실제로 서는 노출: 등 없는 밤에는 눈 적응이 끝까지 올라가 있다. 다른 때와 다른 트랙은 기본 노출이다', () => {
    for (const t of TIMES_OF_DAY) for (const w of WEATHERS) {
      expect(resolveConditions(t, w).seenExposure, `${t} ${w}`).toBe(resolveConditions(t, w).exposure);
      const c = wild(t, w);
      expect(c.seenExposure, `산골 ${t} ${w}`).toBeCloseTo(t === 'night' ? c.exposure * 2 ** c.autoExposure.maxEv : c.exposure, 9);
    }
  });

  it('속도선은 도심과 낮에는 그대로고, 등 없는 밤에는 화면에서 도심의 절반 밝기다(검은 배경에 흰 막대로 뜨지 않게)', () => {
    const town = resolveConditions('night', 'clear');
    for (const t of TIMES_OF_DAY) for (const w of WEATHERS) {
      expect(resolveConditions(t, w).speedLines, `${t} ${w}`).toBe(town.speedLines);
      if (t !== 'night') expect(wild(t, w).speedLines, `산골 ${t} ${w}`).toBe(town.speedLines);
      else expect((wild(t, w).speedLines * wild(t, w).seenExposure) / (town.speedLines * town.seenExposure), `산골 ${t} ${w}`).toBeCloseTo(0.45, 1);
    }
  });

  it('눈 오는 날은 하늘 사진의 푸른 틈을 잿빛으로 지운다(다른 날과 다른 트랙은 사진 그대로)', () => {
    for (const t of TIMES_OF_DAY) for (const w of WEATHERS) {
      expect(resolveConditions(t, w).skyGrey, `${t} ${w}`).toBe(0);
      expect(wild(t, w).skyGrey, `${t} ${w}`).toBe(w === 'snow' ? 1 : 0);
    }
  });
});

describe('resolveConditions', () => {
  it('12가지 조합 모두 유효한 범위의 값을 낸다', () => {
    for (const t of TIMES_OF_DAY) {
      for (const w of WEATHERS) {
        const c = resolveConditions(t, w);
        for (const [k, v] of Object.entries(c)) {
          if (typeof v === 'number') expect(Number.isFinite(v), `${t}/${w} ${k}`).toBe(true);
        }
        expect(c.sunIntensity).toBeGreaterThan(0);
        expect(c.fogDensity).toBeGreaterThan(0);
        expect(c.cloudCover).toBeGreaterThanOrEqual(0);
        expect(c.cloudCover).toBeLessThanOrEqual(1);
        expect(c.wetness).toBeGreaterThanOrEqual(0);
        expect(c.wetness).toBeLessThanOrEqual(1);
        expect(c.sunElevationDeg).toBeGreaterThan(0);
      }
    }
  });

  it('날씨별 그립 배수: 맑음 1, 비 0.82, 안개 1, 눈 0.68', () => {
    expect(resolveConditions('day', 'clear').grip).toBe(1);
    expect(resolveConditions('day', 'rain').grip).toBeCloseTo(0.82);
    expect(resolveConditions('night', 'fog').grip).toBe(1);
    expect(resolveConditions('sunset', 'snow').grip).toBeCloseTo(0.68);
  });

  it('밤이나 안개·비·눈에는 헤드라이트를 켜고, 맑은 낮에는 끈다', () => {
    expect(resolveConditions('day', 'clear').headlights).toBe(false);
    expect(resolveConditions('night', 'clear').headlights).toBe(true);
    expect(resolveConditions('day', 'fog').headlights).toBe(true);
    expect(resolveConditions('sunset', 'rain').headlights).toBe(true);
  });

  it('번개는 밤 비에서만 친다', () => {
    expect(resolveConditions('night', 'rain').lightning).toBe(true);
    expect(resolveConditions('day', 'rain').lightning).toBe(false);
    expect(resolveConditions('night', 'snow').lightning).toBe(false);
  });

  it('흐린 날씨는 햇빛을 줄이고 안개를 짙게 한다', () => {
    const clear = resolveConditions('day', 'clear');
    const rain = resolveConditions('day', 'rain');
    const fog = resolveConditions('day', 'fog');
    expect(rain.sunIntensity).toBeLessThan(clear.sunIntensity);
    expect(fog.fogDensity).toBeGreaterThan(rain.fogDensity);
    expect(rain.fogDensity).toBeGreaterThan(clear.fogDensity);
    expect(rain.cloudCover).toBeGreaterThan(clear.cloudCover);
  });

  it('강수 종류와 젖음', () => {
    expect(resolveConditions('day', 'rain').precipitation).toBe('rain');
    expect(resolveConditions('day', 'snow').precipitation).toBe('snow');
    expect(resolveConditions('day', 'fog').precipitation).toBe('none');
    expect(resolveConditions('day', 'rain').wetness).toBe(1);
    expect(resolveConditions('day', 'clear').wetness).toBe(0);
    expect(resolveConditions('day', 'snow').snowCover).toBeGreaterThan(0.5);
  });

  it('가로등·창문 불빛은 밤에 가장 밝다', () => {
    const day = resolveConditions('day', 'clear');
    const night = resolveConditions('night', 'clear');
    expect(night.streetLights).toBeGreaterThan(day.streetLights);
    expect(night.windowLights).toBeGreaterThan(day.windowLights);
    expect(night.stars).toBeGreaterThan(0);
    expect(day.stars).toBe(0);
  });

  it('색은 0~1 선형 RGB 세 값이다', () => {
    const c = resolveConditions('sunset', 'clear');
    for (const col of [c.sunColor, c.skyZenith, c.skyHorizon, c.fogColor, c.hemiSky, c.hemiGround]) {
      expect(col).toHaveLength(3);
      for (const x of col) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('룩뎁: 빛·노출·색 기준값', () => {
  const combos = TIMES_OF_DAY.flatMap((t) => WEATHERS.map((w) => resolveConditions(t, w)));
  const luma = (c: readonly number[]): number => c[0]! * 0.2126 + c[1]! * 0.7152 + c[2]! * 0.0722;

  it('맑은 낮 햇빛:하늘빛 비율이 실제(수평면 기준 약 3~5배)와 맞다', () => {
    const c = resolveConditions('day', 'clear');
    const meta = SKY_META[c.skyMap];
    // 하늘 평균 휘도 ≈ 지평선·천정 평균(사진 원래 밝기) × 밝기 × 색조
    const sky = luma(meta.horizon.map((h, i) => ((h + meta.zenith[i]!) / 2) * c.skyIntensity * c.skyTint[i]!));
    const sunOnGround = c.sunIntensity * Math.sin((c.sunElevationDeg * Math.PI) / 180);
    const skyOnGround = Math.PI * sky * c.envIntensity;
    const ratio = sunOnGround / skyOnGround;
    expect(ratio).toBeGreaterThan(3);
    expect(ratio).toBeLessThan(5.5);
  });

  it('환경광 세기는 보이는 하늘과 같은 밝기(그늘이 하늘빛을 그대로 받는다)', () => {
    for (const c of combos) expect(c.envIntensity, `${c.time}/${c.weather}`).toBeCloseTo(1, 5);
  });

  it('자동 노출: 모든 조합에서 기준·범위·적응 시간이 올바르다', () => {
    for (const c of combos) {
      const ae = c.autoExposure;
      const id = `${c.time}/${c.weather}`;
      expect(Number.isFinite(ae.refLog2), id).toBe(true);
      expect(ae.strength, id).toBeGreaterThan(0);
      expect(ae.strength, id).toBeLessThanOrEqual(1);
      expect(ae.minEv, id).toBeLessThan(0);
      expect(ae.maxEv, id).toBeGreaterThan(0);
      // 90% 적응에 0.5~1.5초
      for (const tau of [ae.tauUp, ae.tauDown]) {
        expect(tau * Math.log(10), id).toBeGreaterThanOrEqual(0.5);
        expect(tau * Math.log(10), id).toBeLessThanOrEqual(1.5);
      }
      // 어두운 곳 들어갈 때가 나올 때보다 느리다
      expect(ae.tauUp, id).toBeGreaterThan(ae.tauDown);
    }
  });

  it('눈·안개는 노출 기준을 밝게 잡아 하얀 장면이 회색으로 눌리지 않는다(사진가의 +보정)', () => {
    for (const t of TIMES_OF_DAY) {
      const clear = resolveConditions(t, 'clear').autoExposure.refLog2;
      expect(resolveConditions(t, 'snow').autoExposure.refLog2).toBeGreaterThan(clear + 0.5);
      expect(resolveConditions(t, 'fog').autoExposure.refLog2).toBeGreaterThan(clear);
    }
  });

  it('밤은 노출 보정 폭이 낮보다 좁다(밤이 낮처럼 밝아지지 않게)', () => {
    const day = resolveConditions('day', 'clear').autoExposure;
    const night = resolveConditions('night', 'clear').autoExposure;
    expect(night.maxEv - night.minEv).toBeLessThan(day.maxEv - day.minEv);
    expect(night.maxEv).toBeLessThan(day.maxEv);
  });

  it('반사맵 주변 반사율: 눈 덮인 바닥은 밝고, 젖은 바닥은 어둡다(모두 0~1)', () => {
    const clear = resolveConditions('day', 'clear');
    const rain = resolveConditions('day', 'rain');
    const snow = resolveConditions('day', 'snow');
    for (const c of combos) for (const v of [...c.groundAlbedo, ...c.facadeAlbedo]) expect(v).toBeGreaterThan(0), expect(v).toBeLessThan(1);
    expect(luma(snow.groundAlbedo)).toBeGreaterThan(luma(clear.groundAlbedo) * 2);
    expect(luma(rain.groundAlbedo)).toBeLessThan(luma(clear.groundAlbedo));
    // 도시 바닥(아스팔트+보도) 0.1~0.2, 외벽 0.2~0.4
    expect(luma(clear.groundAlbedo)).toBeGreaterThan(0.1);
    expect(luma(clear.groundAlbedo)).toBeLessThan(0.2);
    expect(luma(clear.facadeAlbedo)).toBeGreaterThan(0.2);
    expect(luma(clear.facadeAlbedo)).toBeLessThan(0.4);
  });

  it('스플릿 톤은 밝기를 바꾸지 않고 색만 살짝(그늘·하이라이트 각각 ±8% 안)', () => {
    for (const c of combos) {
      for (const tint of [c.shadowTint, c.highlightTint]) {
        expect(luma(tint)).toBeCloseTo(1, 2);
        for (const v of tint) expect(Math.abs(v - 1)).toBeLessThan(0.08);
      }
    }
  });

  it('AO는 접촉부만: 반경 0.5~2m, 세기 1~3', () => {
    for (const c of combos) {
      expect(c.aoRadius).toBeGreaterThanOrEqual(0.5);
      expect(c.aoRadius).toBeLessThanOrEqual(2);
      expect(c.aoIntensity).toBeGreaterThanOrEqual(1);
      expect(c.aoIntensity).toBeLessThanOrEqual(3);
    }
  });

  it('블룸: 낮에는 흰 물체가 빛나지 않을 만큼 문턱이 높고, 밤에는 낮다', () => {
    const day = resolveConditions('day', 'clear');
    const night = resolveConditions('night', 'clear');
    expect(day.bloomThreshold).toBeGreaterThan(1);
    expect(night.bloomThreshold).toBeLessThan(day.bloomThreshold);
    for (const c of combos) {
      expect(c.bloomRadius).toBeGreaterThan(0);
      expect(c.bloomRadius).toBeLessThan(1);
    }
  });
});

describe('실사 하늘(HDRI) 선택', () => {
  const combos = TIMES_OF_DAY.flatMap((t) => WEATHERS.map((w) => resolveConditions(t, w)));

  it('모든 조합이 준비된 하늘 사진과 양수 밝기를 쓴다', () => {
    for (const c of combos) {
      expect(SKY_META[c.skyMap]).toBeDefined();
      expect(c.skyIntensity).toBeGreaterThan(0);
    }
  });

  it('맑으면 시간대 하늘, 비·안개는 흐린 하늘, 눈은 눈 하늘', () => {
    expect(resolveConditions('day', 'clear').skyMap).toBe('day');
    expect(resolveConditions('sunset', 'clear').skyMap).toBe('sunset');
    expect(resolveConditions('night', 'clear').skyMap).toBe('night');
    expect(resolveConditions('day', 'rain').skyMap).toBe('overcast');
    expect(resolveConditions('sunset', 'fog').skyMap).toBe('overcast');
    expect(resolveConditions('day', 'snow').skyMap).toBe('snow');
  });

  it('맑은 낮·노을은 햇빛 방향이 사진 속 태양과 같다(그림자와 하늘이 맞게)', () => {
    for (const t of ['day', 'sunset'] as const) {
      const c = resolveConditions(t, 'clear');
      const meta = SKY_META[c.skyMap]!;
      expect(Math.abs(c.sunElevationDeg - meta.sun.elevationDeg)).toBeLessThan(0.5);
      const az = (((meta.sun.azimuthDeg + c.skyRotationDeg - c.sunAzimuthDeg) % 360) + 540) % 360 - 180;
      expect(Math.abs(az)).toBeLessThan(0.5);
    }
  });

  it('안개 색은 하늘 지평선 색을 따른다(먼 건물이 하늘에 자연스럽게 녹게)', () => {
    const c = resolveConditions('day', 'clear');
    const meta = SKY_META[c.skyMap]!;
    const sky = meta.horizon.map((v, i) => v * c.skyIntensity * c.skyTint[i]!);
    const ratio = (a: number[]) => a[2]! / Math.max(1e-6, a[0]!);
    expect(Math.abs(ratio(c.fogColor) - ratio(sky))).toBeLessThan(0.15);
  });
});

describe('흐린 밤하늘: 낮은 구름에 비친 도시 불빛', () => {
  const luma = (c: readonly number[]): number => c[0]! * 0.2126 + c[1]! * 0.7152 + c[2]! * 0.0722;
  const GLOW = ['rain', 'fog', 'snow'] as const;
  /** 하늘 사진의 지평선·천정 띠가 화면에서 갖는 색(선형, 노출 전). 하늘 셰이더(sky.ts photoSky)와 같은 계산. */
  const skyBand = (c: Conditions, band: 'horizon' | 'zenith'): number[] => {
    const meta = SKY_META[c.skyMap];
    const tint = band === 'horizon' ? c.skyTint : c.skyZenithTint;
    // 밝은 구름 누르기: 저장값(원래 밝기 ÷ scale)의 휘도 Y에 대해 1 / (1 + skyFlatten × Y)
    const flat = 1 / (1 + (c.skyFlatten * luma(meta[band])) / meta.scale);
    return meta[band].map((v, i) => v * flat * c.skyIntensity * tint[i]!);
  };

  it('밤 비·안개·눈: 지평선 하늘과 안개가 검지도, 회색으로 뜨지도 않는다', () => {
    const clearNight = luma(skyBand(resolveConditions('night', 'clear'), 'horizon'));
    const sunsetRain = luma(skyBand(resolveConditions('sunset', 'rain'), 'horizon'));
    for (const w of GLOW) {
      const c = resolveConditions('night', w);
      for (const col of [skyBand(c, 'horizon'), c.fogColor]) {
        // 예전 값(0.006~0.007)은 화면에서 검정이었다. 맑은 밤 지평선(0.022)보다 밝고, 노을 비(0.17)의 절반보다 어둡다.
        expect(luma(col), w).toBeGreaterThan(clearNight);
        expect(luma(col), w).toBeGreaterThan(0.025);
        expect(luma(col), w).toBeLessThan(0.08);
        expect(luma(col), w).toBeLessThan(sunsetRain * 0.5);
      }
    }
  });

  it('지평선은 나트륨등 주황~분홍으로 따뜻하고, 천정은 더 어두운 자줏빛 회색이다', () => {
    for (const w of GLOW) {
      const c = resolveConditions('night', w);
      const h = skyBand(c, 'horizon');
      const z = skyBand(c, 'zenith');
      // 안개 낀 밤은 하늘 전체가 고르게 빛나 차이가 가장 작다(그래도 지평선이 25% 넘게 밝다).
      expect(luma(h), w).toBeGreaterThan(luma(z) * 1.25);
      // 천정도 검정은 아니다(구름 결이 보인다).
      expect(luma(z), w).toBeGreaterThan(0.008);
      // 지평선: 빨강이 가장 세고 파랑의 1.5배 이상(주황~분홍), 그래도 단색 주황은 아니다.
      expect(h[0]!, w).toBeGreaterThan(h[1]!);
      expect(h[0]! / h[2]!, w).toBeGreaterThan(1.5);
      expect(h[0]! / h[2]!, w).toBeLessThan(6);
      // 천정: 초록이 가장 약하고(자줏빛) 빨강·파랑이 크게 다르지 않다(회색에 가깝다).
      expect(z[1]!, w).toBeLessThan(Math.min(z[0]!, z[2]!));
      expect(z[0]! / z[2]!, w).toBeGreaterThan(0.55);
      expect(z[0]! / z[2]!, w).toBeLessThan(1.5);
      expect(Math.max(...z) / Math.min(...z), w).toBeLessThan(2);
      // 지평선이 천정보다 따뜻하다.
      expect(h[0]! / h[2]!, w).toBeGreaterThan(z[0]! / z[2]!);
    }
  });

  it('안개 색은 지평선 불빛을 따른다(먼 건물이 검은 허공이 아니라 빛나는 안개 속 실루엣으로 읽힌다)', () => {
    for (const w of GLOW) {
      const c = resolveConditions('night', w);
      const h = skyBand(c, 'horizon');
      c.fogColor.forEach((v, i) => expect(v / h[i]!, `${w} ${i}`).toBeCloseTo(1, 1));
      // 계산 하늘(사진이 오기 전)도 같은 색에서 출발한다: 사진이 도착할 때 검정 → 주황으로 튀지 않게.
      expect(luma(c.skyHorizon) / luma(h), w).toBeGreaterThan(0.6);
      expect(luma(c.skyHorizon) / luma(h), w).toBeLessThan(1.4);
      expect(luma(c.skyZenith), w).toBeLessThan(luma(c.skyHorizon));
    }
  });

  it('해(달) 쪽 안개 색: 흐린 밤에는 달이 구름에 가려 안개가 달 쪽으로 허옇게 뜨지 않는다', () => {
    for (const w of GLOW) {
      const c = resolveConditions('night', w);
      c.fogSunColor.forEach((v, i) => expect(v, `${w} ${i}`).toBeCloseTo(c.fogColor[i]!, 6));
    }
    // 나머지는 그대로: 해(달) 색과 안개 색을 섞는다(밤 0.85, 낮·노을 0.45 + 흐림 × 0.5). 낮·노을은 1.15배.
    for (const t of TIMES_OF_DAY) {
      for (const w of WEATHERS) {
        if (t === 'night' && w !== 'clear') continue;
        const c = resolveConditions(t, w);
        const k = t === 'night' ? 0.85 : 0.45 + c.overcast * 0.5;
        const gain = t === 'night' ? 1 : 1.15;
        c.fogSunColor.forEach((v, i) => expect(v, `${t}/${w} ${i}`).toBeCloseTo((c.sunColor[i]! + (c.fogColor[i]! - c.sunColor[i]!) * k) * gain, 6));
      }
    }
    // 맑은 밤은 달 쪽 안개가 푸르스름하게 밝다.
    const clear = resolveConditions('night', 'clear');
    expect(luma(clear.fogSunColor)).toBeGreaterThan(luma(clear.fogColor) * 2);
  });

  it('눈 오는 밤이 가장 밝고(눈밭이 불빛을 되비춘다), 안개 낀 밤은 하늘이 가장 고르다', () => {
    const [rain, fog, snow] = GLOW.map((w) => resolveConditions('night', w)) as [Conditions, Conditions, Conditions];
    expect(luma(skyBand(snow, 'horizon'))).toBeGreaterThan(luma(skyBand(rain, 'horizon')));
    expect(luma(skyBand(snow, 'horizon'))).toBeGreaterThan(luma(skyBand(fog, 'horizon')));
    const spread = (c: Conditions): number => luma(skyBand(c, 'horizon')) / luma(skyBand(c, 'zenith'));
    expect(spread(fog)).toBeLessThan(spread(rain));
    expect(spread(fog)).toBeLessThan(spread(snow));
  });

  it('천정 쪽 색조·구름 누르기는 흐린 밤에만 쓴다(나머지는 색조가 하나, 누르기 0이라 화면이 그대로다)', () => {
    for (const t of TIMES_OF_DAY) {
      for (const w of WEATHERS) {
        const c = resolveConditions(t, w);
        const id = `${t}/${w}`;
        if (t === 'night' && w !== 'clear') {
          expect(c.skyZenithTint, id).not.toEqual(c.skyTint);
          // 구름 전체가 아래에서 고르게 비치므로 해 쪽 밝은 구름(낮 사진에서 4배쯤 밝다)을 눌러 준다.
          expect(c.skyFlatten, id).toBeGreaterThan(1);
          expect(c.skyFlatten, id).toBeLessThanOrEqual(8);
        } else {
          expect(c.skyZenithTint, id).toEqual(c.skyTint);
          expect(c.skyFlatten, id).toBe(0);
        }
      }
    }
  });

  it('낮·노을·맑은 밤의 하늘·안개·하늘빛은 그대로다(회귀 방지)', () => {
    // [시간대, 날씨, 하늘 사진, 밝기, 색조, 안개 색, 반구광 하늘색]
    const expected: [TimeOfDay, Weather, string, number, number[], number[], number[]][] = [
      ['day', 'clear', 'day', 0.55, [1, 1, 1], [0.24294, 0.2611, 0.31679], [0.4793, 0.6584, 0.9131]],
      ['day', 'rain', 'overcast', 0.62, [1, 1, 1.02], [0.42161, 0.44889, 0.5125], [0.3685, 0.4127, 0.4749]],
      ['day', 'fog', 'overcast', 0.8, [1, 1, 1], [0.54402, 0.57921, 0.64833], [0.4907, 0.5552, 0.6459]],
      ['day', 'snow', 'snow', 0.95, [0.98, 1, 1.04], [0.57147, 0.57572, 0.57016], [0.538, 0.5957, 0.6766]],
      ['sunset', 'clear', 'sunset', 0.38, [1, 1, 1], [1, 0.72504, 0.47511], [0.2623, 0.2747, 0.552]],
      ['sunset', 'rain', 'overcast', 0.26, [1.2, 0.86, 0.68], [0.21217, 0.16189, 0.14328], [0.1771, 0.1834, 0.244]],
      ['sunset', 'fog', 'overcast', 0.34, [1.2, 0.88, 0.7], [0.27745, 0.21662, 0.19288], [0.2373, 0.246, 0.3357]],
      ['sunset', 'snow', 'snow', 0.4, [1.15, 0.9, 0.78], [0.28236, 0.21817, 0.18005], [0.2568, 0.2658, 0.343]],
      ['night', 'clear', 'night', 0.012, [0.8, 0.9, 1.15], [0.01571, 0.02303, 0.02949], [0.0232, 0.0356, 0.0844]],
    ];
    for (const [t, w, sky, intensity, tint, fog, hemi] of expected) {
      const c = resolveConditions(t, w);
      const id = `${t}/${w}`;
      expect(c.skyMap, id).toBe(sky);
      expect(c.skyIntensity, id).toBe(intensity);
      expect(c.skyTint, id).toEqual(tint);
      c.fogColor.forEach((v, i) => expect(v, `${id} 안개 ${i}`).toBeCloseTo(fog[i]!, 4));
      c.hemiSky.forEach((v, i) => expect(v, `${id} 하늘빛 ${i}`).toBeCloseTo(hemi[i]!, 3));
    }
  });
});
