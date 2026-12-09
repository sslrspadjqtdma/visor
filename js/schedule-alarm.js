// F9 일정 알림 (서비스 워커): 시간이 있는 일정을 미리, 그리고 정시에 카드·음성·폰으로 알린다.
// 울릴 것을 scheduleAlerts에 적어 두고, 가장 이른 시각에 알람 하나를 건다. 일정이나 설정이 바뀌면 다시 맞춘다.
import { get, onChange, update } from './storage.js';
import { setDone } from './schedule-data.js';
import { clock, isQuiet, showCard } from './hud-alert.js';
import { speak } from './speech.js';
import { sendToPhone } from './telegram.js';
import { dateKey, seoulTime } from './utils.js';

const ALARM = 'schedule';
const PREFIX = 'schedule:';
const MISSED = 'missed';
const MIN_MS = 60 * 1000;
const LATE_MS = 2 * MIN_MS; // 이보다 늦게 깨어나면 울리지 않고 '놓친 일정'으로 모은다
const SNOOZE_MS = 10 * MIN_MS;
const SOON_MS = 500;
const CARD_WAIT_MS = 5000; // 크롬을 켤 때 화면이 뜨기를 기다린다
const MAX_LINES = 3;

const startOf = ({ date, time }) => seoulTime(date, time).getTime();

// ── 울릴 것 고르기 ──

// 일정마다 울릴 것: kind는 early(미리) · start(정시) · snooze(다시). 이미 울린 것은 시각이 지나 다시 생기지 않는다.
function plan(old, schedules, minutes, now) {
  const wanted = [];
  for (const item of schedules) {
    if (!item.time || item.done) continue;
    const start = startOf(item);
    const times = [{ id: item.id, kind: 'start', at: start, start }];
    if (minutes) times.push({ id: item.id, kind: 'early', at: start - minutes * MIN_MS, start });
    const kept = (e) => old.some((o) => o.id === e.id && o.kind === e.kind && o.at === e.at && o.start === e.start);
    wanted.push(...times.filter((e) => e.at > now + SOON_MS || kept(e)));
    wanted.push(...old.filter((o) => o.kind === 'snooze' && o.id === item.id && o.start === start));
  }
  return wanted;
}

// 때가 된 것을 빼내 울리고, 다음 알람을 건다. 겹쳐 불려도 한 번만 울린다.
async function run() {
  const due = await navigator.locks.request('visor:schedule-alarm', async () => {
    const [schedules, { scheduleAlert }] = await Promise.all([get('schedules'), get('settings')]);
    const now = Date.now();
    let ring = [];
    const { pending } = await update('scheduleAlerts', (state) => {
      if (!scheduleAlert.enabled) return { pending: [], missed: [] };
      const all = plan(state.pending, schedules, scheduleAlert.minutes, now);
      const ready = all.filter((e) => e.at <= now + SOON_MS);
      // 미리 알림은 늦었어도 아직 시작 전이면 울린다.
      const inTime = (e) => (e.kind === 'early' ? e.start > now + SOON_MS : now - e.at <= LATE_MS);
      ring = ready.filter(inTime);
      const late = ready.filter((e) => e.kind !== 'early' && !inTime(e) && !ring.some((r) => r.id === e.id));
      const missed = [...state.missed, ...late.map(({ id, start }) => ({ id, start }))];
      return {
        pending: all.filter((e) => !ready.includes(e)),
        missed: missed.filter((m, i) => missed.findIndex((other) => other.id === m.id) === i),
      };
    });
    const next = Math.min(...pending.map((e) => e.at));
    if (pending.length) await chrome.alarms.create(ALARM, { when: next });
    else await chrome.alarms.clear(ALARM);
    // 한 일정에 겹치면 한 번만 울린다.
    return ring
      .filter((e, i) => ring.findIndex((other) => other.id === e.id) === i)
      .map((e) => ({ ...e, item: schedules.find((s) => s.id === e.id) }));
  });
  await Promise.all(due.map(alert));
  if ((await get('scheduleAlerts')).missed.length) setTimeout(() => showMissed().catch(warn('놓친 일정')), CARD_WAIT_MS);
}

const warn = (what) => (e) => console.warn(`일정 알림 ${what}:`, e.message);
const refresh = () => run().catch(warn('맞추기'));

// ── 알리기 ──

