// F23 단어장: 저장한 단어는 settings.words에 둔다. [{ word, meaning, pos, source: 출처 주소, saved: 저장 날짜 }]
import { get, update } from './storage.js';
import { dateKey, normalizeUrl, pickOut, putBack } from './utils.js';

const clean = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// 단어와 뜻이 있을 때만 쓴다. 없으면 null.
export function readWord(raw) {
  const word = clean(raw?.word, 60);
  const meaning = clean(raw?.meaning, 200);
  return word && meaning ? { word, meaning, pos: clean(raw.pos, 20) } : null;
}

const change = (edit) => update('settings', (s) => ({ ...s, words: edit(s.words) }));

// 이미 있는 단어면 저장 날짜만 바꾼다.
export function saveWord(raw, url = '') {
  const next = readWord(raw);
  if (!next) throw new Error('저장할 단어가 없음');
  const source = /^https?:/.test(url) ? (normalizeUrl(url) ?? '') : '';
  return change((list) => {
    const old = list.find((w) => same(w.word, next.word));
    return [...list.filter((w) => w !== old), { ...(old ?? { ...next, source }), saved: dateKey() }];
  });
}

// 지운 단어를 원래 자리와 함께 돌려준다. restoreWords로 되돌린다.
export async function deleteWords(words) {
  let removed = [];
  await change((list) => {
    removed = pickOut(list, (w) => words.some((d) => same(d.word, w.word)));
    return list.filter((w) => !removed.some(({ item }) => item === w));
  });
  return removed;
}

// 그사이 다시 저장한 단어는 새것을 남긴다.
export const restoreWords = (removed) =>
  change((list) => putBack(list, removed.filter(({ item }) => !list.some((w) => same(w.word, item.word)))));

// 최근에 저장한 단어부터. 날짜와 낱말로 찾고, 빈 조건은 보지 않는다.
export async function findWords({ from = '', to = '', keywords = [] } = {}) {
  const has = (w, text) => [w.word, w.meaning].some((t) => t.toLowerCase().includes(text.toLowerCase()));
  return (await get('settings')).words
    .filter((w) => (!from || w.saved >= from) && (!to || w.saved <= to) && keywords.every((k) => has(w, k)))
    .reverse();
}
