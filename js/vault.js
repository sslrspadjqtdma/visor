// F3 Vault: 스킬 결과를 Markdown 문서로 저장한다. (화면은 vault-view.js)
import { get, update } from './storage.js';
import { dateKey } from './utils.js';

const oneLine = (text, max) => text.replace(/\s+/g, ' ').trim().slice(0, max);

// 2026-12-07T07:12:00+09:00
function localIso(d) {
  const pad = (n) => String(n).padStart(2, '0');
  const offset = -d.getTimezoneOffset();
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${dateKey(d)}T${d.toTimeString().slice(0, 8)}${zone}`;
}

// 같은 날 같은 스킬이면 -2, -3을 붙인다.
function uniqueFile(list, base) {
  const used = new Set(list.map((doc) => doc.file));
  let file = `${base}.md`;
  for (let n = 2; used.has(file); n++) file = `${base}-${n}.md`;
  return file;
}

// 파일 이름에 쓸 수 없는 글자와 공백을 -로 바꾼다.
const fileName = (text) => text.replace(/[\\/:*?"<>|#^[\]\s.]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');

// name이 있으면 파일 이름 뒤에 붙인다: 날짜-type-name.md
export async function saveDoc({ type, name = '', title, summary, body, tags = [], source = '' }) {
  const now = new Date();
  const base = [dateKey(now), type, fileName(name)].filter(Boolean).join('-');
  await update('vault', (list) => [
    ...list,
    {
      file: uniqueFile(list, base),
      title: oneLine(title, 80),
      type,
      tags: [type, ...tags],
      created: localIso(now),
      summary: oneLine(summary, 80),
      ...(source && { source }),
      body,
    },
  ]);
}

// 최근에 저장한 문서부터
export async function listDocs() {
  return (await get('vault')).reverse();
}
