import '../src/ui/styles/fonts';
import '../src/ui/styles/global.css';
import '../src/ui/kit/tokens.css';
import '../src/ui/kit/kit.css';
import '../src/ui/menu/menu.css';
import '../src/ui/menu/screens/main.css';
import './leaderboard.css';
import './roomEntry.css';
import plateMenu from './plates/room-menu.jpg';
import plateSolo from './plates/room-solo.jpg';
import { LOGO_NAME, LOGO_SIZE } from '../src/core/brand/logo';
import { logoUrl } from '../src/core/brand/logoImage';
import { CARS } from '../src/data/cars';
import { defaultSave } from '../src/save/store';
import { h } from '../src/ui/kit/dom';
import { FocusScope } from '../src/ui/kit/focus';
import { dirFromCode } from '../src/ui/kit/focusNav';
import { button, focusable, menuList, stagger } from '../src/ui/kit/parts';
import { PromptBar, type Prompt } from '../src/ui/kit/promptBar';
import { nextRaceCard } from '../src/ui/menu/screens/main';
import { AccountCard, type AccountCardView } from '../src/ui/online/accountCard';

/*
 * 친구 방 들어가기 · 오류 시안(설계 docs/plans/2026-12-22-friend-rooms-design.md 2-1 · 2-6절). 가짜 데이터.
 * 메인 메뉴 · 계정 카드 · 「다음 레이스」 카드는 게임의 부품 그대로이고, 들어가기와 오류의 모양만 이 폴더(roomEntry.css)에 있다.
 * 장면: 메인 · 계정 카드 뒤는 메인 메뉴 그대로(room-menu.jpg), 들어가기부터는 내 차가 이미 출발 자리에 서 있다(room-solo.jpg) —
 * 「방 만들기」를 누르면 장면은 그대로고 목록과 코드만 나타난다(대기실 혼자 — room.html?state=alone).
 *
 * 주소: /lab/roomEntry.html                상태 목록
 *       ?state=<이름>
 */

interface Entry {
  what: string;
  /** 친 숫자. */
  code?: string;
  busy?: boolean;
  note?: string;
  focus: 'make' | 'code';
}
const WRONG = '방을 찾을 수 없습니다. 코드가 틀렸거나 이미 닫힌 방입니다.';
/** 들어가기(「친구와 레이스」를 고르면): 방 만들기 + 초대 코드. */
const ENTRY: Record<string, Entry> = {
  entry: { what: '처음 — 포커스는 「방 만들기」, 숫자를 치면 바로 코드 칸으로', focus: 'make' },
  entryTyping: { what: '코드를 치는 중', code: '4829', focus: 'code' },
  entryChecking: { what: '여섯째 숫자 — 확인 중', code: '482913', busy: true, focus: 'code' },
  entryNotFound: { what: '없는 코드 — 친 숫자를 남겨 견주어 보게 하고, 다음 숫자를 치면 비운다', code: '482931', note: WRONG, focus: 'code' },
};

