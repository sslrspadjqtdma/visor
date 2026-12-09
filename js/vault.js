// F3 Vault: 스킬 결과를 Markdown 문서로 저장한다. (화면은 vault-view.js)
import { get, update } from './storage.js';
import { dateKey, pickOut, putBack, seoulIso } from './utils.js';

const oneLine = (text, max) => text.replace(/\s+/g, ' ').trim().slice(0, max);

// 하루에 하나만 두는 문서
const DAILY = ['brief', 'plan', 'close', 'weekly'];
const sameDay = (a, b) => dateKey(new Date(a.created)) === dateKey(new Date(b.created));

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
// syncId는 F41 Workers 동기화에서 받은 메모의 id.
export async function saveDoc({ daily = false, type, slug = type, name = '', title, summary, body, tags = [], source = '', syncId = '' }) {
  const now = new Date();
  const base = [dateKey(now), slug, fileName(name)].filter(Boolean).join('-');
  const created = seoulIso(now);
  const isOld = (doc) => daily && (doc.file === `${base}.md` || (doc.type === type && sameDay(doc, { created })));
  const list = await update('vault', (list) => [
    ...list.filter((doc) => !isOld(doc)),
    {
      file: daily ? `${base}.md` : uniqueFile(list, base),
      title: oneLine(title, 80),
      type,
      tags: [type, ...tags],
      created,
      summary: oneLine(summary, 80),
      ...(source && { source }),
      ...(syncId && { syncId }),
      body,
    },
  ]);
  return list.at(-1).file;
}

const sameDoc = (a, b) => a.file === b.file && a.created === b.created;

// 문서의 일부를 고친다. 그사이 지운 문서면 false.
export async function editDoc(doc, patch) {
  const next = patch.title === undefined ? patch : { ...patch, title: oneLine(patch.title, 80) };
  const list = await update('vault', (list) => list.map((d) => (sameDoc(d, doc) ? { ...d, ...next } : d)));
  return list.some((d) => sameDoc(d, doc));
}

// 지운 문서를 원래 자리와 함께 돌려준다. restoreDocs로 되돌린다.
export async function deleteDocs(docs) {
  let removed = [];
  await update('vault', (list) => {
    removed = pickOut(list, (doc) => docs.some((d) => sameDoc(d, doc)));
    return list.filter((doc) => !removed.some(({ item }) => item === doc));
  });
  return removed;
}

// 그사이 같은 이름으로 새로 저장한 문서가 있으면 이름에 번호를 붙여 되돌린다.
// 하루에 하나만 두는 문서를 그사이 다시 만들었으면 새것만 남긴다.
export function restoreDocs(removed) {
  return update('vault', (list) => {
    const back = removed
      .filter(({ item }) => !list.some((doc) => sameDoc(doc, item) || (DAILY.includes(item.type) && doc.type === item.type && sameDay(doc, item))))
      .map(({ index, item }) => ({
        index,
        item: list.some((doc) => doc.file === item.file) ? { ...item, file: uniqueFile(list, item.file.replace(/\.md$/, '')) } : item,
      }));
    return putBack(list, back);
  });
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
