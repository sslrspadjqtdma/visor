// 라우터가 고른 스킬을 실행하고, 결과를 피드 추가 같은 동작으로 옮긴다.
import { pickSkill, runSkill } from './router.js';
import { addSchedules, answerQuestion, searchVault, tellWeather } from './skills.js';
import { fillForm } from './schedule.js';
import { ROUTINES } from './routines.js';
import { get } from './storage.js';
import { isTrusted, trust, openSite, searchWeb } from './sites.js';
import { docView, listView, showVault } from './vault-view.js';
import { phoneButton } from './phone-button.js';
import { showResponse } from './response.js';
import { el, normalizeUrl } from './utils.js';

async function schedule(text, signal) {
  const { lines, bad } = await addSchedules(text, signal);
  if (bad.length) {
    fillForm(bad[0]);
    lines.push('오른쪽 입력 칸을 확인하고 추가를 눌러 주세요.');
  }
  return { message: lines.join('\n'), error: bad.length > 0 };
}

// 실시간 정보가 필요한 질문이면 답 아래에 같은 문장으로 검색하는 버튼을 둔다.
// doc은 사용자가 저장 버튼을 눌렀을 때 Vault에 남길 내용이다.
async function ask(text, signal) {
  const { answer, search } = await answerQuestion(text, signal);
  const doc = { type: 'ask', title: text, summary: answer, body: `## 질문\n${text}\n\n## 답변\n${answer}` };
  if (!search) return { message: answer, doc };
  const button = el('button', {
    type: 'button',
    className: 'search-more',
    textContent: 'GOOGLE에서 검색',
    onclick: () => searchWeb(text),
  });
  return { message: el('div', {}, el('div', { textContent: answer }), button), speech: answer, doc };
}

// 즐겨찾기면 바로 열고, 아니면 처음 한 번 주소를 보여 주고 확인받는다.
async function open(text, signal) {
  const shortcuts = await get('shortcuts');
  const names = shortcuts.map((s) => `- ${s.name}`).join('\n') || '(없음)';
  const data = await runSkill('open', text, { signal, json: true, context: `## 즐겨찾기\n${names}` });
  signal.throwIfAborted(); // 그사이 카드를 닫았으면 열지 않는다

  const key = (value) => (typeof value === 'string' ? value.toLowerCase().replace(/\s+/g, '') : '');
  const shortcut = shortcuts.find((s) => key(s.name) === key(data?.shortcut));
  const guess = typeof data?.url === 'string' ? data.url : '';
  const url = normalizeUrl(shortcut ? shortcut.url : guess); // http(s)만 통과한다
  if (!url) {
    const message = guess
      ? 'http나 https로 시작하는 주소만 열 수 있어요.'
      : '어느 사이트인지 찾지 못했어요. 주소를 함께 적어 주세요. 예: example.com 열어 줘';
    return { message, error: true };
  }

  const name = shortcut?.name ?? new URL(url).hostname;
  if (shortcut || (await isTrusted(url))) {
    signal.throwIfAborted();
    return { message: await openSite(name, url) };
  }
  const confirm = async () => {
    await trust(url);
    showResponse(await openSite(name, url));
  };
  return {
    message: `즐겨찾기에 없는 사이트예요. 이 주소를 열까요?\n${url}\n열면 이 사이트는 다음부터 묻지 않아요.`,
    action: { actionLabel: '열기', onClick: confirm },
  };
}

// 저장한 문서를 찾는다. 하나면 바로 펼치고, 여러 개면 목록을 보여 준다.
async function vault(text, signal) {
  const { docs, conditions } = await searchVault(text, signal);
  const action = { actionLabel: '전체 목록', onClick: showVault };
  if (!docs.length) return { message: `찾는 문서가 없어요. (${conditions})`, action };
  if (docs.length === 1) return { message: docView(docs[0]), action };
  return { message: listView(docs, `${conditions} · ${docs.length}개`), action };
}

const weather = async (text, signal) => ({ message: await tellWeather(text, signal) });

// 하루 리듬 스킬의 결과를 화면으로 옮긴다.
const routine = (name) => async (text, signal) => {
  const { view, ...result } = await ROUTINES[name](text, signal);
  if (!view) return result;
  const message = view();
  message.append(phoneButton(result.reply));
  return { ...result, message };
};

const ACTIONS = {
  ask,
  schedule,
  open,
  vault,
  weather,
  brief: routine('brief'),
  plan: routine('plan'),
  close: routine('close'),
};

// 정해진 스킬을 실행한다. 어떤 스킬인지 onSkill로 알린다.
export function runAction(skill, text, signal, onSkill) {
  onSkill(skill);
  return ACTIONS[skill](text, signal);
}

// 자유 입력: 라우터로 스킬을 고른 뒤 실행한다.
export async function runCommand(text, signal, onSkill) {
  const { skill } = await pickSkill(text, signal);
  return runAction(skill, text, signal, onSkill);
}
