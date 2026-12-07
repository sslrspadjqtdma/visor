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

export async function saveDoc({ type, title, summary, body }) {
  const now = new Date();
  await update('vault', (list) => [
    ...list,
    {
      file: uniqueFile(list, `${dateKey(now)}-${type}`),
      title: oneLine(title, 80),
      type,
      tags: [type],
      created: localIso(now),
      summary: oneLine(summary, 80),
      body,
    },
  ]);
}

// 최근에 저장한 문서부터
export async function listDocs() {
  return (await get('vault')).reverse();
}
