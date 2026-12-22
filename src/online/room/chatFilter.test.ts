import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { DRIVERS } from '../../data/drivers';
import { CURSE_LONG, CURSE_TOKENS } from '../bannedWords';
import { maskChat } from './chatFilter';
import { CHAT_MAX, parseClient } from './parse';

const size = (s: string): number => [...s].length;

/** 대기실에서 할 법한 말. 욕설 낱말과 글자가 겹치는 것을 일부러 많이 넣었다. */
const PLAIN = [
  // 그냥 하는 말
  'ㄱㄱ?', 'ㅇㅋ 레디', '차 좀 고르고ㅋㅋ', '패스 좀', '한 판 더 하자!', '네오 시티 5랩 고고', '개좋아', '개빠르네 ㅋㅋㅋ', '와 미쳤다 ㄷㄷ',
  '섹터 2에서 밀렸어', '아 배고파 치킨 시킬까', '부스트 아껴 써 😀', '비 오면 노면 미끄러워', 'gg 한 판만 더', '방장 누구야?',
  // 운영자 사칭을 막는 예약어는 채팅에서 보통 말이다
  '공식 기록 봤어?', '시스템 끄고 올게', '관리자 부르지 마', '개발자가 누구야', '운영팀 공지 봤어?', 'admin 계정 아니야', 'official 트랙이야?',
  'GM 차는 없나', 'all-out 이름 잘 지었네',
  // 차 · 숫자
  'class A로', '18번 코너 조심', '18년식 911 있어?', '2018년 모델이야', '455마력이면 충분해', '717마력 실화냐', '1:14.717 찍었다',
  'McLaren 720S 가자', 'RX-7이랑 GT-R 중에 골라', '갤럭시 a55로 들어왔어', '7시8분에 시작하자', '8시발 기차 타야 돼', 'P155 타이어', 'cockpit 시점 없어?',
  '18년아니고 19년식이야', '2018년아직도 타네', '혹시80점 넘었어?', '우리 4강간다', '몇시발 버스야?', '두시발 비행기래',
  'assist 끄고 해 봐', 'classic 카 좋다', 'analog 계기판 이쁘다', 'grape 색으로 칠해', 'sexy한 차 골랐네',
  '두개색 중에 뭐가 나아', '2개색 섞고 싶다', '무지개색은 없나', '세개색깔 다 이쁜데', '안개색으로 칠할래', '다섯개색 섞었어', '날개색깔 바꿨어', '날개색상 이쁘다',
  // 보다 · 자다의 끝말, 「-자지」
  '너 혼자지?', '내가 승자지ㅋㅋ', '뒤는 보지 마', '미니맵 보지 말고 앞을 봐', '맵은 보지도 않고 달리네', '아무도 안 보지?', '나만 보지ㅋㅋ',
  '한번 해보지 뭐', '람보 타보지 그래', '자지 말고 들어와', '아직 안 자지?', '더 자지 왜 왔어', '민수 자지?', '다들 벌써 자지ㅋㅋ', '거울 보지?', '너 앞 보지 ㅋㅋ',
  '너 F1 보지?', 'TV 보지?', 'TV보지ㅋㅋ', 'LCK 보지?', 'T1 보지?', '언니 자지?', '걔네 자지ㅋㅋ', '너네 자지?', '할머니 자지?', '안 해보지가 않아서',
  '보지요 당연히', '보지만 말고 들어와', '자지 그랬어', '보지 뭐', '자지 왜 들어왔어',
  // 띄어 쓰지 않은 말
  '시발점이 어디야?', '역시빨간 페라리지', '다시빨리 들어와', '민수씨벌써 왔어?', '동시발차 맞지?', '역시발컨이네ㅋㅋ', '치킨 2개시키자', '나 한강간다 찾지 마', '한강간 사람?', '도시발전 게임 같아', '다시 발로 밟아',
  '부스트 다시발동 언제 돼?', '다시발표한대', '다시발급 받았어', '신차 출시발표 봤어?', '임시발표래', '솜씨발휘 좀 해 봐', '자지금출발', '자자자지금가자',
  '치킨은 날개시키자고', '날개시키고 콜라도', '날개시키면 되지',
  // 그 밖의 보통 말
  '니거 차 뭐야', '이거 니거?', 'kkkk 또 졌다', 'okkkk 간다', '비번 xxx로 해 둬', '전염병 걸려서 집이야', '감염병 검사했어', '내 말 씹냐ㅋㅋ', '껌 씹는 중', '씹을 거 없나', '카톡 읽씹하냐', '내 말 씹음ㅋㅋ', '껌 씹다가', '벌레 씹은 표정', '씹기 힘들다', '왼쪽발이 저려',
  '시바견 스티커 붙이고 싶다', '아저씨바보 아니야?',
];