interface Why {
  what: string;
  text: string;
  /** 까닭이나 할 일. 문장마다 하나 — 줄은 문장 사이에서만 바뀐다. */
  more: readonly string[];
  action: string;
}
/** 방에서 나왔거나 들어가지 못한 까닭(설계 2-6): 같은 틀에 문장과 할 일만 다르다. */
const WHY: Record<string, Why> = {
  linkNotFound: { what: '닫힌 방의 초대 링크로 왔다', text: '방을 찾을 수 없습니다', more: ['이미 닫힌 방일 수 있습니다.', '친구에게 새 초대 링크를 받거나 방을 직접 만들어 보세요.'], action: '방 만들기' },
  full: { what: '여덟 명이 찼다', text: '방이 가득 찼습니다', more: ['한 방에는 8명까지 들어갈 수 있습니다.', '자리가 나면 다시 시도해 주세요.'], action: '다시 시도' },
  kicked: { what: '방장이 내보냈다', text: '방장이 나를 방에서 내보냈습니다', more: ['이 방에는 다시 들어갈 수 없습니다.'], action: '방 만들기' },
  kickedAgain: { what: '내보내진 방에 다시 들어가려 했다', text: '이 방에는 다시 들어갈 수 없습니다', more: ['방장이 내보낸 적이 있는 방입니다.'], action: '방 만들기' },
  otherTab: { what: '같은 계정이 다른 곳에서 들어왔다', text: '다른 창이나 PC에서 같은 계정으로 들어왔습니다', more: ['같은 계정으로는 한 곳에서만 달릴 수 있습니다.', '이 창에서 이어서 하려면 아래 버튼을 눌러 주세요.'], action: '여기서 계속' },
  update: { what: '게임이 업데이트됐다', text: '게임이 새 버전으로 바뀌었습니다', more: ['새로 고침하면 이 방으로 바로 돌아옵니다.'], action: '새로 고침' },
  loggedOut: { what: '다른 창에서 로그아웃했다', text: '로그아웃되어 방에서 나왔습니다', more: ['다시 로그인하면 이 방으로 돌아옵니다.'], action: '로그인' },
  closed: { what: '오래 쉬어 방이 닫혔다', text: '오랫동안 레이스가 없어 방이 닫혔습니다', more: ['새 방을 만들면 친구를 다시 초대할 수 있습니다.'], action: '방 만들기' },
  down: { what: '방 서버를 쓸 수 없다', text: '서버에 연결할 수 없습니다', more: ['잠시 뒤 다시 시도해 주세요.', '혼자 하는 레이스는 지금도 할 수 있습니다.'], action: '다시 시도' },
  // 하루 몫(한국 시각 오전 9시에 풀린다)은 새 방부터 막히고 들어가기는 더 뒤에 막힌다 — 그래서 문장이 둘이다. 「오늘/내일」은 시계로 고른다(0시~8시 59분이면 오늘).
  limit: { what: '이용이 많아 새 방을 막았다(하루 몫의 70%)', text: '이용이 많아 지금은 새 방을 만들 수 없습니다', more: ['내일 오전 9시부터 다시 만들 수 있습니다.', '혼자 하는 레이스는 지금도 할 수 있습니다.'], action: '메뉴로' },
  limitJoin: { what: '이용이 많아 들어가기도 막았다(95%)', text: '이용이 많아 지금은 방에 들어갈 수 없습니다', more: ['내일 오전 9시부터 다시 할 수 있습니다.', '혼자 하는 레이스는 지금도 할 수 있습니다.'], action: '메뉴로' },
};

/** 까닭 줄: 한 줄에 다 들어가지 않으면 「〈닉네임〉 님의 방은」 뒤에서만 끊긴다(나머지 띄어쓰기는 끊기지 않는 빈칸). */
const roomReason = (host: string): string => `${host} 님의 방은`.replaceAll(' ', '\u00a0') + ' ' + '로그인하면 들어갈 수 있습니다'.replaceAll(' ', '\u00a0');

/** 초대 링크로 왔는데 로그인 전: 게임의 계정 카드 + 까닭 줄. */
const LOGIN: Record<string, { what: string; view: Partial<AccountCardView> & Pick<AccountCardView, 'mode'> }> = {
  login: { what: '초대 링크 · 이 PC가 처음', view: { mode: 'signup', reason: roomReason('Kyun') } },
  loginKnown: { what: '초대 링크 · 로그인한 적이 있는 PC', view: { mode: 'login', nick: '달리는거북이', reason: roomReason('Kyun') } },
  loginLong: { what: '12자 닉네임의 방', view: { mode: 'signup', reason: roomReason('한밤중고속도로드리프트왕') } },
  loginMenu: { what: '메인 메뉴에서 「친구와 레이스」를 손님이 골랐다', view: { mode: 'signup', reason: '친구와 레이스는 로그인하면 할 수 있습니다' } },
};

