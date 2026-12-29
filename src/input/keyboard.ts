import type { DriverInput } from '../sim/vehicle/types';

export type Action =
  | 'throttle'
  | 'brake'
  | 'left'
  | 'right'
  | 'handbrake'
  | 'nitro'
  | 'camera'
  | 'reset'
  | 'pause'
  | 'retry'
  | 'confirm'
  | 'devCarPrev'
  | 'devCarNext'
  | 'devAssist';

/**
 * KeyboardEvent.code 기준(자판 배열·한글 입력 상태와 무관).
 * 한 가지 일에 키 하나(헷갈리지 않게): 운전은 방향키, 부스트(nitro)는 Shift, 일시정지는 Esc. 변속은 언제나 자동이다.
 */
export const DEFAULT_BINDINGS: Readonly<Record<Action, readonly string[]>> = {
  throttle: ['ArrowUp'],
  brake: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  handbrake: ['Space'],
  nitro: ['ShiftLeft', 'ShiftRight'],
  camera: ['KeyC'],
  reset: ['KeyR'],
  pause: ['Escape'],
  /** 기록 도전 다시 시작(맥 자판의 ⌫ — 이름은 src/ui/kit/platform.ts). 방향키 위쪽의 Delete는 넣지 않는다. */
  retry: ['Backspace'],
  /** 기록 도전 안내 카드 닫기. */
  confirm: ['Enter', 'NumpadEnter'],
  devCarPrev: ['BracketLeft'],
  devCarNext: ['BracketRight'],
  devAssist: ['KeyT'],
};

interface KeyEventLike extends Event {
  code: string;
  repeat: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

/**
 * 브라우저의 단축키인가: ⌘ · Ctrl · Alt와 함께 누른 글자 키(⌘R 새로 고침 · ⌘C 복사 · ⌘[ 뒤로). 막지도 게임 키로 읽지도 않는다.
 * 방향키 · Space 같은 운전 키는 넣지 않는다 — Ctrl에 손을 얹고 달리는 사람이 조작을 잃는다.
 */
const isShortcut = (e: KeyEventLike): boolean => (e.ctrlKey || e.metaKey || e.altKey) === true && /^(Key|Bracket)/.test(e.code);

/**
 * 글을 쓰는 칸(개발용 조절판의 입력칸 등)인가: 거기서 친 키는 게임이 가로채지 않는다.
 * 단추는 넣지 않는다 — 메뉴가 실제 포커스를 단추에 두므로, 넣으면 레이스 중 방향키가 먹지 않는다.
 */
// 메뉴의 isTyping(src/ui/kit/focusNav.ts)보다 넓다: 게임 입력은 누르는 input·select까지 모두 건너뛰고, 메뉴는 글자를 받는 칸만 칸에 맡긴다.
function isEditable(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  return el.isContentEditable === true || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

export class KeyboardInput {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private readonly bindings: Readonly<Record<Action, readonly string[]>>;
  private readonly gameCodes: Set<string>;
  private readonly target: EventTarget;

  constructor(target: EventTarget, bindings = DEFAULT_BINDINGS) {
    this.target = target;
    this.bindings = bindings;
    this.gameCodes = new Set(Object.values(bindings).flat());
    target.addEventListener('keydown', this.onDown);
    target.addEventListener('keyup', this.onUp);
    target.addEventListener('blur', this.onBlur);
  }

  private readonly onDown = (e: Event): void => {
    if (isEditable(e.target)) return;
    const k = e as KeyEventLike;
    if (isShortcut(k)) return;
    if (this.gameCodes.has(k.code)) e.preventDefault?.();
    if (!k.repeat && !this.down.has(k.code)) this.pressed.add(k.code);
    this.down.add(k.code);
  };

  private readonly onUp = (e: Event): void => {
    this.down.delete((e as KeyEventLike).code);
  };

  private readonly onBlur = (): void => {
    this.down.clear();
    this.pressed.clear();
  };

  isDown(action: Action): boolean {
    return this.bindings[action].some((c) => this.down.has(c));
  }

  wasPressed(action: Action): boolean {
    return this.bindings[action].some((c) => this.pressed.has(c));
  }

  /** 한 프레임이 끝나면 호출: 이번 프레임의 '눌림' 기록을 지운다. */
  endFrame(): void {
    this.clearPresses();
  }

  /**
   * 쌓인 한 번 눌림만 지운다(누르고 있는 키는 그대로). 메뉴·일시정지에서 레이스로 돌아올 때 불러
   * 메뉴에서 누른 Enter·Backspace가 첫 프레임에 확인·다시 시작으로 새지 않게 한다.
   */
  clearPresses(): void {
    this.pressed.clear();
  }

  readDriver(out: DriverInput): DriverInput {
    out.throttle = this.isDown('throttle') ? 1 : 0;
    out.brake = this.isDown('brake') ? 1 : 0;
    out.steer = (this.isDown('right') ? 1 : 0) - (this.isDown('left') ? 1 : 0);
    out.handbrake = this.isDown('handbrake');
    out.nitro = this.isDown('nitro');
    out.shiftUp = false;
    out.shiftDown = false;
    out.steerMode = 'keyboard';
    return out;
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onDown);
    this.target.removeEventListener('keyup', this.onUp);
    this.target.removeEventListener('blur', this.onBlur);
  }
}
