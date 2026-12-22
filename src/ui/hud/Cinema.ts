import '../kit/tokens.css';
import './cinema.css';
import { apexCurve, apexPathD } from '../kit/apexLine';
import { h } from './dom';

export type TimeOfDayLabel = 'day' | 'sunset' | 'night';
export type WeatherLabel = 'clear' | 'rain' | 'fog' | 'snow';

/** 타이틀 카드에 쓰는 레이스 정보. */
export interface TitleInfo {
  /** 영문 트랙 이름(크게). */
  name: string;
  /** 한글 트랙 이름. */
  nameKo: string;
  lengthKm: number;
  laps: number;
  cars: number;
  timeOfDay: TimeOfDayLabel;
  weather: WeatherLabel;
}

export interface CinemaState {
  /** 레터박스(0~1). */
  letterbox: number;
  /** 타이틀 카드(0~1, 0.5를 넘으면 나타난다). */
  title: number;
  /** 검은 화면(0~1). */
  fade: number;
  /** 건너뛰기 안내를 보일지(시네마틱 중). */
  skippable: boolean;
}

const TIME_TEXT: Record<TimeOfDayLabel, [string, string]> = { day: ['낮', '14:20'], sunset: ['노을', '18:40'], night: ['밤', '22:10'] };
const WEATHER_TEXT: Record<WeatherLabel, string> = { clear: '맑음', rain: '비', fog: '안개', snow: '눈' };

/** 작은 날씨·시간 그림(24×24 선 그림). */
const ICON: Record<string, string> = {
  day: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
  sunset: '<path d="M3 17.5h18M6.5 17.5a5.5 5.5 0 0 1 11 0M12 6.5v3M4.7 10.7l1.9 1.6M19.3 10.7l-1.9 1.6M7 21h10"/>',
  night: '<path d="M19.5 14.6A7.6 7.6 0 1 1 9.4 4.5a6.2 6.2 0 0 0 10.1 10.1z"/>',
  clear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 4.5v2M12 17.5v2M4.5 12h2M17.5 12h2"/>',
  rain: '<path d="M7 15.5a4.5 4.5 0 1 1 .9-8.9A5.5 5.5 0 0 1 18.4 9 3.3 3.3 0 0 1 17.5 15.5zM8.5 18.5l-1 2.5M12.5 18.5l-1 2.5M16.5 18.5l-1 2.5"/>',
  fog: '<path d="M4 9h16M6 13h12M4 17h16"/>',
  snow: '<path d="M12 3.5v17M4.6 7.8l14.8 8.4M4.6 16.2l14.8-8.4M9.6 4.6 12 6.4l2.4-1.8M9.6 19.4 12 17.6l2.4 1.8"/>',
};