const params = new URLSearchParams(location.search);
const uiRoot = document.querySelector<HTMLElement>('#ui-root')!;
const plate = document.querySelector<HTMLImageElement>('#lab-plate')!;

const MOVE: Prompt = { keys: ['↑', '↓'], label: '항목' };
const SELECT: Prompt = { keys: ['Enter'], label: '선택' };

interface Frame {
  view: HTMLElement;
  bar: PromptBar;
  focus: FocusScope;
}

function frame(screen: string, scene: string): Frame {
  uiRoot.replaceChildren();
  plate.src = scene;
  const root = h('div', 'mn k-root', uiRoot);
  root.dataset.screen = screen;
  root.dataset.tod = 'sunset';
  root.dataset.weather = 'clear';
  const view = h('section', `mn-screen mn-screen--${screen}`, root);
  const bar = new PromptBar(root, 'mn-bar');
  return { view, bar, focus: new FocusScope(root) };
}

let keys: AbortController | null = null;
/** 시안 키: 방향키 포커스 · Enter 선택. own이 참을 돌려주면 거기서 끝난다. */
function listen(focus: FocusScope, own: (e: KeyboardEvent) => boolean = () => false): void {
  keys?.abort();
  keys = new AbortController();
  addEventListener(
    'keydown',
    (e) => {
      if (own(e)) return e.preventDefault();
      const dir = dirFromCode(e.code);
      if (e.code === 'Tab') focus.tab(e.shiftKey);
      else if (dir) focus.move(dir);
      else if (e.code === 'Enter' && !e.repeat) focus.current?.click();
      else return;
      e.preventDefault();
    },
    { signal: keys.signal },
  );
}

/** 메인 메뉴: 셋째 항목으로 들어간 「친구와 레이스」. */
function showMenu(): void {
  const f = frame('main', plateMenu);
  const logo = h('img', '', h('div', 'mn-brand k-enter', f.view));
  logo.alt = LOGO_NAME;
  logo.setAttribute('width', String(LOGO_SIZE.w));
  logo.setAttribute('height', String(LOGO_SIZE.h));
  logo.src = logoUrl();
  const who = h('div', 'mn-who k-enter', f.view);
  h('span', 'k-label', who, '계정');
  h('span', 'mn-who__nick', who, 'Kyun');
  const nav = h('nav', 'mn-main__nav', f.view);
  nav.setAttribute('aria-label', '메인 메뉴');
  const none = (): void => {};
  const list = menuList(
    nav,
    [
      { label: '싱글 레이스', hint: '컴퓨터가 모는 차들과 순위 겨루기', onSelect: none },
      { label: '기록 도전', hint: '혼자 한 바퀴 달려 랭킹에 도전', onSelect: none },
      { label: '친구와 레이스', hint: '초대 링크로 모여 함께 달리기', onSelect: () => open('entry') },
      { label: '차고', hint: `차 ${CARS.length}대와 색상`, onSelect: none },
      { label: '내 기록', hint: '트랙별 최고 기록과 통계', onSelect: none },
      { label: '설정', hint: '그래픽·주행 보조·소리', onSelect: none },
    ],
    { enter: true },
  );
  const card = nextRaceCard(f.view, defaultSave(), { kind: 'copy', race: undefined });
  f.bar.set([MOVE, SELECT, { keys: ['Esc'], label: '타이틀' }, { keys: ['C'], label: '크레딧' }, { keys: ['F'], label: '전체 화면' }]);
  // 좁은 창에서 카드가 조작 안내 줄에 붙으면 위로 올린다(게임은 main.ts liftOverPrompts).
  const end = Math.max(...[...f.bar.el.querySelectorAll('.k-prompt')].map((p) => p.getBoundingClientRect().right));
  card.classList.toggle('is-lifted', card.getBoundingClientRect().left - end < parseFloat(getComputedStyle(card).paddingLeft));
  stagger(f.view);
  f.focus.reset(f.view, list.items[2]!);
  listen(f.focus);
}

