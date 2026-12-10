// 복사 기록: VISOR의 [복사]와 결과 카드 복사를 최근 5개까지 기억한다(chrome.storage.local clipHistory, 백업하지 않음).
// 붙여넣기 칩과 Alt+Shift+V 목록은 content/clip-paste.js가 보여 주고, 글은 사용자가 누를 때만 건넨다.
import { get, update } from './storage.js';

const MAX_CLIPS = 5;
const MAX_TEXT = 10000; // 한 개에 저장할 글자 수
const FRESH_MS = 10 * 60 * 1000; // 복사한 뒤 이 안에 입력칸을 고르면 [붙여넣기] 칩을 띄운다

// 같은 글은 맨 위로 올린다. 설정을 껐으면 저장하지 않는다.
export async function addClip(text) {
  if (typeof text !== 'string' || !text.trim()) return;
  if (!(await get('settings')).clipPaste) return;
  const clip = text.slice(0, MAX_TEXT);
  await update('clipHistory', (list) => [{ text: clip, at: Date.now() }, ...list.filter((c) => c.text !== clip)].slice(0, MAX_CLIPS));
}

export const CLIP_HANDLERS = {
  clipAdd: ({ text }) => addClip(text),
  // 입력칸을 골랐을 때: 글은 주지 않고 칩을 띄울지만 알린다.
  clipState: async () => {
    const [{ clipPaste }, list] = await Promise.all([get('settings'), get('clipHistory')]);
    return { on: clipPaste, fresh: clipPaste && list.length > 0 && Date.now() - list[0].at < FRESH_MS };
  },
  // [붙여넣기]를 누르거나 Alt+Shift+V를 눌렀을 때만 글을 준다.
  clipList: async () => ((await get('settings')).clipPaste ? (await get('clipHistory')).map((c) => c.text) : []),
};
