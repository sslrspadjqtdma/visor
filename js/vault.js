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

// 파일 이름은 날짜-type-name.md. slug가 있으면 type 대신 쓴다.
// daily면 하루에 하나만 두어, 같은 날 다시 저장하면 덮어쓴다. 저장한 파일 이름을 돌려준다.
export async function saveDoc({ daily = false, type, slug = type, name = '', title, summary, body, tags = [], source = '' }) {
  const now = new Date();
  const base = [dateKey(now), slug, fileName(name)].filter(Boolean).join('-');
  const list = await update('vault', (list) => [
    ...list.filter((doc) => !daily || doc.file !== `${base}.md`),
    {
      file: daily ? `${base}.md` : uniqueFile(list, base),
      title: oneLine(title, 80),
      type,
      tags: [type, ...tags],
      created: localIso(now),
      summary: oneLine(summary, 80),
      ...(source && { source }),
      body,
    },
  ]);
  return list.at(-1).file;
}

export function deleteDoc({ file, created }) {
  return update('vault', (list) => list.filter((doc) => doc.file !== file || doc.created !== created));
}

// 낱말이 제목이나 태그에 있는지 볼 때 띄어쓰기와 대소문자는 무시한다.
const flat = (text) => text.toLowerCase().replace(/\s+/g, '');

// 날짜·종류·낱말로 찾는다. 빈 조건은 보지 않는다.
export async function findDocs({ from = '', to = '', type = '', keywords = [] }) {
  const docs = (await listDocs()).filter((doc) => {
    const day = doc.created.slice(0, 10);
    return (!from || day >= from) && (!to || day <= to) && (!type || doc.type === type);
  });
  const has = (doc, word) => [doc.title, ...doc.tags].some((t) => flat(t).includes(flat(word)));
  const all = docs.filter((doc) => keywords.every((w) => has(doc, w)));
  // 모든 낱말이 든 문서가 없으면 하나라도 든 문서를 찾는다.
  return all.length ? all : docs.filter((doc) => keywords.some((w) => has(doc, w)));
}

// 최근에 저장한 문서부터
export async function listDocs() {
  return (await get('vault')).reverse();
}