function showEntry(st: Entry): void {
  const f = frame('friends', plateSolo);
  h('h1', 'k-title mn-head k-enter', f.view, '친구와 레이스');
  const body = h('div', 're-body', f.view);
  const create = (): void => location.assign('./room.html?state=alone');
  /** 덜 친 채 Enter · 클릭: 조용히 무시하지 않고 남은 일을 말한다(하나도 안 쳤으면 설명 줄이 이미 말한다). */
  const short = (): void => {
    if (!code || code.length === 6) return;
    note.textContent = '6자리를 모두 입력해 주세요.';
    note.hidden = false;
  };
  // 두 갈래를 같은 짜임 「제목 → 한 줄 → 할 것」으로(사용자 2026-12-22: 「방 만들기와 초대 코드가 같아 보인다」).
  // 버튼은 대기실의 「초대 링크 복사」와 같은 자리 · 크기라 Enter를 누르면 글자만 바뀐다.
  const part = (title: string, say: string): HTMLElement => {
    const el = h('section', 're-part k-enter', body);
    const head = h('div', 're-part__head', el);
    h('h2', 're-part__t', head, title);
    h('p', 're-part__d', head, say);
    return el;
  };
  const make = button(part('방 만들기', '새 방을 열고 친구를 초대합니다.'), '만들기', create, 'go');
  make.classList.add('re-go', 'k-enter');
  make.setAttribute('aria-label', '방 만들기');
  const join = part('친구 방에 들어가기', '친구에게 받은 초대 코드 6자리를 입력하세요.');
  const field = focusable(join, 're-code k-enter', '', short);
  field.classList.toggle('is-busy', !!st.busy);
  field.setAttribute('aria-label', '초대 코드');
  const cells = h('span', 're-code__cells', field);
  let code = st.code ?? '';
  /** 틀린 코드가 그대로 남아 있다: 다음 숫자는 새 코드의 첫 숫자다(지우기는 끝 숫자부터). */
  let wrong = !!st.note;
  const paint = (): void => {
    cells.replaceChildren();
    for (let i = 0; i < 6; i++) h('span', `re-code__cell k-num${i === code.length ? ' is-next' : ''}`, cells, code[i] ?? '');
  };
  paint();
  const note = h('p', 're-code__note', body, st.note ?? '');
  note.setAttribute('role', 'status');
  note.hidden = !st.note;

  // 조작 안내 줄은 지금 듣는 키만: 코드 칸에서는 Enter가 할 일이 없고(여섯째 숫자에 바로 들어간다), 숫자를 친 뒤에는 지우기만 알리면 된다.
  const prompts = (): void => {
    const onCode = f.focus.current === field;
    const digits: Prompt[] = !onCode || !code ? [{ keys: ['0–9'], label: '초대 코드' }] : [...(wrong ? [{ keys: ['0–9'], label: '다시 입력' }] : []), { keys: ['⌫'], label: '지우기' }];
    f.bar.set([...(field.classList.contains('is-busy') ? [] : [MOVE, ...(onCode ? [] : [SELECT]), ...digits]), { keys: ['Esc'], label: '뒤로' }]);
  };
  f.view.addEventListener('focusin', prompts);
  // 「방 만들기」로 옮겨 가면 코드 이야기는 거둔다.
  make.addEventListener('focus', () => (note.hidden = true));
  stagger(f.view);
  f.focus.reset(f.view, st.focus === 'code' ? field : make);
  prompts();
  // 숫자는 포커스가 어디 있든 코드 칸으로 간다(흰 판도 따라간다). 여섯째 숫자에 바로 확인한다.
  listen(f.focus, (e) => {
    if (e.code === 'Escape') {
      open('menu');
      return true;
    }
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
    if (field.classList.contains('is-busy')) return true;
    if (digit === undefined && e.code !== 'Backspace') return false;
    if (digit === undefined && !code) return true;
    code = digit === undefined ? code.slice(0, -1) : ((wrong ? '' : code) + digit).slice(0, 6);
    wrong = false;
    note.hidden = true;
    paint();
    f.focus.focus(field);
    if (code.length === 6 && digit !== undefined) {
      field.classList.add('is-busy');
      setTimeout(() => (code === '482913' ? location.assign('./room.html?state=guest') : showEntry({ ...st, focus: 'code', busy: false, note: WRONG, code })), 900);
    }
    prompts();
    return true;
  });
}

