// F5 내보내기: Vault 문서를 Obsidian에 그대로 넣을 수 있는 .md로 내려받는다. 여러 개면 ZIP 하나로 묶는다.
import { makeZip } from './zip.js';
import { dateKey, downloadFile, el, saveFile } from './utils.js';

// JSON 문자열은 그대로 YAML 문자열이다. 따옴표·콜론·#이 들어 있어도 안전하다.
const quote = (text) => JSON.stringify(text);

// Obsidian 태그에는 띄어쓰기와 기호를 쓸 수 없다.
const toTag = (text) => text.replace(/[^\p{L}\p{M}\p{N}_/-]+/gu, '-').replace(/^[-/]+|[-/]+$/g, '');

export function toMarkdown({ title, type, tags, created, summary, source, body }) {
  const names = [...new Set(tags.map(toTag).filter(Boolean))];
  return [
    '---',
    `title: ${quote(title)}`,
    `type: ${quote(type)}`,
    names.length ? `tags:\n${names.map((t) => `  - ${quote(t)}`).join('\n')}` : 'tags: []',
    // Obsidian이 날짜로 알아보는 모양(현지 시각). 뒤의 +09:00은 뺀다.
    `created: ${/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.exec(created)?.[0] ?? quote(created)}`,
    `summary: ${quote(summary)}`,
    ...(source ? [`source: ${quote(source)}`] : []),
    '---',
    '',
    `${body.trim()}\n`,
  ].join('\n');
}

// 복원한 백업에서 온 이름도 안전하게: 폴더를 가리키거나 쓸 수 없는 글자를 뺀다.
const safeName = (file) => `${file.replace(/\.md$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').replace(/^\.+|[. ]+$/g, '') || 'visor'}.md`;

// 윈도우는 대소문자만 다른 이름을 같은 파일로 본다.
function uniqueName(file, used) {
  const name = safeName(file);
  let next = name;
  for (let n = 2; used.has(next.toLowerCase()); n++) next = name.replace(/\.md$/, `-${n}.md`);
  used.add(next.toLowerCase());
  return next;
}

const MARKDOWN = { type: 'text/markdown;charset=utf-8' };

// → [파일 이름, 내용]
function pack(docs) {
  if (docs.length === 1) return [safeName(docs[0].file), new Blob([toMarkdown(docs[0])], MARKDOWN)];
  const used = new Set();
  const files = docs.map((doc) => {
    const date = new Date(doc.created);
    return { name: uniqueName(doc.file, used), text: toMarkdown(doc), date: Number.isNaN(date.getTime()) ? new Date() : date };
  });
  return [`visor-vault-${dateKey()}.zip`, makeZip(files)];
}

export const exportDoc = (doc) => downloadFile(...pack([doc]));
export const exportDocs = (docs) => downloadFile(...pack(docs));

// 저장이 끝날 때까지 기다린다. 지우기 전에 쓴다.
export const saveDocs = (docs) => saveFile(...pack(docs));

// 단어장을 .md 하나로
export function saveWords(words) {
  const rows = words.map(({ word, meaning, pos, source, saved }) => `- **${word}**${pos ? ` (${pos})` : ''}: ${meaning} · ${[saved, source].filter(Boolean).join(' · ')}`);
  const text = ['---', 'title: "단어장"', 'type: "word"', `created: ${dateKey()}`, '---', '', ...rows, ''].join('\n');
  return saveFile(`visor-words-${dateKey()}.md`, new Blob([text], MARKDOWN));
}

export const exportButton = (textContent, docs) =>
  el('button', { type: 'button', className: 'export', textContent, onclick: () => exportDocs(docs) });
