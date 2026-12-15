// 자연어 명령의 코드 판별: 진입점 3곳(새 탭 AI CMD·미니 HUD cmd·텔레그램 봇)이 Gemini 라우터 전에 같은 순서로 고른다.
// readIntent가 무엇을 하려는 문장인지 정하고, hudRoute·botRoute가 그 진입점에서 실행할 것을 고른다(없으면 라우터로).
// 화면·저장소를 쓰지 않아 Workers(visor-worker/src/index.js)와 노드 시험(tests/commands.mjs)에서도 쓴다.
import { HUD_ONLY, readDaily } from './daily.js';
import { readTodo } from './todo-cmd.js';
import { readClose, readSplit } from './tab-tidy.js';
import { readPcCommand } from './pc-cmd.js';
import { calcSkill } from './calc.js';
import { listKind } from './list-kind.js';
import { splitSiteSearch } from './site-list.js';

// 봇 /start·/help 예문: 지금 코드 판별로 바로 되는 명령만(tests/commands.mjs가 하나씩 확인한다). PC 확장(js/phone.js)과 Workers가 같이 쓴다.
export const BOT_EXAMPLES = [
  '지금 탭 캡처해줘',
  'PC 탭 목록',
  '지출 점심 9000원',
  '유튜브에서 고양이 영상 검색해줘',
  '내일 일정 추가해줘 치과 오후 3시',
  '메모: 우유 사기',
  '이 상품 스캔해서 컴퓨터에 판매링크 띄워줘 (사진과 함께)',
];

export const MEMO_PREFIX = /^메모\s*[:：]\s*/; // '메모: …'는 AI 없이 바로 저장한다
export const isQuota = (text) => /(?:ai|에이아이|제미나이|gemini).*(?:한도|사용량|몇\s*번|남았|남은)|(?:남은|무료)\s*한도/i.test(text);

// → { kind, ... } | null(라우터로). 위에서부터 먼저 맞는 것.
// kind: memo · todo{todo}(js/todo-cmd.js) · daily{sub} · close{close} · split{split}(좌우 나란히, js/tab-tidy.js) · quota · memo · pc{cmd}(js/pc-cmd.js) · calc · fx · list{list} · siteSearch{site}
export function readIntent(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (MEMO_PREFIX.test(t)) return { kind: 'memo' };
  const todo = readTodo(t);
  if (todo) return { kind: 'todo', todo };
  const daily = readDaily(t);
  if (daily) return { kind: 'daily', sub: daily.kind };
  const close = readClose(t);
  if (close) return { kind: 'close', close };
  const split = readSplit(t);
  if (split) return { kind: 'split', split };
  if (isQuota(t)) return { kind: 'quota' };
  const cmd = readPcCommand(t);
  if (cmd) return { kind: 'pc', cmd };
  const calc = calcSkill(t);
  if (calc) return { kind: calc };
  const list = listKind(t);
  if (list) return { kind: 'list', list };
  const site = splitSiteSearch(t);
  if (site?.query) return { kind: 'siteSearch', site };
  return null;
}

// HUD(새 탭·미니)에서 PC 명령을 실행할 스킬. '지금 보고 있는 탭'은 PC 맨 앞 창의 지금 탭(새 탭 HUD면 그 창에서 직전에 본 웹페이지 탭).
// 없는 것(PC 상태·다운로드 알림·탭 목록·세션 열기·음악)은 라우터로.
const HUD_PC = {
  scan: { skill: 'scan', always: true },
  qr: { skill: 'qr', always: true },
  pdf: { skill: 'pdf', always: true },
  capture: { skill: 'capture', always: true },
  summary: { skill: 'summary' },
  mute: { skill: 'mute' },
  tabs: { skill: 'tab' },
  price: { skill: 'price' },
  page: { skill: 'send', args: { what: 'link' } },
};

// HUD: → { skill, args? } | null(라우터로). chosen은 커맨드 덱에서 고른 명령 칩, mini는 미니 HUD인지.
// 칩을 골랐으면 QR·PDF·스캔·스샷·'메모:'만 코드로 하고, 나머지는 그 칩의 스킬로 보낸다(search.js).
// siteSearch는 그 사이트를 아는지 저장소를 봐야 해서 search.js가 canSearchSite로 한 번 더 본다.
export function hudRoute(intent, { chosen = '' } = {}) {
  if (!intent) return null;
  const free = !chosen || chosen === 'ask';
  const { kind } = intent;
  if (kind === 'memo') return { skill: 'memo' };
  if (kind === 'pc') {
    const pc = HUD_PC[intent.cmd];
    if (!pc || (!pc.always && !free)) return null;
    return { skill: pc.skill, ...(pc.args ? { args: pc.args } : {}) };
  }
  if (kind === 'daily' || kind === 'calc' || kind === 'fx' || kind === 'todo') return free ? { skill: kind } : null;
  if (kind === 'close') return !chosen ? { skill: 'tab' } : null;
  if (kind === 'quota') return !chosen ? { skill: 'quota' } : null;
  if (kind === 'split') return free ? { skill: 'split', args: intent.split } : null;
  if (kind === 'list') return !chosen || chosen === 'vault' ? { skill: 'list', args: { kind: intent.list } } : null;
  if (kind === 'siteSearch') return !chosen ? { skill: 'open' } : null;
  return null;
}

// 텔레그램 봇: → 'daily' | 'todo' | 'calc' | 'close' | 'cmd' | 'hud' | 'open' | 'router'
// Workers가 바로 답하는 것: daily(일상 명령, 지출 빼고)·todo(D1 일정 → PC PRIORITY FEED로 동기화)·calc·router(메모·환율, Workers 라우터).
// PC 작업 대기열(visor-worker/src/queue.js): close·cmd(PC 명령)·hud(PC의 AI CMD와 같은 처리: 지출·AI 한도·저장 목록)·open.
// open: "PC에 유튜브 띄워놔"·링크·사이트 검색은 PC에서 열고, 아니면 PC가 켜져 있으면 hud, 꺼져 있으면 Workers 라우터로(index.js).
export function botRoute(intent) {
  if (!intent) return 'open';
  const { kind } = intent;
  if (kind === 'daily') return 'daily'; // 지출도 Workers가 D1 expenses로 처리한다(PC와 /sync로 공유)
  if (kind === 'todo' || kind === 'calc' || kind === 'close') return kind;
  if (kind === 'pc') return 'cmd';
  if (kind === 'quota' || kind === 'list' || kind === 'split') return 'hud';
  if (kind === 'siteSearch') return 'open';
  return 'router';
}

// HUD 전용(비밀번호·글자 수): 봇은 안내만 한다
export const isHudOnly = (intent) => intent?.kind === 'daily' && HUD_ONLY.has(intent.sub);
