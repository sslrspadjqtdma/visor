// 일정·할 일 저장. 화면을 쓰지 않아 서비스 워커에서도 쓴다. (화면은 schedule.js)
import { get, update } from './storage.js';
import { dateKey } from './utils.js';

export const byWhen = (a, b) => `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`);

export function addItem({ title, date, time }) {
  const item = { id: crypto.randomUUID(), title, date, time: time || null, done: false };
  return update('schedules', (list) => [...list, item]);
}

export const setDone = (id, done) =>
  update('schedules', (list) => list.map((i) => (i.id === id ? { ...i, done, doneAt: done ? dateKey() : null } : i)));

export const removeItem = (id) => update('schedules', (list) => list.filter((i) => i.id !== id));

// 오늘 챙길 일과 오늘 끝낸 일. 할 일은 지난 날짜에 적은 것도 남아 있으면 오늘 일이다.
export async function todayItems(now) {
  const day = dateKey(now);
  const list = (await get('schedules')).sort(byWhen);
  return {
    open: list.filter((i) => !i.done && (i.time ? i.date === day : i.date <= day)),
    done: list.filter((i) => i.done && (i.doneAt ?? i.date) === day),
  };
}

// 고른 일을 다른 날로 옮긴다. 그사이 끝낸 일은 두고, 옮긴 개수를 돌려준다.
export async function moveItems(ids, date) {
  let count = 0;
  await update('schedules', (list) =>
    list.map((i) => {
      if (i.done || !ids.includes(i.id)) return i;
      count++;
      return { ...i, date };
    }),
  );
  return count;
}
