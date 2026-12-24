import { emptySheet, extend, LATE, LINE, splitAt, type Book, type Line, type Mark, type News, type Sheet } from '../../online/room/sheet';
import { APART, gapOf, type RoomWorld, type Turn, type WorldEvents } from '../../sim/room/roomWorld';
import { SIM_HZ } from '../../sim/step';
import { assistsFor, type AssistLevel } from '../../sim/vehicle/assistLevels';

/** 스냅숏: 요즘(RECENT틱)은 촘촘히(SAVE), 그 앞은 드문드문(SPARSE) 둔다 — 누가 오래 끊겨 있으면 그때까지 되돌아갈 수 있어야 한다. */
const SAVE = 12, RECENT = 4 * SIM_HZ, SPARSE = 5 * SIM_HZ;
/** 모두의 조작을 아는 때보다 이만큼(틱, 2초) 앞까지 스냅숏을 남긴다: 방이 다시 시작하면 내가 알던 것의 끝이 조금 달라질 수 있다. */
const MARGIN = 2 * SIM_HZ;
/** 소식이 이만큼(틱) 없으면 누르던 키 대신 길을 따라간다고 짐작한다. 늦은 것으로 치는 때와 같다. */
const GUESS = LATE;
/** 그림은 짐작(guess)보다 이만큼(틱, 0.1초) 늦게 반투명해진다: 먼 친구의 소식이 조금 늦을 때마다 차가 깜빡이지 않게. */
const CALM = 0.1 * SIM_HZ;
/** 다시 부딪히기 이만큼(틱, 0.15초) 전부터 그림이 단단해진다: 부딪힐 때는 이미 단단해 보여야 한다. */
const SWAP = 0.15 * SIM_HZ;
/** 판이 같은지 견주는 때(틱, 5초마다). */
const MARK = 5 * SIM_HZ;

/** 틱 하나를 돌 때마다. again = 되감아 다시 도는 틱이다. */
export type OnTick = (world: RoomWorld, again: boolean) => void;

/**
 * 모두가 같은 레이스: 조작 장부로 도는 판. 내 조작은 누르는 즉시, 남의 조작은 마지막으로 안 것이 이어진다고 짐작해 먼저 달리고,
 * 짐작이 틀렸으면 그 틱 앞의 스냅숏부터 지금까지 다시 돈다.
 */
export class RoomRewind {
  /** 지금의 판. 다시 도는 동안에는 다시 돌기 전의 것이다. */
  world: RoomWorld;
  /** 방의 장부 가운데 내가 아는 만큼. */
  readonly book: Book;
  /** 내가 적은 조작 모두(방이 아직 받지 않은 것까지). */
  readonly mine: Line[] = [];
  /** 판의 지문: 내가 알릴 것. 읽은 쪽이 비운다. */
  mark: Mark | null = null;
  /** 다른 PC와 판이 다르다(있어서는 안 된다). */
  split = false;
  closed = false;
  private readonly me: number;
  private readonly onTick: OnTick | undefined;
  /** 이 틱부터 늦었다고 짐작한다(아니면 끝없음). */
  private readonly gone: number[];
  private wait = LATE;
  /** 이 틱부터 틀렸다. */
  private wrong = Infinity;
  private redo: RoomWorld | undefined;
  /** 틱 차례. 비지 않는다. */
  private readonly saves: RoomWorld[] = [];
  private readonly spare: RoomWorld[] = [];
  private readonly turns: Turn[];
  /** look이 읽던 자리. */
  private readonly at: number[];
  /** 여러 PC의 지문(틱 → 지문). 먼저 안 쪽이 적고 나중에 안 쪽이 견준다. */
  private readonly marks = new Map<number, number>();

  /** world = 출발 자리의 판, assists = 내 주행 보조 단계. */
  constructor(world: RoomWorld, me: number, assists: AssistLevel, onTick?: OnTick) {
    this.world = world;
    this.me = me;
    this.onTick = onTick;
    const sheets = world.people.map(emptySheet);
    sheets[me]!.assists = assists;
    this.book = { seq: 0, at: 0, gathering: false, sheets };
    this.gone = sheets.map(() => Infinity);
    this.at = sheets.map(() => 0);
    this.turns = sheets.map(() => ({ keys: 0, boost: 0, recover: false, end: false, late: false, lost: false, assists: assistsFor(0) }));
    this.save(world);
  }

  // ── 달리기 ──

  /** 지금 틱의 내 조작을 적는다(advance 앞에서). */
  write(kind: Line['kind'], value = 0): void {
    this.mine.push({ tick: this.world.tick, kind, value });
  }