function icon(name: string): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name] ?? ''}</svg>`;
}

/**
 * 타이틀 카드의 에이펙스 라인(viewBox 0 0 640 56): 이름 아래를 곧게 긋다가(제원 칸 폭 540) 오른쪽 끝에서 코너로 꺾여 내려간다.
 * 로고가 아니라 연출 자막의 장식선이다(로고는 src/core/brand/logo.ts).
 */
const APEX = { x: 602, y: 9.5 };
const APEX_SVG = ((): string => {
  const corner = apexCurve({ x: 520, y: 3 }, APEX, { x: 621.5, y: 52 }, { entry: { x: 1, y: 0.02 }, exit: { x: 0.3, y: 1 }, tension: 0.5, apexTension: 0.2 });
  return (
    `<svg class="cine-title__apex" viewBox="0 0 640 56" aria-hidden="true">` +
    `<path class="cine-title__line" pathLength="1" d="M0 3L${apexPathD(corner).slice(1)}"/>` +
    `<circle class="cine-title__dot" cx="${APEX.x}" cy="${APEX.y}" r="4.5"/></svg>`
  );
})();

/** 제원 한 칸: 이름표 위, 값 아래(값 앞에 작은 그림을 둘 수 있다). */
function cell(label: string, value: string, art = ''): string {
  return `<span class="cine-title__cell"><i>${label}</i><b>${art}<span>${value}</span></b></span>`;
}

function num(v: string | number): string {
  return `<span class="cine-num">${v}</span>`;
}

const PLACE_WORD = ['WINNER', '2ND PLACE', '3RD PLACE'];
const PLACE_CLASS = ['is-gold', 'is-silver', 'is-bronze'];
const CONFETTI: Record<number, string[]> = {
  1: ['#ffc542', '#ffe39a', '#ffffff', '#ff2a3c', '#f5a623'],
  2: ['#e6ebf2', '#ffffff', '#9ea7b3', '#34e0ff'],
  3: ['#e09a5a', '#ffd3a8', '#ffffff', '#ff2a3c'],
};

/**
 * 연출 화면 층: 위아래 레터박스, 트랙 타이틀 카드, 건너뛰기 안내, 검은 화면 전환, 결승 자막, 색종이.
 * HUD와 따로 #ui-root에 붙어 HUD를 숨겨도 보인다(메뉴보다는 아래).
 */
export class CinemaOverlay {
  private readonly root: HTMLDivElement;
  private readonly top: HTMLElement;
  private readonly bottom: HTMLElement;
  private readonly title: HTMLElement;
  private readonly skip: HTMLElement;
  private readonly fade: HTMLElement;
  private readonly caption: HTMLElement;
  private readonly confetti: HTMLElement;
  private bars = -1;
  private fadeShown = -1;
  private titleOn = false;
  private skipOn = false;
  private anims: Animation[] = [];

  constructor(parent: HTMLElement) {
    this.root = h('div', 'cine', parent);
    this.top = h('div', 'cine__bar cine__bar--top', this.root);
    this.bottom = h('div', 'cine__bar cine__bar--bottom', this.root);
    this.title = h('div', 'cine-title', this.root);
    this.skip = h('div', 'cine-skip', this.root);
    this.skip.innerHTML = '<kbd>아무 키</kbd><span>건너뛰기</span>';
    this.caption = h('div', 'cine-cap', this.root);
    this.confetti = h('div', 'cine-confetti', this.root);
    this.fade = h('div', 'cine__fade', this.root);
    this.update({ letterbox: 0, title: 0, fade: 0, skippable: false });
  }

  setTitle(info: TitleInfo): void {
    const [tod, clock] = TIME_TEXT[info.timeOfDay];
    // 이름(넓은 라틴 글자) → 한글 이름 → 에이펙스 라인 → 제원 칸
    this.title.innerHTML =
      `<div class="cine-title__name"></div>` +
      `<div class="cine-title__ko"></div>` +
      APEX_SVG +
      `<div class="cine-title__meta">` +
      cell('길이', `${num(info.lengthKm.toFixed(1))} km`) +
      cell('랩', num(info.laps)) +
      cell('출전', `${num(info.cars)}대`) +
      cell('시간대', `${tod} ${num(clock)}`, icon(info.timeOfDay)) +
      cell('날씨', WEATHER_TEXT[info.weather], icon(info.weather)) +
      `</div>`;
    this.title.querySelector('.cine-title__name')!.textContent = info.name;
    this.title.querySelector('.cine-title__ko')!.textContent = info.nameKo;
  }

  update(s: CinemaState): void {
    const bars = Math.round(s.letterbox * 1000) / 1000;
    if (bars !== this.bars) {
      this.bars = bars;
      this.top.style.transform = `scaleY(${bars})`;
      this.bottom.style.transform = `scaleY(${bars})`;
      this.root.style.setProperty('--bars', String(bars));
    }
    const fade = Math.round(s.fade * 100) / 100;
    if (fade !== this.fadeShown) {
      this.fadeShown = fade;
      this.fade.style.opacity = String(fade);
    }
    const titleOn = s.title > 0.5;
    if (titleOn !== this.titleOn) {
      this.titleOn = titleOn;
      this.title.classList.toggle('is-on', titleOn);
    }
    if (s.skippable !== this.skipOn) {
      this.skipOn = s.skippable;
      this.skip.classList.toggle('is-on', s.skippable);
    }
  }

  /** 결승 자막: 순위(상위 3위는 금·은·동)와 기록. FINISH·WINNER는 순간 알림 낱말이라 영어, 기록 라벨은 한글. */
  showFinish(position: number, total: number, timeText: string, bestText?: string): void {
    const podium = position >= 1 && position <= 3;
    this.caption.className = `cine-cap ${podium ? PLACE_CLASS[position - 1] : ''}`;
    this.caption.innerHTML =
      `<div class="cine-cap__kicker">FINISH</div>` +
      `<div class="cine-cap__place">${position}<span class="cine-cap__unit">위</span><span class="cine-cap__of">/${total}</span>` +
      (podium ? `<span class="cine-cap__word">${PLACE_WORD[position - 1]}</span>` : '') +
      `</div>` +
      `<div class="cine-cap__time"><b>${timeText}</b>${bestText ? `<span>최고 랩 ${num(bestText)}</span>` : ''}</div>`;
    // 다음 프레임에 켜야 들어오는 전환이 보인다.
    requestAnimationFrame(() => this.caption.classList.add('is-on'));
  }

  hideFinish(): void {
    this.caption.classList.remove('is-on');
  }

  /** 상위 3위 축하: 위에서 떨어지는 색종이(금·은·동 색). */
  celebrate(position: number): void {
    const colors = CONFETTI[position];
    if (!colors || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const n = position === 1 ? 90 : 60;
    for (let i = 0; i < n; i++) {
      const piece = h('i', 'cine-confetti__piece', this.confetti);
      const w = 6 + Math.random() * 7;
      piece.style.cssText = `left:${(Math.random() * 100).toFixed(2)}%;width:${w.toFixed(1)}px;height:${(w * (0.35 + Math.random() * 0.5)).toFixed(1)}px;background:${colors[i % colors.length]}`;
      const sway = (Math.random() - 0.5) * 220;
      const spin = (Math.random() - 0.5) * 1440;
      const tilt = Math.random() * 360;
      const a = piece.animate(
        [
          { transform: `translate3d(0,-8vh,0) rotate(${tilt}deg) rotateX(0deg)`, opacity: 1 },
          { transform: `translate3d(${sway * 0.6}px,45vh,0) rotate(${tilt + spin * 0.5}deg) rotateX(540deg)`, opacity: 1, offset: 0.5 },
          { transform: `translate3d(${sway}px,108vh,0) rotate(${tilt + spin}deg) rotateX(1080deg)`, opacity: 0.85 },
        ],
        { duration: 2800 + Math.random() * 2200, delay: Math.random() * 700, easing: 'cubic-bezier(.25,.6,.45,1)', fill: 'both' },
      );
      a.onfinish = () => {
        piece.remove();
        this.anims = this.anims.filter((x) => x !== a);
      };
      this.anims.push(a);
    }
  }

  /** 새 레이스·메뉴: 자막·색종이·레터박스를 모두 걷는다. */
  clear(): void {
    for (const a of this.anims) {
      a.onfinish = null;
      a.cancel();
    }
    this.anims = [];
    this.confetti.replaceChildren();
    this.caption.classList.remove('is-on');
    this.update({ letterbox: 0, title: 0, fade: 0, skippable: false });
  }
}
