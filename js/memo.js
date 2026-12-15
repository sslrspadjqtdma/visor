// F29 빠른 메모: 글을 그대로 Vault에 type memo로 저장한다. AI를 쓰지 않는다. 화면을 쓰지 않아 새 탭·폰·V 버튼이 함께 쓴다.
import { editDoc, listDocs, saveDoc } from './vault.js';
import { dateKey } from './utils.js';
import { MEMO_PREFIX as PREFIX } from './cmd-route.js';

const MAX_TEXT = 15000;
const ASK = /\s*메모(?:로|에)?\s*(?:좀\s*)?(?:해|남겨|적어|저장해|추가해)(?:\s*(?:줘|주세요|줄래|둬|놔))?요?\s*[.!?~]*$/; // '~ 메모해줘'

// '메모:'로 시작하면 라우터를 거치지 않고 저장한다.
export const isMemo = (text) => PREFIX.test(text);

// 메모할 내용. args는 라우터가 읽은 { text }로, 입력한 글자 그대로일 때만 쓴다.
function readMemo(text, args) {
  if (isMemo(text)) return text.replace(PREFIX, '').trim();
  const picked = typeof args?.text === 'string' ? args.text.trim() : '';
  return picked && text.includes(picked) ? picked : text.replace(ASK, '').trim();
}

const withSource = (text, source) => (source ? `${text}\n\n## 출처\n${source}` : text);

// url은 글을 고른 페이지. syncId는 Workers에서 받은 메모의 id(F41). 저장한 파일 이름을 돌려준다.
export function saveMemo({ text, url = '', syncId = '' }) {
  const body = text.trim().slice(0, MAX_TEXT);
  const source = /^https?:/.test(url) ? url : '';
  return saveDoc({
    type: 'memo',
    title: body,
    summary: source ? new URL(source).hostname : '',
    source,
    body: withSource(body, source),
    syncId,
  });
}

// 출처를 뺀 메모 내용
export function memoText({ body, source }) {
  const tail = withSource('', source);
  return tail && body.endsWith(tail) ? body.slice(0, -tail.length) : body;
}

// 메모장 면(F32)에서 고치기·고정하기. 그사이 지운 메모면 false.
export function editMemo(doc, text) {
  const body = text.trim().slice(0, MAX_TEXT);
  return editDoc(doc, { title: body, body: withSource(body, doc.source) });
}

export const pinMemo = (doc, pinned) => editDoc(doc, { pinned });

// memo 스킬 → { message, title, file, speech } 또는 { message, error }
export async function runMemo(text, args) {
  const memo = readMemo(text, args);
  if (!memo) return { message: '메모할 내용을 함께 적어 주세요. 예: 메모: 우유 사기', error: true };
  const file = await saveMemo({ text: memo });
  return { message: `메모했어요.\n${memo}`, title: memo, file, speech: '메모했어요.' };
}

export async function countMemos(day = dateKey()) {
  return (await listDocs()).filter((doc) => doc.type === 'memo' && doc.created.slice(0, 10) === day).length;
}