  /** 한 틱 앞으로. */
  advance(on?: WorldEvents): void {
    this.go(this.world, this.wrong === Infinity && !this.redo, false, on);
  }

  /**
   * 틀린 데부터 다시 돈다(프레임마다 한 번). left = 더 돌아도 되는가(4틱마다 묻는다).
   * 다 따라잡아 판을 바꿔 끼웠으면 true — 차들의 자리가 달라졌을 수 있다.
   */
  settle(left: () => boolean, on?: WorldEvents): boolean {
    if (this.wrong < Infinity) this.rewind(this.wrong);
    const { redo } = this;
    if (!redo) return false;
    for (let n = 0; redo.tick < this.world.tick; n++) {
      if (n % 4 === 0 && n > 0 && !left()) return false;
      this.go(redo, true, true, on);
    }
    this.spare.push(this.world);
    this.world = redo;
    this.redo = undefined;
    return true;
  }

  /** 다시 돌던 것이 남아 있다. */
  get behind(): boolean {
    return this.redo !== undefined;
  }

  // ── 소식 ──

  /** 방이 장부에 이은 조각. */
  hear(news: News): void {
    const { me, gone, book } = this, { runner, at, mark, late, lines } = news, sheet = book.sheets[runner];
    if (!sheet || this.closed) return;
    const was = sheet.cov;
    book.at = Math.max(book.at, at);
    if (was === 0 && news.assists !== sheet.assists) this.spoil(0);
    if (!extend(sheet, news)) return;
    book.seq++;
    if (late || gone[runner]! < Infinity) this.spoil(was);
    gone[runner] = Infinity;
    if (mark) this.compare(mark);
    if (runner !== me) {
      if (lines.length > 0) this.spoil(lines[0]!.tick);
      this.spoil(was + GUESS);
    } else if (sheet.cov === Infinity) this.obey(sheet, was); // 방이 나를 그만둔 것으로 쳤을 수 있다
  }

  /** 다시 이었다: 방의 장부로 바꾼다. false = 방이 다시 시작해 나보다 모른다 → 내 장부(book)를 보내야 한다. */
  renew(book: Book): boolean {
    const mine = this.book;
    if (this.closed) return true;
    if (book.gathering && book.seq < mine.seq) return false;
    mine.seq = book.seq;
    mine.at = Math.max(mine.at, book.at);
    book.sheets.forEach((sheet, r) => {
      const at = splitAt(mine.sheets[r]!, sheet);
      if (at === Infinity) return;
      if (r === this.me && sheet.cov === 0) sheet.assists = mine.sheets[r]!.assists;
      mine.sheets[r] = sheet;
      this.gone[r] = Infinity;
      this.spoil(at);
      if (r === this.me && sheet.cov === Infinity) this.obey(sheet, at);
    });
    return true;
  }

  /** 매 프레임: 다음 소식이 늦을 것이 뻔하거나 너무 조용한 사람을 짐작한다. wait = 소식이 이만큼(틱) 묵는 것은 보통이다. */
  guess(wait: number): void {
    const { book, gone, world } = this;
    this.wait = wait;
    book.sheets.forEach(({ cov }, r) => {
      if (cov === Infinity || gone[r]! < Infinity || !(book.at - LATE > cov || world.tick - cov > wait)) return;
      gone[r] = cov;
      this.spoil(cov);
    });
  }

  /** 판이 닫혔다: 방이 받은 데까지가 모두의 장부다. 거기서 모두 그만둔 것으로 친다 → AI의 기록이 모든 PC에서 같다. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.book.sheets.forEach((sheet, r) => {
      const { cov } = sheet;
      if (cov < Infinity) {
        sheet.lines.push({ tick: cov, kind: LINE.end, value: 0 });
        sheet.cov = Infinity;
        this.gone[r] = Infinity;
        this.spoil(cov);
      }
      if (r === this.me) this.obey(sheet, cov);
    });
  }

  // ── 확정 ──

  /** 이 틱까지는 남에게 미치는 결과가 다시 바뀌지 않는다. 다시 돌 것이 남아 있으면 −1. */
  get confirmed(): number {
    const { world, book } = this;
    if (this.redo || this.wrong < world.tick) return -1;
    return Math.min(world.tick, ...book.sheets.map(({ cov }) => Math.max(cov, book.at - LATE)));
  }

  /** 이 사람 자신의 자리까지 확정된 틱: 늦은 사람은 제 조작이 온 데까지다. */
  known(r: number): number {
    return Math.min(this.confirmed, this.book.sheets[r]?.cov ?? Infinity);
  }

