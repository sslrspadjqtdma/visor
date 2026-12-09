// F33 내 데이터 답변: 메모·Vault·단어장·세션에서 관련 항목을 찾아 그것만으로 답한다. 화면을 쓰지 않아 새 탭과 폰 명령이 함께 쓴다.
import { runSkill } from './router.js';
import { listDocs } from './vault.js';
import { memoText } from './memo.js';
import { findWords } from './words.js';
import { listSessions } from './sessions.js';
import { dateKey } from './utils.js';

export const NOT_FOUND = '찾지 못했어요.';

const MAX_ITEMS = 5;
const MAX_TEXT = 800; // 항목 하나에서 Gemini로 보내는 글자 수
const KIND_NAMES = { memo: '메모', doc: '문서', word: '단어', session: '세션' };

const flat = (text) => text.toLowerCase().replace(/\s+/g, '');
const hostOf = (url) => (URL.canParse(url) ? new URL(url).hostname : '');

// ── 검색어 ──

const KIND_WORDS = { memo: /메모/, word: /단어/, session: /세션|링크|사이트|탭/, doc: /문서|요약|번역|브리핑|계획|마감|답변|리포트/ };
// 무엇을 찾는지 알려 주지 않는 말
const STOP = /^(?:내|나의|나|내가|제가|제|저장\S*|메모(?:들|장)?(?:에서|중에서?|에|은|는|을|를|이|가|의)?|적어\S*|적은|적었\S*|써\S*|모아\S*|문서(?:들|장)?(?:에서|중에서?|에|은|는|을|를|이|가|의)?|단어(?:들|장)?(?:에서|중에서?|에|은|는|을|를|이|가|의)?|세션(?:들|장)?(?:에서|중에서?|에|은|는|을|를|이|가|의)?|링크(?:들|장)?(?:에서|중에서?|에|은|는|을|를|이|가|의)?|기록(?:들|장)?(?:에서|중에서?|에|은|는|을|를|이|가|의)?|보관함(?:들|장)?(?:에서|중에서?|에|은|는|을|를|이|가|의)?|vault\S*|중|중에|중에서|관련|관련된|관한|대한|대해|대해서|내용(?:들|장)?(?:에서|중에서?|에|은|는|을|를|이|가|의)?|뭐\S*|뭔\S*|무엇\S*|무슨|어떤|어디\S*|언제\S*|누구\S*|왜|어떻게|것\S*|거|게|있\S*|알려\S*|찾아\S*|말해\S*|줘|주세요|좀|혹시|그때|어제|오늘|그제|지난주\S*|이번|지난|주에|최근\S*|했\S*|였\S*|하기로)$/i;
const PARTICLE = /(?:에서는|에서|에게|으로|이랑|하고|까지|부터|이란|에는|은|는|을|를|의|에|로|와|과|랑|도|이|가)$/;

