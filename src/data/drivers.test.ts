import { describe, expect, it } from 'vitest';
import { TEAMS } from './teams';
import { DRIVERS, liveryColor, shortName } from './drivers';

/** 실제 선수의 방송 약칭(겹치면 실존 인물로 읽힌다). */
const REAL_TAGS = 'VER HAM LEC NOR SAI ALO RUS PER PIA GAS OCO STR TSU ALB HUL MAG BOT ZHO RIC SAR LAW BEA COL ANT DOO HAD BOR VET RAI MAS BUT WEB ROS KUB KOV GRO KVY GIO LAT MSC MAZ DEV SEN PRO LIN'.split(' ');

describe('가상 드라이버 명단', () => {
  it('서른 명이고, 세계에 이미 있는 팀(피트 차고 간판·대형 화면)마다 세 명씩이다', () => {
    expect(DRIVERS).toHaveLength(30);
    for (const t of TEAMS) expect(DRIVERS.filter((d) => d.team === t.code), t.code).toHaveLength(3);
  });

  it('약칭은 대문자 세 글자, 서로 다르고 팀 약칭과도 겹치지 않는다', () => {
    const tags = DRIVERS.map((d) => d.tag);
    for (const tag of tags) expect(tag).toMatch(/^[A-Z]{3}$/);
    expect(new Set(tags).size).toBe(tags.length);
    const teamCodes = new Set(TEAMS.map((t) => t.code));
    for (const tag of tags) expect(teamCodes.has(tag), tag).toBe(false);
  });

  it('약칭은 성의 앞 세 글자다(순위표의 약칭과 결과표의 이름이 이어진다)', () => {
    for (const d of DRIVERS) {
      const family = d.name.split(' ').at(-1)!;
      expect(d.tag, d.name).toBe(family.slice(0, 3).toUpperCase());
    }
  });

  it('이름은 서로 다르고, 실제 선수의 약칭을 쓰지 않는다', () => {
    expect(new Set(DRIVERS.map((d) => d.name)).size).toBe(DRIVERS.length);
    for (const d of DRIVERS) {
      expect(d.name).toMatch(/^\S+ \S+$/);
      expect(REAL_TAGS.includes(d.tag), d.tag).toBe(false);
    }
  });

  it('짧은 이름: 이름 머리글자 + 성', () => {
    expect(shortName({ name: 'Matteo Rivaldi', tag: 'RIV', team: 'VEL' })).toBe('M. Rivaldi');
  });

  it('짧은 이름은 결과표 칸에 맞춰 열두 글자까지다', () => {
    for (const d of DRIVERS) expect(shortName(d).length, d.name).toBeLessThanOrEqual(12);
  });
});

describe('팀 색(순위표 띠·차 도색)', () => {
  const team = (code: string) => TEAMS.find((t) => t.code === code)!;

  it('보통은 간판 바탕색 그대로', () => {
    expect(liveryColor(team('VEL'))).toBe('#c8102e');
    expect(liveryColor(team('SOL'))).toBe('#ffcc00');
    expect(liveryColor(team('NOR'))).toBe('#0b3d91');
  });

  it('바탕이 검정에 가까운 팀은 어두운 HUD 판에서 안 보이므로 간판 글자색(강조색)을 쓴다', () => {
    expect(liveryColor(team('IRN'))).toBe('#ff8a00');
    expect(liveryColor(team('OBS'))).toBe('#d4af37');
  });

  it('모든 팀의 색이 여섯 자리 16진수다(CSS·도색 양쪽에 쓴다)', () => {
    for (const t of TEAMS) expect(liveryColor(t), t.code).toMatch(/^#[0-9a-f]{6}$/);
  });
});
