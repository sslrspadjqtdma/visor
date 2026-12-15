// 자연어 명령의 코드 판별: 진입점 3곳(새 탭 AI CMD·미니 HUD cmd·텔레그램 봇)이 Gemini 라우터 전에 같은 순서로 고른다.
// readIntent가 무엇을 하려는 문장인지 정하고, hudRoute·botRoute가 그 진입점에서 실행할 것을 고른다(없으면 라우터로).
// 화면·저장소를 쓰지 않아 Workers(visor-worker/src/index.js)와 노드 시험(tests/commands.mjs)에서도 쓴다.
import { readDaily } from './daily.js';
import { readClose } from './tab-tidy.js';
import { readPcCommand } from './pc-cmd.js';
import { calcSkill } from './calc.js';
import { listKind } from './list-kind.js';
import { splitSiteSearch } from './site-list.js';

export const MEMO_PREFIX = /^메모\s*[:：]\s*/; // '메모: …'는 AI 없이 바로 저장한다
export const isQuota = (text) => /(?:ai|에이아이|제미나이|gemini).*(?:한도|사용량|몇\s*번|남았|남은)|(?:남은|무료)\s*한도/i.test(text);

// → { kind, ... } | null(라우터로). 위에서부터 먼저 맞는 것.
// kind: daily{sub} · close{close} · quota · memo · pc{cmd}(js/pc-cmd.js) · calc · fx · list{list} · siteSearch{site}
export function readIntent(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (MEMO_PREFIX.test(t)) return { kind: 'memo' };
  const daily = readDaily(t);
  if (daily) return { kind: 'daily', sub: daily.kind };
  const close = readClose(t);
  if (close) return { kind: 'close', close };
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

// HUD(새 탭·미니)에서 PC 명령을 실행할 스킬. 없는 것(PC 상태·다운로드 알림·탭 목록·세션 열기·음악·지금 탭 요약)은 라우터로.
const HUD_PC = {
  scan: { skill: 'scan', always: true },
  qr: { skill: 'qr', always: true },
  pdf: { skill: 'pdf', always: true },
  capture: { skill: 'capture', always: true, mini: true },
  mute: { skill: 'mute' },
  tabs: { skill: 'tab' },
  price: { skill: 'price' },
  page: { skill: 'send', args: { what: 'link' } },
};

// HUD: → { skill, args? } | null(라우터로). chosen은 커맨드 덱에서 고른 명령 칩, mini는 미니 HUD인지.
// 칩을 골랐으면 QR·PDF·스캔·스샷·'메모:'만 코드로 하고, 나머지는 그 칩의 스킬로 보낸다(search.js).
// siteSearch는 그 사이트를 아는지 저장소를 봐야 해서 search.js가 canSearchSite로 한 번 더 본다.
export function hudRoute(intent, { chosen = '', mini = false } = {}) {
  if (!intent) return null;
  const free = !chosen || chosen === 'ask';
  const { kind } = intent;
  if (kind === 'memo') return { skill: 'memo' };
  if (kind === 'pc') {
    const pc = HUD_PC[intent.cmd];
    if (!pc || (pc.mini && !mini) || (!pc.always && !free)) return null;
    return { skill: pc.skill, ...(pc.args ? { args: pc.args } : {}) };
  }
  if (kind === 'daily' || kind === 'calc' || kind === 'fx') return free ? { skill: kind } : null;
  if (kind === 'close') return !chosen ? { skill: 'tab' } : null;
  if (kind === 'quota') return !chosen ? { skill: 'quota' } : null;
  if (kind === 'list') return !chosen || chosen === 'vault' ? { skill: 'list', args: { kind: intent.list } } : null;
  if (kind === 'siteSearch') return !chosen ? { skill: 'open' } : null;
  return null;
}

// 텔레그램 봇: → 'daily' | 'calc' | 'close' | 'cmd' | 'open' | 'router'
// close·cmd·open은 PC 작업 대기열(visor-worker/src/queue.js), 그 밖은 Workers 라우터(skills.js).
export function botRoute(intent) {
  if (!intent) return 'open'; // "PC에 유튜브 띄워놔"·링크처럼 사이트를 여는 말은 openFromText가 보고, 아니면 라우터로
  if (intent.kind === 'daily' || intent.kind === 'calc' || intent.kind === 'close') return intent.kind;
  if (intent.kind === 'pc') return 'cmd';
  if (intent.kind === 'siteSearch') return 'open';
  return 'router';
}
