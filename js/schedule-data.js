// 일정·할 일 저장. 새 탭·미니 HUD에서 부르면 서비스 워커에 맡겨 한 곳에서만 저장한다. (화면은 schedule.js)
import { get, update } from './storage.js';
import { dateKey } from './utils.js';

export const byWhen = (a, b) => `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`);

const EDITS = {
  // 더했으면 true. 같은 요청이 또 왔거나, 제목·날짜·시간이 같은 끝내지 않은 일이 있으면 false.
  async add({ id, title, date, time }) {
    const same = (i) => i.id === id || (!i.done && i.title === title && i.date === date && i.time === time);
    let added = false;
    await update('schedules', (list) => {
      added = !list.some(same);
      return added ? [...list, { id, title, date, time, done: false }] : list;
    });
    return added;
  },

  async done({ id, done }) {
    await update('schedules', (list) => list.map((i) => (i.id === id ? { ...i, done, doneAt: done ? dateKey() : null } : i)));
  },

  async remove({ id }) {
    await update('schedules', (list) => list.filter((i) => i.id !== id));
  },

  // 고른 일을 다른 날로 옮긴다. 그사이 끝낸 일은 두고, 옮긴 개수를 돌려준다.
  async move({ ids, date }) {
    let count = 0;
    await update('schedules', (list) =>
      list.map((i) => {
        if (i.done || !ids.includes(i.id)) return i;
        count++;
        return { ...i, date };
      }),
    );
    return count;
  },
};

async function edit(name, data) {
  if (typeof document === 'undefined') return EDITS[name](data); // 서비스 워커
  const res = await chrome.runtime.sendMessage({ type: 'editSchedule', name, data });
  if (!res?.ok) throw new Error(res?.message ?? '일정을 저장하지 못했어요.');
  return res.data;
}

// 서비스 워커가 받는 요청. 확장프로그램 화면에서 온 것만 받는다.
export const EDIT_HANDLERS = {
  editSchedule({ name, data }, sender) {
    if (!sender.url?.startsWith(chrome.runtime.getURL('')) || !Object.hasOwn(EDITS, name)) throw new Error('알 수 없는 요청');
    return EDITS[name](data);
  },
};

export const addItem = ({ title, date, time }) => edit('add', { id: crypto.randomUUID(), title, date, time: time || null });
export const setDone = (id, done) => edit('done', { id, done });
export const removeItem = (id) => edit('remove', { id });
export const moveItems = (ids, date) => edit('move', { ids, date });

// 오늘이 아닌 날에 더했을 때의 안내. 12월 10일 일정에 추가했어요.
export const addedNotice = ({ date, time }) =>
  `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일 ${time ? '일정' : '할 일'}에 추가했어요.`;

// 오늘 챙길 일과 오늘 끝낸 일. 할 일은 지난 날짜에 적은 것도 남아 있으면 오늘 일이다.
export async function todayItems(now) {
  const day = dateKey(now);
  const list = (await get('schedules')).sort(byWhen);
  return {
    open: list.filter((i) => !i.done && (i.time ? i.date === day : i.date <= day)),
    done: list.filter((i) => i.done && (i.doneAt ?? i.date) === day),
  };
}
