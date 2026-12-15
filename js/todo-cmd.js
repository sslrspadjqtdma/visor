// "오늘 할일 추가해줘 우유 사기"·"내일 일정 추가해줘 치과 오후 3시"·"할일 추가: 빨래": 라우터 없이 PRIORITY FEED에 넣을 일을 읽는다.
// 새 탭 AI CMD·미니 HUD(js/actions.js todo)와 텔레그램 봇(visor-worker/src/index.js)이 함께 쓴다. 시간이 없으면 할 일(time null).
// 날짜·시간은 서울 기준. 화면·저장소를 쓰지 않는다.
import { dateKey } from './utils.js';
import { addDays } from './when.js';

const ASK = /(?:할\s*일|투두|todo|일정)\s*(?:에|으로|로)?\s*(?:좀\s*)?(?:추가|넣어|등록|적어|잡아)/i;
const DAYS = { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 };
const PM = /오후|저녁|밤/;

function readDate(text, today) {
  const iso = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return { date: `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`, match: iso[0] };
  const md = text.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (md) {
    const year = Number(today.slice(0, 4));
    let date = `${year}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`;
    if (date < today) date = `${year + 1}${date.slice(4)}`; // 지난 날짜면 내년
    return { date, match: md[0] };
  }
  const rel = text.match(/오늘|내일|모레|글피/);
  return rel ? { date: addDays(today, DAYS[rel[0]]), match: rel[0] } : { date: today, match: '' };
}

// "오후 3시 반" → '15:30', "14:05" → '14:05'. 오전·오후 없이 1~6시면 오후로 본다(회의 3시 → 15:00).
function readTime(text) {
  const clock = text.match(/(\d{1,2}):(\d{2})/);
  if (clock && Number(clock[1]) < 24 && Number(clock[2]) < 60) return { time: `${clock[1].padStart(2, '0')}:${clock[2]}`, match: clock[0] };
  const said = text.match(/(오전|오후|아침|저녁|밤|낮)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|\s*(반))?/);
  if (!said) return { time: null, match: '' };
  let hour = Number(said[2]);
  const minute = said[3] ? Number(said[3]) : said[4] ? 30 : 0;
  if (hour > 23 || minute > 59) return { time: null, match: '' };
  if ((PM.test(said[1] ?? '') && hour < 12) || (!said[1] && hour >= 1 && hour <= 6)) hour += 12;
  if (said[1] === '오전' && hour === 12) hour = 0;
  return { time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, match: said[0] };
}

// → { title, date, time } | null
export function readTodo(text, now = new Date()) {
  const t = String(text ?? '').trim();
  const ask = t.match(ASK);
  if (!ask || t.length > 200) return null;
  const today = dateKey(now);
  const { date, match: dateWord } = readDate(t, today);
  const { time, match: timeWord } = readTime(t);
  const title = [ask[0], dateWord, timeWord]
    .filter(Boolean)
    .reduce((rest, word) => rest.replace(word, ' '), t)
    .replace(/(?:해\s*줘|해\s*주세요|해\s*줄래|해\s*둬|해\s*놔|줘|해)(?=\s|$|[:：,.!?])/g, ' ')
    .replace(/^[\s:：,.\-]+|[\s:：,.!?~\-]+$/g, '')
    .replace(/\s*[:：]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return title ? { title, date, time } : null;
}

// 답장: "오늘 할 일에 '우유 사기'를 넣었어요" · "12월 16일 15:00 일정에 '치과'를 넣었어요"
export function todoReply({ title, date, time }, now = new Date()) {
  const today = dateKey(now);
  const day = date === today ? '오늘' : date === addDays(today, 1) ? '내일' : `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`;
  return time ? `${day} ${time} 일정에 '${title}'을(를) 넣었어요.` : `${day} 할 일에 '${title}'을(를) 넣었어요.`;
}
