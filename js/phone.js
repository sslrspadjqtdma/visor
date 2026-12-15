// F20 폰에서 명령: 폰이 보낸 문장을 스킬로 실행하고 답장할 글을 만든다.
import { pickSkill } from './router.js';
import { addSchedules, guessLine, answerQuestion, searchVault, tellWeather } from './skills.js';
import { WIKI_NOTICE, askWiki } from './wiki.js';
import { itemLabel, recall } from './recall.js';
import { tellFx } from './fx.js';
import { feedReply, tellFeed } from './feeds.js';
import { remindReply, runRemind } from './reminders.js';
import { runMemo } from './memo.js';
import { muteTabs, readMute } from './mute.js';
import { docText } from './telegram.js';
import { ROUTINES } from './routines.js';
import { download, group, history, quota, reopen, split } from './browser-cmd.js';
import { BOT_EXAMPLES, readIntent } from './cmd-route.js';
import { HUD_ONLY, runDaily } from './daily.js';
import { dailyIo } from './daily-hud.js';
import { readCalc } from './calc.js';
import { addItem } from './schedule-data.js';
import { todoReply } from './todo-cmd.js';
import { listDocs } from './vault.js';
import { listSessions } from './session-folder.js';
import { get } from './storage.js';

const MAX_DOCS = 10;

export const HELP = [
  '이렇게 보내 보세요.',
  ...BOT_EXAMPLES.map((e) => `- ${e}`),
  'PC의 크롬이 켜져 있을 때 1분 안에 답해요. 꺼져 있으면 켰을 때 처리해요(24시간 안).',
].join('\n');

const PHONE_CONTEXT =
  '## 폰에서 온 질문\n답은 텔레그램 메시지로 간다. [Vault에 저장], [GOOGLE에서 검색] 버튼이 없으므로 버튼을 안내하지 않는다. 저장은 PC에서 하고, 실시간 정보는 직접 검색해 달라고 말한다.';

const routine = (name) => async (text, signal) => {
  const { reply, message } = await ROUTINES[name](text, signal);
  return reply ?? message;
};

const textOf = (result) => (typeof result?.message === 'string' ? result.message : result?.speech || '처리했어요.');
const onPc = async (pcRun, kind) => (await pcRun(kind), '');
const pcOnly = (kind, what) => async (text, signal, sentAt, args, banReason, pcRun) => (pcRun ? onPc(pcRun, kind) : `${what}는 Workers 연동을 켜면 폰에서도 PC에 시킬 수 있어요.`);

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
  // '지금 보고 있는 탭'은 PC 맨 앞 창의 지금 탭. pcRun이 있으면(Workers 대기열의 hud 작업) js/pc-run.js의 같은 처리로 하고 결과는 거기서 폰으로 보낸다.
  mute: async (text, signal, sentAt, args, banReason, pcRun) => (pcRun ? onPc(pcRun, 'mute') : (await muteTabs(readMute(text, args), null)).lines.join('\n')),
  session: pcOnly('session', '탭 세션'),
  price: pcOnly('price', '가격 비교'),
  tab: pcOnly('tabs', '탭 찾기·정리'),
  read: pcOnly('read', '페이지 읽기'),
  send: pcOnly('page', '지금 탭 보내기'),
  scan: pcOnly('scan', '화면 스캔'),
  // 브라우저 명령(js/browser-cmd.js): PC에서 처리하고 목록은 글로
  history: async (text, signal, sentAt, args) => textOf(await history(text, signal, args)),
  reopen: async (text, signal, sentAt, args) => textOf(await reopen(text, signal, args)),
  download: async (text, signal, sentAt, args) => textOf(await download(text, signal, args)),
  split: async (text, signal, sentAt, args) => textOf(await split(text, signal, args)),
  group: async (text, signal, sentAt, args) => textOf(await group(text, signal, args)),
  quota: async () => (await quota()).message,
  open: async () => '폰에서는 사이트 열기를 쓸 수 없어요. PC에서 실행해 주세요.',
  brief: routine('brief'),
  plan: routine('plan'),
  close: routine('close'),
  weekly: routine('weekly'),
};

