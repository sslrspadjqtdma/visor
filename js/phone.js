// F20 폰에서 명령: 폰이 보낸 문장을 스킬로 실행하고 답장할 글을 만든다.
import { pickSkill } from './router.js';
import { addSchedules, guessLine, answerQuestion, searchVault, tellWeather } from './skills.js';
import { WIKI_NOTICE, askWiki } from './wiki.js';
import { itemLabel, recall } from './recall.js';
import { tellFx } from './fx.js';
import { feedReply, tellFeed } from './feeds.js';
import { remindReply, runRemind } from './reminders.js';
import { isMemo, runMemo } from './memo.js';
import { muteTabs, readMute } from './mute.js';
import { docText } from './telegram.js';
import { ROUTINES } from './routines.js';
import { quota } from './browser-cmd.js';

const MAX_DOCS = 10;

export const HELP = [
  '이렇게 보내 보세요.',
  '- 내일 3시 회의 추가',
  '- 오늘 일정 알려줘',
  '- 내일 비 와?',
  '- 오늘 뉴스 알려줘',
  '- 30분 뒤 물 마시라고 알려줘',
  '- 지난주 계획 보여줘',
  '- 메모: 우유 사기',
  'PC의 크롬이 켜져 있을 때 1분 안에 답해요. 꺼져 있으면 켰을 때 처리해요(24시간 안).',
].join('\n');

const PHONE_CONTEXT =
  '## 폰에서 온 질문\n답은 텔레그램 메시지로 간다. [Vault에 저장], [GOOGLE에서 검색] 버튼이 없으므로 버튼을 안내하지 않는다. 저장은 PC에서 하고, 실시간 정보는 직접 검색해 달라고 말한다.';

const routine = (name) => async (text, signal) => {
  const { reply, message } = await ROUTINES[name](text, signal);
  return reply ?? message;
};

const SKILLS = {
  ask: async (text, signal) => (await answerQuestion(text, signal, PHONE_CONTEXT)).answer,
  async wiki(text, signal, sentAt, args) {
    const found = await askWiki(text, signal, args);
    return found ? [...found.lines, '', WIKI_NOTICE, found.url].join('\n') : SKILLS.ask(text, signal);
  },
  async recall(text, signal, sentAt, args, banReason) {
    const { answer, items, note } = await recall(text, signal, args, banReason);
    return [answer, ...(items.length ? ['', '근거', ...items.map((i) => `- ${itemLabel(i)}`)] : []), ...(note ? ['', note] : [])].join('\n');
  },
  async schedule(text, signal, sentAt) {
    const { lines, guessed } = await addSchedules(text, signal, sentAt);
    return [...lines, ...guessed.map((i) => guessLine(i, guessed.length > 1))].join('\n');
  },
  async vault(text, signal, sentAt) {
    const { docs, words, conditions } = await searchVault(text, signal, sentAt);
    if (words) {
      const rows = words.slice(0, MAX_DOCS).map((w) => `- ${w.word}: ${w.meaning}`);
      const more = words.length > MAX_DOCS ? [`그 밖에 ${words.length - MAX_DOCS}개가 더 있어요.`] : [];
      return words.length ? [`${conditions} · ${words.length}개`, ...rows, ...more].join('\n') : `찾는 단어가 없어요. (${conditions})`;
    }
    if (!docs.length) return `찾는 문서가 없어요. (${conditions})`;
    if (docs.length === 1) return docText(docs[0]);
    const rows = docs.slice(0, MAX_DOCS).map((doc) => `- ${doc.created.slice(0, 10)} ${doc.title}`);
    const more = docs.length > MAX_DOCS ? [`그 밖에 ${docs.length - MAX_DOCS}개가 더 있어요.`] : [];
    return [`${conditions} · ${docs.length}개`, ...rows, ...more].join('\n');
  },
  weather: tellWeather,
  feed: async (text, signal) => feedReply(await tellFeed(text, signal)),
  remind: async (text, signal, sentAt) => remindReply(await runRemind(text, signal, sentAt)),
  fx: async (text, signal, sentAt, args) => (await tellFx(text, signal, args)).message,
  memo: async (text, signal, sentAt, args) => (await runMemo(text, args)).message,
  // 폰에는 '지금 탭'이 없어 지금 탭을 빼지 않는다.
  mute: async (text, signal, sentAt, args) => (await muteTabs(readMute(text, args), null)).lines.join('\n'),
  session: async () => '폰에서는 탭 세션을 쓸 수 없어요. PC에서 실행해 주세요.',
  price: async () => '폰에서는 가격 비교를 쓸 수 없어요. PC에서 실행해 주세요.',
  tab: async () => '폰에서는 탭 찾기·정리를 쓸 수 없어요. PC에서 실행해 주세요.',
  history: async () => '폰에서는 방문 기록을 찾을 수 없어요. PC에서 실행해 주세요.',
  reopen: async () => '폰에서는 닫은 탭을 되살릴 수 없어요. PC에서 실행해 주세요.',
  download: async () => '폰에서는 다운로드를 찾을 수 없어요. PC에서 실행해 주세요.',
  read: async () => '폰에서는 페이지 읽기를 쓸 수 없어요. PC에서 실행해 주세요.',
  split: async () => '폰에서는 탭을 나란히 놓을 수 없어요. PC에서 실행해 주세요.',
  group: async () => '폰에서는 탭 그룹을 쓸 수 없어요. PC에서 실행해 주세요.',
  quota: async () => (await quota()).message,
  send: async () => '폰에서는 보내기를 쓸 수 없어요. PC에서 실행해 주세요.',
  scan: async () => '폰에서는 화면 스캔을 쓸 수 없어요. PC에서 실행해 주세요.',
  open: async () => '폰에서는 사이트 열기를 쓸 수 없어요. PC에서 실행해 주세요.',
  brief: routine('brief'),
  plan: routine('plan'),
  close: routine('close'),
  weekly: routine('weekly'),
};

const noCancel = () => new AbortController().signal;

// sentAt은 폰에서 보낸 시각. 늦게 처리해도 '내일'을 보낸 날 기준으로 본다.
// banReason(url)은 AI 이용을 막은 사이트인지 보는 함수.
export async function runPhoneCommand(text, sentAt, banReason) {
  if (/^\/(start|help)(\s|@|$)/.test(text)) return HELP;
  const signal = noCancel();
  try {
    const { skill, args } = isMemo(text) ? { skill: 'memo' } : await pickSkill(text, signal);
    return await SKILLS[skill](text, signal, sentAt, args, banReason);
  } catch (e) {
    if (!e.kind) console.error(e);
    return e.kind ? e.message : '명령을 실행하지 못했어요.';
  }
}

export async function morningBrief() {
  try {
    return await routine('brief')('', noCancel());
  } catch (e) {
    if (!e.kind) console.error(e);
    return `아침 브리핑을 만들지 못했어요. ${e.kind ? e.message : ''}`.trim();
  }
}