describe('채팅 욕설 가리기(설계 2-2)', () => {
  it('평범한 문장은 예순 개 넘게 하나도 가리지 않는다', () => {
    expect(new Set(PLAIN).size).toBeGreaterThanOrEqual(60);
    expect(PLAIN.filter((s) => maskChat(s) !== s)).toEqual([]);
  });

  it('차 · 드라이버 이름은 가리지 않는다', () => {
    for (const name of [...CARS.flatMap((c) => [c.brand, c.model, c.shortName]), ...DRIVERS.map((d) => d.name)]) expect(maskChat(name)).toBe(name);
  });

  it.each([
    // 욕설만 가리고 붙은 말(ㅋㅋ · 조사 · 뒷말)은 남긴다
    ['씨발ㅋㅋ', '***ㅋㅋ'], ['아 시발 또 졌네', '아 *** 또 졌네'], ['졌다시발', '졌다***'], ['나도시발', '나도***'], ['어이없게시발', '어이없게***'], ['게임시발', '게임***'], ['존나 빠르네', '*** 빠르네'], ['존나빠르네', '***빠르네'],
    ['병신아 거기서 박냐', '***아 거기서 박냐'], ['이 개새끼야!', '이 ***야!'], ['지랄하네 ㅋㅋ', '***하네 ㅋㅋ'], ['좆밥이네', '***밥이네'],
    ['미친놈ㅋㅋㅋ', '***ㅋㅋㅋ'], ['씹새끼', '***새끼'], ['이개색아', '이***아'], ['개시키야', '***야'], ['염병하네', '***하네'],
    ['섹스', '***'], ['내 보지', '내 ***'], ['자지ㅋㅋ', '***ㅋㅋ'], ['니 자지', '니 ***'], ['저 보지가', '저 ***가'], ['저 보지년', '저 ***년'], ['이보지년아', '이***년아'], ['씨발 보지', '*** ***'], ['틀딱이냐', '***이냐'], ['김치녀', '***'], ['쪽발이', '***'],
    ['fuck you', '*** you'], ['Fucking 느려', '***ing 느려'], ['oh SHIT!', 'oh ***!'], ['cocksucker', '***er'], ['tlqkf', '***'],
    // 짧은 낱말은 홀로 섰을 때만
    ['시바ㅋㅋ', '***ㅋㅋ'], ['kiss my ass.', 'kiss my ***.'], ['BigAss', 'Big***'], ['stfu', '***'], ['짱깨', '***'],
    // 이모지와 소문자가 두 글자인 글자(İ)가 앞에 있어도 가릴 자리가 어긋나지 않는다
    ['😀 \u0130 시발아', '😀 \u0130 ***아'],
  ])('%s → %s', (said, shown) => {
    expect(maskChat(said)).toBe(shown);
  });

  it.each([
    ['시-발', '***'], ['시1발아', '***아'], ['시8ㅋㅋ', '***ㅋㅋ'], ['18놈아', '***아'], ['18년아', '***아'], ['f_u_c_k', '***'],
    ['sh1t', '***'], ['5h1t', '***'], ['b1tch', '***'], ['fuuuuck', '***'], ['fuckkkk', '***'], ['assss', '***'], ['twats', '***'], ['s1ut', '***'], ['씨이발', '***'], ['a5s', '***'],
  ])('닉네임 규칙이 읽는 만큼의 피하기는 읽는다: %s → %s', (said, shown) => {
    expect(maskChat(said)).toBe(shown);
  });

  it.each(['시 발', '시.발', 'ㅅㅂ', '시\u0308발', '\uff53\uff48\uff49\uff54'])('그보다 더한 피하기는 쫓지 않는다(다시 발로 …처럼 평범한 말이 걸린다): %s', (said) => {
    expect(maskChat(said)).toBe(said);
  });

  it('봐주는 낱말에 덧붙인 욕설은 가린다', () => {
    expect(maskChat('peacock cock')).toBe('peacock ***');
    expect(maskChat('peacocksuck')).toBe('pea***');
    expect(maskChat('시발점 시발')).toBe('시발점 ***');
  });

  it('목록의 욕설은 홀로 쓰면 모두 가린다(채팅에서 보통 말인 셋만 빼고)', () => {
    const passed = [...CURSE_LONG, ...CURSE_TOKENS].filter((w) => maskChat(w) !== '***');
    expect(passed).toEqual(['kkk', 'xxx', '니거']);
  });

  it('붙여 쓴 욕설은 한 번만 가린다', () => {
    expect(maskChat('시발시발시발')).toBe('***');
    expect(maskChat('좆시바')).toBe('***');
    expect(maskChat('보지보지')).toBe('***');
  });

  it('가려도 60자를 넘지 않고, 하던 말은 잘리지 않는다', () => {
    // 한 글자 욕설은 「***」로 두 글자씩 늘어난다: 딱 60자까지는 그대로, 넘으면 별을 욕설 길이로 줄인다
    const fits = `좆${'가'.repeat(CHAT_MAX - 3)}`;
    expect(maskChat(fits)).toBe(`***${'가'.repeat(CHAT_MAX - 3)}`);
    const over = `좆${'가'.repeat(CHAT_MAX - 2)}`;
    expect(maskChat(over)).toBe(`*${'가'.repeat(CHAT_MAX - 2)}`);
    expect(maskChat('좆ㅋ'.repeat(CHAT_MAX / 2))).toBe('*ㅋ'.repeat(CHAT_MAX / 2));
    // 넷 이상인 욕설도 이때만 별이 셋을 넘는다: 가린 글이 원래 글보다 길어지지 않으면 된다
    expect(maskChat(`좆${'가'.repeat(CHAT_MAX - 6)}fuck`)).toBe(`***${'가'.repeat(CHAT_MAX - 6)}***`);
    expect(maskChat(`좆${'가'.repeat(CHAT_MAX - 5)}fuck`)).toBe(`*${'가'.repeat(CHAT_MAX - 5)}****`);
    // 이모지는 한 글자로 센다
    expect(maskChat(`좆${'😀'.repeat(CHAT_MAX - 3)}`)).toBe(`***${'😀'.repeat(CHAT_MAX - 3)}`);
  });

  it('무엇을 넣어도 빈 글이 아니고 60자 이내이며, 두 번 가려도 같다', () => {
    const around = ['', '아', 'ㅋㅋ', ' ', 'a', 'A', '1', '8', '-', '*', '좆', '보지', 'ass', '!', '시', '마'];
    const said = [...PLAIN, ...[...CURSE_LONG, ...CURSE_TOKENS].flatMap((w) => around.flatMap((a) => [`${a}${w}`, `${w}${a}`, `${w}${a}${w}`]))];
    for (const s of said) {
      const once = maskChat(s);
      expect(once.trim(), s).not.toBe('');
      expect(size(once), s).toBeLessThanOrEqual(CHAT_MAX);
      expect(maskChat(once), s).toBe(once);
    }
  });

  it('방이 받은 채팅(parse)을 그대로 넣는다', () => {
    const m = parseClient(JSON.stringify({ t: 'chat', text: '  시\u200b발 또 졌네 ' }));
    expect(m?.t === 'chat' && maskChat(m.text)).toBe('*** 또 졌네');
  });
});
