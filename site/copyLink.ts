/**
 * 링크 복사: 친구 방 초대 안내(site/invite.ts)와 휴대폰 첫 화면이 같이 쓴다. 게임은 PC에서만 되니, 휴대폰으로 온 사람이 주소를 PC로 옮길 길이다.
 */

/** 「복사했습니다」를 보이는 시간(대기실의 「초대 링크 복사」와 같다). */
const COPIED_MS = 2000;

/** 단추(그림 하나 + 글자 하나)가 text를 복사한다: 되면 잠깐 확인 표시와 「복사했습니다」, 안 되면 failed. */
export function mountCopy(button: HTMLButtonElement, text: string, failed: () => void, copy = copyText): void {
  const check = button.querySelector('svg')!;
  const label = button.querySelector('span')!;
  const idle = label.textContent;
  const mark = (copied: boolean): void => {
    check.toggleAttribute('hidden', !copied);
    label.textContent = copied ? '복사했습니다' : idle;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener('click', async () => {
    const ok = await copy(text);
    clearTimeout(timer);
    mark(ok);
    if (ok) timer = setTimeout(() => mark(false), COPIED_MS);
    else failed();
  });
}

/** 휴대폰 첫 화면의 「링크 복사」. 주소는 단추 위에 적혀 있으니, 막힌 앱 안 브라우저에서는 그것을 PC에서 열라고만 한다. */
export function mountHeroCopy(toast: (text: string) => void, { copy = copyText, origin = location.origin } = {}): void {
  const button = document.querySelector<HTMLButtonElement>('[data-hero-copy]');
  if (button) mountCopy(button, origin, () => toast('복사하지 못했습니다. PC에서 alloutgt.com을 직접 열어 주세요.'), copy);
}

/** 글을 복사한다. 앱 안 브라우저(카카오톡 · 인스타그램)에는 클립보드가 없거나 막혀 있어 옛 방식으로 한 번 더 한다. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyByHand(text);
  }
}

function copyByHand(text: string): boolean {
  const focused = document.activeElement as HTMLElement | null;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true; // 화면 자판이 올라오지 않게
  field.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px'; // 16px보다 작으면 아이폰이 화면을 키운다
  // 초대 안내에서는 그 밖이 화면에서 숨겨져(site.css) 거기 두면 고르지도 복사하지도 못한다
  (document.querySelector('.invite') ?? document.body).append(field);
  field.focus({ preventScroll: true });
  field.setSelectionRange(0, text.length);
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    focused?.focus({ preventScroll: true });
  }
}
