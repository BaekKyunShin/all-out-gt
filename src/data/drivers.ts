import { DMath } from '../sim/math/detMath';

/**
 * 가상 드라이버 명단(상대 차의 정체성). 모두 지어낸 이름이다 — 실존 인물을 쓰지 않는다.
 * 팀은 세계에 이미 있는 가상 팀(피트 차고 간판·대형 화면 순위표, `src/render/track/scenery/venueSigns.ts`의 TEAMS)이고
 * 팀마다 한 명이다. 레이스마다 누가 나오는지는 시드로 정한다(`src/app/lineup.ts`).
 */
export interface Driver {
  /** 이름 + 성(라틴 문자). */
  name: string;
  /** 방송 약칭: 성의 앞 세 글자(대문자). 순위표에 이것이 보인다. */
  tag: string;
  /** 팀 약칭(TEAMS의 code). */
  team: string;
}

export const DRIVERS: readonly Driver[] = [
  { name: 'Matteo Rivani', tag: 'RIV', team: 'VEL' },
  { name: 'Elias Halden', tag: 'HAL', team: 'NOR' },
  { name: 'Mina Tarsik', tag: 'TAR', team: 'AUR' },
  { name: 'Brock Dunmore', tag: 'DUN', team: 'IRN' },
  { name: 'Ines Quevara', tag: 'QUE', team: 'SOL' },
  { name: 'Owen Fairlight', tag: 'FAI', team: 'KES' },
  { name: 'Priya Lashari', tag: 'LAS', team: 'MER' },
  { name: 'Viktor Grauber', tag: 'GRA', team: 'TIT' },
  { name: 'Camille Wren', tag: 'WRE', team: 'ZEP' },
  { name: 'Doyun Kang', tag: 'KAN', team: 'OBS' },
];

/** 짧은 이름: 이름 머리글자 + 성("M. Rivani"). 결과표처럼 자리가 좁은 곳에 쓴다. */
export function shortName(driver: Driver): string {
  const parts = driver.name.split(' ');
  const family = parts.pop()!;
  return parts.length ? `${parts.map((p) => `${p[0]}.`).join(' ')} ${family}` : family;
}

/** 이보다 어두운 바탕색(상대 휘도)은 어두운 HUD 판 위에서 띠로 보이지 않는다. */
const DARK_LUMINANCE = 0.04;

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v: number): number => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : DMath.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

/**
 * 팀을 대표하는 한 가지 색(#rrggbb): 순위표의 띠와 그 팀 차의 도색에 같이 쓴다 — 트랙에서 본 차 색으로 순위표의 줄을 찾을 수 있다.
 * 보통은 간판 바탕색이고, 바탕이 검정에 가까운 팀은 간판 글자색(강조색)이다.
 */
export function liveryColor(team: { color: string; fg: string }): string {
  return (luminance(team.color) < DARK_LUMINANCE ? team.fg : team.color).toLowerCase();
}