function readKeywords(text, args) {
  const given = Array.isArray(args?.keywords) ? args.keywords.filter((w) => typeof w === 'string') : [];
  const trim = (word) => {
    const bare = word.replace(PARTICLE, '');
    return bare.length >= 2 ? bare : word;
  };
  const words = given.length ? given.map((w) => w.trim()).filter((w) => !STOP.test(w)) : text.replace(/[.?!,~"'“”‘’]/g, ' ').split(/\s+/).filter((w) => !STOP.test(w)).map(trim);
  return [...new Set(words.map(flat))].filter(Boolean).slice(0, 8);
}

// ── 찾기 ── 항목: { kind, title, text, tags, at: 'YYYY-MM-DD', doc?, banned? }

async function loadItems() {
  const [docs, words, sessions] = await Promise.all([listDocs(), findWords(), listSessions()]);
  return [
    // 'AI 정리 허용'을 켜지 않은 출처의 글이 Gemini로 가지 않게 소식 문서는 뺀다.
    ...docs.filter((doc) => doc.type !== 'feed').map((doc) => ({
      kind: doc.type === 'memo' ? 'memo' : 'doc',
      title: doc.title,
      text: doc.type === 'memo' ? memoText(doc) : doc.body,
      tags: doc.tags ?? [],
      at: doc.created.slice(0, 10),
      doc,
    })),
    ...words.map((w) => ({ kind: 'word', title: w.word, text: `${w.word}: ${w.meaning}`, tags: [], at: w.saved })),
    // 주소에는 개인 정보가 들어 있을 수 있어 사이트 이름만 쓴다.
    ...sessions.map((s) => ({
      kind: 'session',
      title: s.name,
      text: s.tabs.map((t) => `- ${/^https?:/i.test(t.title) ? hostOf(t.url) : `${t.title} (${hostOf(t.url)})`}`).join('\n'),
      tags: [],
      at: dateKey(new Date(s.at)),
    })),
  ];
}

function scoreOf(item, keywords) {
  const [title, text, tags] = [item.title, item.text, item.tags.join(' ')].map(flat);
  return keywords.reduce((sum, k) => sum + (title.includes(k) ? 3 : 0) + (tags.includes(k) ? 2 : 0) + (text.includes(k) ? 1 : 0), 0);
}

// 점수가 높은 것부터, 같으면 최근 것부터. 종류를 말했으면('내 메모 중에') 그 종류를 먼저 본다.
// 검색어 없이 종류만 말했으면 그 종류의 최근 항목을 고른다.
function rank(items, keywords, text) {
  const kinds = Object.keys(KIND_WORDS).filter((kind) => KIND_WORDS[kind].test(text));
  const asked = (item) => kinds.includes(item.kind);
  if (!keywords.length) return items.filter(asked).sort((a, b) => b.at.localeCompare(a.at));
  return items
    .map((item) => ({ item, score: scoreOf(item, keywords) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => asked(b.item) - asked(a.item) || b.score - a.score || b.item.at.localeCompare(a.item.at))
    .map(({ item }) => item);
}

// 긴 글은 검색어가 처음 나오는 곳 둘레만 보낸다.
function excerpt(text, keywords) {
  if (text.length <= MAX_TEXT) return text;
  const lower = text.toLowerCase();
  const hits = keywords.map((k) => lower.indexOf(k)).filter((i) => i >= 0);
  const start = Math.max(0, (hits.length ? Math.min(...hits) : 0) - 200);
  return text.slice(start, start + MAX_TEXT);
}

export const itemLabel = ({ kind, title, at }) => `${KIND_NAMES[kind]} · ${title.length > 60 ? `${title.slice(0, 60)}…` : title} (${at})`;

// args는 라우터가 읽은 { keywords }. banReason(url)은 AI 이용을 막은 사이트면 이유를, 아니면 ''을 돌려준다.
// → { answer, items: 근거 항목, note: 덧붙일 말 }
export async function recall(text, signal, args, banReason) {
  const keywords = readKeywords(text, args);
  const items = [];
  let banned = 0;
  for (const item of rank(await loadItems(), keywords, text)) {
    if (items.length === MAX_ITEMS) break;
    // 메모(F29)는 AI 이용을 막은 페이지의 글일 수 있다. 확인하지 못해도 보내지 않는다.
    const source = item.kind === 'memo' ? item.doc.source : '';
    if (source && (await Promise.resolve(banReason(source)).catch(() => '확인 실패'))) banned++;
    else items.push(item);
    signal.throwIfAborted();
  }
  const note = banned ? `AI 이용을 막은 사이트에서 가져온 메모 ${banned}개는 답에 쓰지 않았어요.` : '';
  if (!items.length) return { answer: NOT_FOUND, items: [], note };

  const rows = items.map((item, i) => `[${i + 1}] ${KIND_NAMES[item.kind]} · ${item.at} · ${item.title.slice(0, 100)}\n${excerpt(item.text, keywords)}`);
  const data = await runSkill('recall', text, { signal, json: true, callUser: true, dates: true, context: `## 내 기록\n${rows.join('\n\n')}`, temperature: 0 });
  const answer = typeof data?.answer === 'string' ? data.answer.trim() : '';
  const used = Array.isArray(data?.used) ? items.filter((item, i) => data.used.map(Number).includes(i + 1)) : [];
  if (!answer || !used.length) return { answer: NOT_FOUND, items: [], note }; // 근거가 없는 답은 보여 주지 않는다
  return { answer, items: used, note };
}