function showWhy(st: Why): void {
  const f = frame('friends', plateSolo);
  h('h1', 'k-title mn-head k-enter', f.view, '친구와 레이스');
  const body = h('div', 're-body', f.view);
  h('p', 're-why k-enter', body, st.text).setAttribute('role', 'status');
  const more = h('p', 're-why__more k-enter', body);
  for (const line of st.more) {
    h('span', '', more, line);
    more.append(' ');
  }
  const go = button(body, st.action, () => {}, 'go');
  go.classList.add('re-go', 'k-enter');
  f.bar.set([SELECT, { keys: ['Esc'], label: '메뉴로' }]);
  stagger(f.view);
  f.focus.reset(f.view, go);
  listen(f.focus, (e) => {
    if (e.code !== 'Escape') return false;
    open('menu');
    return true;
  });
}

function showLogin(setup: (typeof LOGIN)[string]['view']): void {
  const f = frame('account', plateMenu);
  const place = h('div', 'ol-card-place', f.view);
  const v: AccountCardView = { nick: '', nickCheck: { kind: 'idle' }, password: '', again: '', ...setup };
  const card = new AccountCard(place, {
    onMode(mode) {
      v.mode = mode;
      card.set(v);
    },
    onInput(field, value) {
      v[field] = value;
      card.set(v);
    },
    onLeave() {},
    onSubmit() {},
  });
  card.set(v);
  f.bar.set([MOVE, { keys: ['Enter'], label: '다음' }, { keys: ['Esc'], label: '닫기' }]);
  f.focus.reset(f.view, v.nick ? card.fields.password : card.fields.nick);
}

const SECTIONS: readonly { title: string; states: Record<string, { what: string; show: () => void }> }[] = [
  {
    title: '들어가기',
    states: {
      menu: { what: '메인 메뉴의 셋째 항목', show: showMenu },
      ...Object.fromEntries(Object.entries(ENTRY).map(([k, st]) => [k, { what: st.what, show: () => showEntry(st) }])),
    },
  },
  { title: '로그인 전', states: Object.fromEntries(Object.entries(LOGIN).map(([k, st]) => [k, { what: st.what, show: () => showLogin(st.view) }])) },
  { title: '나왔거나 들어가지 못했을 때', states: Object.fromEntries(Object.entries(WHY).map(([k, st]) => [k, { what: st.what, show: () => showWhy(st) }])) },
];
const STATES = new Map(SECTIONS.flatMap((s) => Object.entries(s.states)));

function open(name: string): void {
  history.replaceState(null, '', `?state=${name}`);
  document.title = `${name} — Room Entry Lab`;
  STATES.get(name)!.show();
}

function index(): void {
  plate.src = plateMenu;
  const page = h('div', 'lab-index k-root', uiRoot);
  h('h1', 'k-title', page, '친구 방 들어가기 · 오류 시안');
  h('p', 'lab-index__lead', page, '상태를 고르세요. 대기실은 room.html, 휴대폰은 roomPhone.html');
  for (const s of SECTIONS) {
    const sec = h('section', 'lab-index__sec', page);
    h('h2', 'lab-index__h', sec, s.title);
    const ul = h('ul', 'lab-index__list', sec);
    for (const [name, st] of Object.entries(s.states)) {
      const li = h('li', '', ul);
      h('a', 'lab-index__a', li, name).href = `?state=${name}`;
      h('span', 'lab-index__what', li, st.what);
    }
  }
}

const want = params.get('state');
if (want && STATES.has(want)) open(want);
else index();