  /** 지난 스냅숏을 치우고, 견줄 때가 된 판의 지문을 적는다(프레임마다 한 번). */
  tidy(): void {
    const { saves, book } = this, sure = Math.min(this.confirmed, ...book.sheets.map((s) => s.cov));
    for (const w of saves) if (w.tick > 0 && w.tick <= sure && w.tick % MARK === 0 && !this.marks.has(-w.tick)) {
      this.marks.set(-w.tick, 0); // 음수 = 내가 견준 틱
      this.mark = { tick: w.tick, hash: w.printAll() };
      this.compare(this.mark);
    }
    while (saves.length > 1 && saves[1]!.tick <= sure - MARGIN) this.spare.push(saves.shift()!);
  }

  // ── 그림 ──

  /** 이 사람의 소식이 끊겨 있다. */
  quiet(r: number): boolean {
    const cov = this.book.sheets[r]?.cov ?? Infinity;
    return this.world.tick - cov > this.wait + CALM;
  }

  /** 내 화면에서 그 차가 반투명한가: 나와 그 차가 서로 지나간다. */
  passing(car: number): boolean {
    const { world, me } = this, { tick, cars, people, rules } = world;
    if (!rules.bump && car < people.length) return true;
    if ([me, car].some((i) => this.quiet(i) || world.freeAt(i) > tick + SWAP)) return true;
    return !world.touches(me, car) && gapOf(cars[me]!, cars[car]!) <= APART; // 겹쳐 있으면 떨어진 뒤에
  }

  // ── 속 ──

  private spoil(tick: number): void {
    if (tick < this.world.tick) this.wrong = Math.min(this.wrong, tick);
  }

  /** 끝난 장: 내 조작을 장부에 적힌 대로 바꾼다(대개는 이미 같다). */
  private obey({ lines }: Sheet, from: number): void {
    const { mine } = this, end = lines.at(-1)!;
    if (mine.length === lines.length && mine.at(-1)!.kind === LINE.end && mine.at(-1)!.tick === end.tick) return;
    mine.splice(0, mine.length, ...lines);
    this.spoil(from);
  }

  private compare({ tick, hash }: Mark): void {
    const known = this.marks.get(tick);
    if (known === undefined) this.marks.set(tick, hash);
    else if (known !== hash && !this.split) {
      this.split = true;
      console.warn(`친구 방: 다른 PC와 레이스가 어긋났다(틱 ${tick})`);
    }
  }

  private rewind(tick: number): void {
    const { saves } = this;
    this.wrong = Infinity;
    if (this.redo && this.redo.tick <= tick) return;
    while (saves.length > 1 && saves.at(-1)!.tick > tick) this.spare.push(saves.pop()!);
    this.redo ??= this.blank();
    this.redo.take(saves.at(-1)!);
  }

  private go(world: RoomWorld, keep: boolean, again: boolean, on: WorldEvents | undefined): void {
    this.look(world.tick);
    world.step(this.turns, on);
    if (keep && world.tick % SAVE === 0 && world.tick > this.saves.at(-1)!.tick) this.save(world);
    this.onTick?.(world, again);
  }

  private save(world: RoomWorld): void {
    const { saves } = this, copy = this.blank();
    copy.take(world);
    saves.push(copy);
    const old = saves.findIndex((s) => s.tick >= world.tick - RECENT) - 1;
    if (old > 0 && saves[old]!.tick % SPARSE !== 0) this.spare.push(saves.splice(old, 1)[0]!);
  }

  private blank(): RoomWorld {
    return this.spare.pop() ?? this.world.copy();
  }

  /** 그 틱에 저마다 무엇을 하는가. */
  private look(tick: number): void {
    this.turns.forEach((turn, r) => {
      const sheet = this.book.sheets[r]!, { cov, spans, assists } = sheet, lines = r === this.me ? this.mine : sheet.lines;
      let k = Math.min(this.at[r]!, lines.length);
      while (k > 0 && lines[k - 1]!.tick > tick) k--;
      while (k < lines.length && lines[k]!.tick <= tick) k++;
      this.at[r] = k;
      turn.keys = turn.boost = 0;
      turn.recover = turn.end = false;
      for (let j = k - 1, found = false; j >= 0 && !(found && lines[j]!.tick < tick); j--) {
        const { tick: at, kind, value } = lines[j]!;
        if (kind === LINE.keys && !found) {
          turn.keys = value;
          found = true;
        }
        if (at < tick) continue;
        if (kind === LINE.boost) turn.boost += value;
        turn.recover ||= kind === LINE.recover;
        turn.end ||= kind === LINE.end;
      }
      turn.late = tick >= this.gone[r]! || spans.some(({ from, to }) => tick >= from && tick < to);
      turn.lost = r !== this.me && tick - cov > GUESS;
      turn.assists = assistsFor(assists as AssistLevel);
    });
  }
}
