// 일상 명령(js/daily.js)을 텔레그램 봇에서: HUD와 같은 판별·같은 문장. AI 0회.
// D-day는 D1 일정에서 제목을 찾고, 타이머는 D1 remind 일정으로 넣어 Cron(notifyDue)이 폰에 알린다.
// 지출은 D1 expenses에 기록·합계하고 PC와 /sync로 같은 목록을 쓴다. 비밀번호·글자 수는 HUD에서만 한다(비밀번호는 폰으로 보내지 않는다).
import { HUD_ONLY, readDaily, runDaily } from '../../js/daily.js';
import { addDays } from '../../js/when.js';
import { dateKey, timeKey } from '../../js/utils.js';
import { addExpense, addSchedule, listExpenses, listSchedules } from './db.js';

const HUD_ONLY_TEXT = '비밀번호 만들기·글자 수 세기는 PC의 VISOR HUD에서만 해요(비밀번호는 폰으로 보내지 않아요).';

const io = (env) => ({
  addExpense: (item) => addExpense(env, item),
  listExpenses: (from, to) => listExpenses(env, from, to),
  async findSchedule(name, today) {
    const want = name.replace(/\s+/g, '');
    const list = await listSchedules(env, today, addDays(today, 366));
    return list.find((s) => s.title.replace(/\s+/g, '').includes(want)) ?? null;
  },
  // 알림은 분 단위(Cron 매분)라 다음 분으로 올린다
  async addTimer({ title, at }) {
    const when = new Date(Math.ceil(at / 60000) * 60000);
    await addSchedule(env, { kind: 'remind', title, date: dateKey(when), time: timeKey(when) });
    return { at: when.getTime() };
  },
});

// → 폰에 보낼 글. 일상 명령이 아니면 null
export async function dailyReply(env, text, now = new Date()) {
  const cmd = readDaily(text);
  if (!cmd) return null;
  if (HUD_ONLY.has(cmd.kind)) return HUD_ONLY_TEXT;
  const result = await runDaily(text, io(env), now);
  const links = (result.links ?? []).map((l) => `${l.label}: ${l.url}`);
  return [result.text, ...links].join('\n');
}
