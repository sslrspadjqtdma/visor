// F4 변경 로그: Vault 문서와 단어장, 일정·할 일의 저장·수정·삭제를 한 줄씩 덧붙인다. 지우거나 고치지 않는다.
// 어느 화면에서 바꿔도 남도록 서비스 워커가 저장소의 변화를 보고 적는다.
import { onChange, update } from './storage.js';
import { dateKey } from './utils.js';

const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

// 무엇을 기록할지: 항목을 구별하는 값과, 로그에 적을 이름
const KINDS = {
  vault: { id: (doc) => doc.file, name: (doc) => doc.file },
  schedules: {
    id: (item) => item.id,
    name: ({ title, date, time, done }) =>
      `${time ? '일정' : '할 일'} ${title} (${[date, time, done && '완료'].filter(Boolean).join(' ')})`,
  },
  // 단어장은 설정 안에 있다.
  settings: { list: (s) => s.words, id: (w) => w.word.toLowerCase(), name: (w) => `단어 ${w.word}` },
};

// 항목의 순서(키 순서)와 상관없이 내용만 비교한다.
const content = (item) => JSON.stringify(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)));

// 바뀐 항목마다 '저장 이름' 한 줄
export function diff({ id, name }, after, before) {
  const old = new Map(before.map((item) => [id(item), item]));
  const lines = [];
  for (const item of after) {
    const prev = old.get(id(item));
    old.delete(id(item));
    if (!prev) lines.push(`저장 ${name(item)}`);
    else if (content(prev) !== content(item)) lines.push(`수정 ${name(item)}`);
  }
  return [...lines, ...[...old.values()].map((item) => `삭제 ${name(item)}`)];
}

export function initChangelog() {
  for (const [key, kind] of Object.entries(KINDS)) {
    onChange(key, (after, before) => {
      const now = new Date();
      const { list = (items) => items } = kind;
      const lines = diff(kind, list(after), list(before)).map((line) => `${dateKey(now)} ${now.toTimeString().slice(0, 5)} ${oneLine(line)}`);
      if (lines.length) update('changelog', (log) => [...log, ...lines]).catch((e) => console.error(e));
    });
  }
}
