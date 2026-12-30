import { DMath } from '../sim/math/detMath';

/**
 * 가상 드라이버 명단(상대 차의 정체성). 모두 지어낸 이름이다 — 실존 인물을 쓰지 않는다.
 * 팀은 세계에 이미 있는 가상 팀(피트 차고 간판·대형 화면 순위표, `teams.ts`의 TEAMS)이고
 * 팀마다 세 명이다. 절반은 귀에 익은 미국식 이름이고 나머지는 나라를 섞었다(사용자 결정 2026-12-30).
 * 한 판에는 팀마다 한 명만 나온다 — 누가 나오는지는 시드로 정한다(`src/app/lineup.ts`).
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
  { name: 'Matteo Rivaldi', tag: 'RIV', team: 'VEL' },
  { name: 'Ryan Parker', tag: 'PAR', team: 'VEL' },
  { name: 'Emily Brooks', tag: 'BRO', team: 'VEL' },
  { name: 'Elias Halden', tag: 'HAL', team: 'NOR' },
  { name: 'Freya Dahlgren', tag: 'DAH', team: 'NOR' },
  { name: 'Jason Walker', tag: 'WAL', team: 'NOR' },
  { name: 'Kate Carter', tag: 'CAR', team: 'AUR' },
  { name: 'Eric Bennett', tag: 'BEN', team: 'AUR' },
  { name: 'Ren Hayasaka', tag: 'HAY', team: 'AUR' },
  { name: 'Jack Stone', tag: 'STO', team: 'IRN' },
  { name: 'Megan Cooper', tag: 'COO', team: 'IRN' },
  { name: 'Sven Dekker', tag: 'DEK', team: 'IRN' },
  { name: 'Ines Castellar', tag: 'CAS', team: 'SOL' },
  { name: 'Diego Olmedo', tag: 'OLM', team: 'SOL' },
  { name: 'Kevin Morgan', tag: 'MOR', team: 'SOL' },
  { name: 'Owen Fairlight', tag: 'FAI', team: 'KES' },
  { name: 'Harry Ashford', tag: 'ASH', team: 'KES' },
  { name: 'Jessica Foster', tag: 'FOS', team: 'KES' },
  { name: 'Brian Mitchell', tag: 'MIT', team: 'MER' },
  { name: 'Amy Murphy', tag: 'MUR', team: 'MER' },
  { name: 'Sophie Locke', tag: 'LOC', team: 'MER' },
  { name: 'Viktor Steinbach', tag: 'STE', team: 'TIT' },
  { name: 'Lena Vogler', tag: 'VOG', team: 'TIT' },
  { name: 'Nick Turner', tag: 'TUR', team: 'TIT' },
  { name: 'Camille Delorme', tag: 'DEL', team: 'ZEP' },
  { name: 'Luc Fontenay', tag: 'FON', team: 'ZEP' },
  { name: 'Lucy Baker', tag: 'BAK', team: 'ZEP' },
  { name: 'Daniel Porter', tag: 'POR', team: 'OBS' },
  { name: 'Tyler Kelly', tag: 'KEL', team: 'OBS' },
  { name: 'Chiara Bellandi', tag: 'BEL', team: 'OBS' },
];

/** 짧은 이름: 이름 머리글자 + 성("M. Rivaldi"). 결과표처럼 자리가 좁은 곳에 쓴다. */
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
