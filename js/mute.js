// F35 음소거: 소리 나는 탭을 음소거하거나 풀어 준다. Gemini는 라우터 1번만 쓴다. 화면을 쓰지 않아 폰 명령(phone.js)도 함께 쓴다.
const MAX_TITLES = 5;
const TARGETS = ['others', 'current', 'all'];

// 라우터가 채운 args. 비었으면 문장에서 읽는다.
export function readMute(text, args = {}) {
  const target = TARGETS.includes(args.target) ? args.target : /지금\s*탭|이\s*탭|현재\s*탭/.test(text) && !/빼고|말고|제외/.test(text) ? 'current' : /전부|모든|다\s/.test(text) && !/빼고|말고|제외/.test(text) ? 'all' : 'others';
  const on = typeof args.on === 'boolean' ? args.on : !/풀|해제|켜|돌려/.test(text);
  return { target, on };
}

// current: 지금 보는 탭(없으면 null). → { lines: 보여 줄 글, count }
export async function muteTabs({ target, on }, current) {
  if (target === 'current' && !current) return { lines: ['지금 보는 탭을 찾지 못했어요. 웹페이지를 보면서 다시 말해 주세요.'], count: 0 };
  // 음소거: 소리 나는 탭 중 아직 안 끈 것. 풀기: 음소거한 탭.
  const found = target === 'current' ? [current] : await chrome.tabs.query(on ? { audible: true } : { muted: true });
  const tabs = found.filter((t) => t.mutedInfo?.muted !== on && (target !== 'others' || t.id !== current?.id));
  for (const tab of tabs) await chrome.tabs.update(tab.id, { muted: on });
  if (!tabs.length) {
    const none = on ? (target === 'current' ? '지금 탭은 이미 음소거돼 있어요.' : `소리 나는 ${target === 'others' ? '다른 ' : ''}탭이 없어요.`) : '음소거한 탭이 없어요.';
    return { lines: [none], count: 0 };
  }
  const titles = tabs.slice(0, MAX_TITLES).map((t) => `- ${t.title || t.url || '제목 없음'}`);
  const more = tabs.length > MAX_TITLES ? [`외 ${tabs.length - MAX_TITLES}개`] : [];
  return { lines: [on ? `탭 ${tabs.length}개를 음소거했어요.` : `탭 ${tabs.length}개의 음소거를 풀었어요.`, ...titles, ...more], count: tabs.length };
}