// 15:30 → 오후 3시 30분
function spokenTime(time) {
  const [h, m] = time.split(':').map(Number);
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`;
}

async function alert({ kind, start, item }) {
  const { callName, voiceName, telegram, mail, scheduleAlert } = await get('settings');
  if (isQuiet(mail, clock())) return; // 방해 금지 시간은 새 메일 알림과 같이 쓴다
  const { id, time, title } = item;
  const left = `${Math.max(1, Math.round((start - Date.now()) / MIN_MS))}분 뒤`;
  const status = { early: left, start: '지금 시작', snooze: '다시 알림' }[kind];
  const say = {
    early: `${left} ${spokenTime(time)} ${title} 일정이 있어요`,
    start: `${spokenTime(time)} ${title} 시간이에요`,
    snooze: `${spokenTime(time)} ${title} 일정을 다시 알려 드려요`,
  }[kind];
  const card = {
    key: PREFIX + id,
    title: 'SCHEDULE',
    time: clock(),
    heading: title,
    lines: [`${time} · ${status}`],
    buttons: [
      { label: '확인', type: 'scheduleOk', data: { id } },
      { label: '10분 뒤 다시', type: 'scheduleSnooze', data: { id, start } },
      { label: '완료 처리', type: 'scheduleDone', data: { id } },
    ],
    noClose: true,
    sticky: true,
  };
  const notice = {
    id: PREFIX + id,
    title,
    message: `${time} · ${status}`,
    buttons: [{ title: '10분 뒤 다시' }, { title: '완료 처리' }],
    silent: scheduleAlert.speak,
    requireInteraction: true,
  };
  const toPhone = telegram.alerts && telegram.token && telegram.chatId;
  await Promise.all([
    showCard(card, notice).catch(warn('카드')),
    scheduleAlert.speak && speak(`${callName}, ${say}`, voiceName).catch(warn('음성')),
    toPhone && sendToPhone(`📅 ${time} ${title} (${status})`).catch(warn('폰')),
  ]);
}

// ── 놓친 일정 ──

// 놓친 일정 카드를 만들고 목록을 비운다. 보여 줄 것이 없거나 방해 금지 시간이면 null.
async function takeMissed() {
  const [schedules, { mail }] = await Promise.all([get('schedules'), get('settings')]);
  if (isQuiet(mail, clock())) return null;
  let items = [];
  await update('scheduleAlerts', (state) => {
    items = state.missed
      .map(({ id, start }) => schedules.find((s) => s.id === id && s.time && !s.done && startOf(s) === start))
      .filter(Boolean)
      .sort((a, b) => startOf(a) - startOf(b));
    return { ...state, missed: [] };
  });
  if (!items.length) return null;
  const label = ({ date, time, title }) =>
    `${date === dateKey() ? '' : `${Number(date.slice(5, 7))}/${Number(date.slice(8))} `}${time} ${title}`;
  const more = items.length > MAX_LINES ? [`외 ${items.length - MAX_LINES}개`] : [];
  return {
    key: PREFIX + MISSED,
    title: 'MISSED SCHEDULE',
    time: clock(),
    heading: `놓친 일정 ${items.length}개`,
    lines: [...items.slice(0, MAX_LINES).map(label), ...more],
    buttons: [{ label: '확인', type: 'scheduleOk', data: { id: MISSED } }],
    noClose: true,
    sticky: true,
  };
}

async function showMissed() {
  const card = await takeMissed();
  if (card) await showCard(card, { id: PREFIX + MISSED, title: card.heading, message: card.lines.join('\n'), silent: true });
}

// ── 버튼 ──

const clear = (id) => chrome.notifications.clear(PREFIX + id);

async function snooze(id, start) {
  const at = Date.now() + SNOOZE_MS;
  if (Math.abs(at - start) > MIN_MS) { // 곧 정시 알림이 울리면 그것으로 충분하다
    await update('scheduleAlerts', (state) => ({
      ...state,
      pending: [...state.pending.filter((e) => e.id !== id || e.kind !== 'snooze'), { id, kind: 'snooze', at, start }],
    }));
  }
  await clear(id);
  await run();
}

async function finish(id) {
  await setDone(id, true);
  await clear(id);
}

export const SCHEDULE_HANDLERS = {
  scheduleOk: async ({ id }) => void (await clear(id)),
  scheduleSnooze: ({ id, start }) => snooze(id, start),
  scheduleDone: ({ id }) => finish(id),
  // 새로 열린 새 탭·사이드 패널이 놓친 일정이 있는지 묻는다.
  async missedSchedules(message, sender) {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return null;
    await run();
    return takeMissed();
  },
};

export function initScheduleAlarm() {
  chrome.alarms.onAlarm.addListener(({ name }) => name === ALARM && refresh());
  chrome.runtime.onStartup.addListener(refresh);
  chrome.notifications.onClicked.addListener((id) => id.startsWith(PREFIX) && chrome.notifications.clear(id));
  chrome.notifications.onButtonClicked.addListener(async (notice, button) => {
    if (!notice.startsWith(PREFIX)) return;
    const id = notice.slice(PREFIX.length);
    if (button === 1) return finish(id);
    const item = (await get('schedules')).find((s) => s.id === id);
    if (item?.time) await snooze(id, startOf(item));
  });
  onChange('schedules', refresh);
  onChange('settings', ({ scheduleAlert: now }, { scheduleAlert: before }) => {
    if (now.enabled !== before.enabled || now.minutes !== before.minutes) refresh();
  });
  refresh();
}