const noCancel = () => new AbortController().signal;


// 코드로 고른 명령 → 폰에 보낼 글. 라우터에 맡길 것은 undefined
async function quickReply(intent, text, { signal, sentAt, pcRun }) {
  if (!intent) return undefined;
  switch (intent.kind) {
    case 'memo':
      return SKILLS.memo(text, signal, sentAt);
    case 'todo':
      return (await addItem(intent.todo)) ? todoReply(intent.todo) : `'${intent.todo.title}'은(는) 이미 넣어 둔 일이에요.`;
    case 'daily': {
      if (HUD_ONLY.has(intent.sub)) return '비밀번호 만들기·글자 수 세기는 PC의 VISOR HUD에서만 해요(비밀번호는 폰으로 보내지 않아요).';
      const result = await runDaily(text, dailyIo);
      return [result.text, ...(result.links ?? []).map((l) => `${l.label}: ${l.url}`)].join('\n');
    }
    case 'calc': {
      const calc = readCalc(text);
      return calc.error ? `${calc.expr}: ${calc.error}` : `${calc.expr} = ${calc.answer}${calc.note ? `\n${calc.note}` : ''}`;
    }
    case 'fx':
      return SKILLS.fx(text, signal, sentAt);
    case 'quota':
      return SKILLS.quota();
    case 'list':
      return listText(intent.list);
    case 'split':
      return SKILLS.split(text, signal, sentAt, intent.split); // 이름은 문장에서 코드로(AI 추정 없음)
    case 'pc':
      return pcRun ? onPc(pcRun, intent.cmd) : undefined;
    default:
      return undefined;
  }
}

// '저장한 단어 보여줘'·'메모 목록'·'세션 목록': 저장 목록을 글로(최근 10개)
async function listText(kind) {
  if (kind === 'words') {
    const words = await get('words');
    return words.length ? [`저장한 단어 ${words.length}개`, ...words.slice(-MAX_DOCS).reverse().map((w) => `- ${w.word}: ${w.meaning}`)].join('\n') : '저장한 단어가 없어요.';
  }
  if (kind === 'memo') {
    const memos = (await listDocs()).filter((d) => d.type === 'memo');
    return memos.length ? [`메모 ${memos.length}개`, ...memos.slice(0, MAX_DOCS).map((d) => `- ${d.created.slice(0, 10)} ${d.title}`)].join('\n') : '저장한 메모가 없어요.';
  }
  const sessions = await listSessions();
  return sessions.length ? [`세션 ${sessions.length}개`, ...sessions.slice(0, MAX_DOCS).map((x) => `- ${x.name}`)].join('\n') : '저장한 세션이 없어요.';
}

// sentAt은 폰에서 보낸 시각. 늦게 처리해도 '내일'을 보낸 날 기준으로 본다.
// banReason(url)은 AI 이용을 막은 사이트인지 보는 함수.
// pcRun(kind): Workers 대기열의 hud 작업으로 왔을 때 js/pc-run.js가 넣어 준다. PC 탭이 필요한 명령을 그 처리로 하고 결과를 폰으로 보낸다(이때 돌려주는 글은 '').
export async function runPhoneCommand(text, sentAt, banReason, { pcRun = null } = {}) {
  if (/^\/(start|help)(\s|@|$)/.test(text)) return HELP;
  const signal = noCancel();
  try {
    // 새 탭 AI CMD·미니 HUD·Workers 봇과 같은 코드 판별(js/cmd-route.js)
    const quick = await quickReply(readIntent(text), text, { signal, sentAt, pcRun });
    if (quick !== undefined) return quick;
    const { skill, args } = await pickSkill(text, signal);
    return await SKILLS[skill](text, signal, sentAt, args, banReason, pcRun);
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
