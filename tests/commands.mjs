// 자연어 명령 점검: tests/commands.md의 예문을 진입점 3곳(새 탭 AI CMD·미니 HUD cmd·텔레그램 봇)의 코드 판별에 넣고 통과·실패 표를 낸다.
// Gemini는 부르지 않는다. router:스킬은 그 스킬이 라우터 목록과 실행 목록(ACTIONS)에 있는지 본다.
// 끝에 봇 "지금 보고 있는 탭 링크"를 가짜 D1·가짜 실시간 연결로 PC 켜짐/꺼짐 두 번 돌려 답장을 본다.
// 실행: node tests/commands.mjs   (실패가 있으면 종료 코드 1)
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { registerHooks } from 'node:module';

// Workers 모듈(live.js)이 쓰는 'cloudflare:workers'는 노드에 없어 빈 클래스로 바꾼다.
registerHooks({
  resolve: (spec, ctx, next) => (spec === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true } : next(spec, ctx)),
});

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const { readIntent, hudRoute, botRoute, BOT_EXAMPLES } = await load('js/cmd-route.js');
const { splitSiteSearch, siteSearch } = await load('js/site-list.js');
const { getShops } = await load('js/shops.js');

// 라우터가 고를 수 있는 스킬(js/router.js SKILLS)과 실행할 수 있는 스킬(js/actions.js ACTIONS의 이름)
const source = (file) => readFileSync(path.join(root, file), 'utf8');
const routerSkills = new Set(JSON.parse(source('js/router.js').match(/const SKILLS = (\[[^\]]*\])/)[1].replace(/'/g, '"')));
const actionsBlock = source('js/actions.js').match(/const ACTIONS = \{([\s\S]*?)\n\};/)[1];
const actionNames = new Set([...actionsBlock.matchAll(/^\s{2}([a-zA-Z]+)\s*[,:]/gm)].map((m) => m[1]));
const SPECIAL = new Set(['pdf', 'capture', 'list']); // search.js가 ACTIONS 없이 직접 하는 것

// PC 새 탭·미니: 사이트 검색은 search.js처럼 그 사이트를 아는지(내장 목록·쇼핑몰, 즐겨찾기는 비어 있다고 본다) 한 번 더 본다.
function hudLabel(text) {
  const route = hudRoute(readIntent(text));
  if (route?.skill === 'open' && !siteSearch(splitSiteSearch(text), { shops: getShops({}), sites: [] })) return 'router';
  return route?.skill ?? 'router';
}

function botLabel(text) {
  const intent = readIntent(text);
  const route = botRoute(intent);
  if (route === 'cmd') return `cmd:${intent.cmd}`;
  if (route === 'daily') return `daily:${intent.sub}`;
  return route;
}

// PC와 폰이 같은 일을 하는지: PC 스킬 → 폰에서 같은 결과를 내는 길
const SAME = {
  daily: (b) => /^daily:/.test(b),
  todo: (b) => b === 'todo',
  split: (b) => b === 'hud',
  scan: (b) => b === 'cmd:scan',
  capture: (b) => b === 'cmd:capture',
  qr: (b) => b === 'cmd:qr',
  pdf: (b) => b === 'cmd:pdf',
  mute: (b) => b === 'cmd:mute',
  send: (b) => b === 'cmd:page',
  summary: (b) => b === 'cmd:summary',
  price: (b) => b === 'cmd:price',
  tab: (b) => b === 'close' || b === 'cmd:tabs',
  calc: (b) => b === 'calc',
  fx: (b) => b === 'router', // Workers 라우터의 fx
  memo: (b) => b === 'router' || b === 'open', // '메모:'는 Workers 라우터의 memo, 그 밖은 PC 라우터(hud)
  list: (b) => b === 'hud',
  quota: (b) => b === 'hud',
  open: (b) => b === 'open',
  router: (b) => b === 'open' || /^cmd:/.test(b), // PC가 켜져 있으면 PC 라우터(hud), 폰 전용 PC 명령(상태·탭 목록 등)
};
const same = (pc, bot) => (SAME[pc.split(':')[0]] ?? (() => false))(bot);

// 기대 'router:스킬'은 실제 'router'이면서 그 스킬이 라우터·실행 목록에 다 있어야 통과
function check(expected, actual) {
  if (expected.startsWith('router:')) {
    const skill = expected.slice(7);
    if (actual !== 'router') return false;
    return routerSkills.has(skill) && actionNames.has(skill);
  }
  if (expected !== actual) return false;
  return ['router', 'open'].includes(actual) || SPECIAL.has(actual) || actionNames.has(actual) || actual.includes(':') || ['calc', 'close', 'hud', 'todo'].includes(actual);
}

const rows = source('tests/commands.md')
  .split('\n')
  .filter((line) => /^\|/.test(line) && !/^\|\s*(?:기능|---)/.test(line))
  .map((line) => line.split('|').slice(1, -1).map((c) => c.trim()))
  .filter((cells) => cells.length === 5);

const results = [];
for (const [feature, text, newtab, mini, bot] of rows) {
  const got = { newtab: hudLabel(text), mini: hudLabel(text), bot: botLabel(text) };
  const parity = same(got.newtab, got.bot);
  const ok = check(newtab, got.newtab) && check(mini, got.mini) && check(bot, got.bot) && parity;
  results.push({ ok, feature, text, want: `${newtab} / ${mini} / ${bot}`, got: `${got.newtab} / ${got.mini} / ${got.bot}${parity ? '' : ' (PC·폰 다름)'}` });
}

// HUD가 코드로 고르는 스킬이 실행 목록에 빠짐없이 있는지(병합 때 ACTIONS 항목이 빠지면 여기서 잡는다)
const missing = ['daily', 'todo', 'summary', 'tab', 'quota', 'memo', 'scan', 'qr', 'mute', 'price', 'send', 'calc', 'fx', 'open', ...routerSkills].filter((s) => !actionNames.has(s));
results.push({ ok: !missing.length, feature: '실행 목록', text: '라우터·코드 판별 스킬이 ACTIONS에 있음', want: '빠진 것 없음', got: missing.join(', ') || '빠진 것 없음' });

// 봇 "지금 보고 있는 탭 링크": PC가 켜져 있으면 cmd page 작업, 꺼져 있으면 바로 안내(작업 넣지 않음)
const { cmdFromText } = await load('visor-worker/src/queue.js');
globalThis.fetch = async () => {
  throw new Error('네트워크 없음(시험)');
};
const jobs = [];
let live = 1;
const env = {
  DB: {
    prepare(sql) {
      const stmt = { args: [], bind: (...a) => ((stmt.args = a), stmt) };
      stmt.all = async () => (/FROM pcs/.test(sql) ? { results: [{ id: 'pc-home-0001', name: '집PC', allow: '{}', last_sync: Date.now() }] } : { results: [] });
      stmt.run = async () => ({});
      stmt.first = async () => (/INSERT INTO queue/.test(sql) ? (jobs.push(stmt.args), { id: jobs.length }) : null);
      return stmt;
    },
  },
  LIVE_HUB: {
    idFromName: () => 'live',
    get: () => ({ fetch: async (url) => Response.json(String(url).endsWith('/count') ? { count: live } : { sent: live }) }),
  },
};
for (const text of ['지금 보고 있는 탭 링크', '현재 탭 링크', '보고 있는 거 링크']) {
  for (const on of [1, 0]) {
    live = on;
    const before = jobs.length;
    const reply = await cmdFromText(env, text);
    const queued = jobs.length > before && JSON.parse(jobs.at(-1)[1] ?? '{}').kind === 'page';
    const ok = on ? queued && /집PC에서/.test(reply) : !queued && /PC가 켜져 있을 때만/.test(reply);
    results.push({ ok, feature: `봇 지금 탭 링크(PC ${on ? '켜짐' : '꺼짐'})`, text, want: on ? 'page 작업 + "집PC에서 …"' : '작업 없음 + 켜져 있을 때만 안내', got: `${queued ? 'page 작업' : '작업 없음'} + "${reply}"` });
  }
}

// 좌우 나란히: 탭 이름은 문장에서 코드로(사이트 목록 이름이면 그 호스트, 아니면 제목·주소). AI가 지은 이름('구글')을 쓰지 않는다.
const { readSplit, findTabs, readTabArgs } = await load('js/tab-tidy.js');
const openTabs = [
  { id: 1, title: '쿠팡! 로켓배송', url: 'https://www.coupang.com/', lastAccessed: 3 },
  { id: 2, title: '고양이 - YouTube', url: 'https://www.youtube.com/watch?v=1', lastAccessed: 2 },
  { id: 3, title: '유튜브 보는 법 - Google 검색', url: 'https://www.google.com/search?q=유튜브', lastAccessed: 5 },
  { id: 4, title: '회의록 - Notion', url: 'https://www.notion.so/abc', lastAccessed: 1 },
];
globalThis.chrome = { tabs: { query: async () => openTabs } };
for (const [text, left, right] of [
  ['유튜브랑 쿠팡 나란히 나눠', '유튜브', '쿠팡'],
  ['유튜브랑 노션 탭 좌우로 나란히 놔줘', '유튜브', '노션'],
  ['왼쪽에 지메일 오른쪽에 노션 띄워줘', '지메일', '노션'],
  ['이 탭이랑 직전 탭 좌우로 나란히', '', ''],
]) {
  const got = readSplit(text);
  results.push({ ok: got?.left === left && got?.right === right, feature: '나란히 탭 이름', text, want: `${left || '지금'} | ${right || '직전'}`, got: got ? `${got.left || '지금'} | ${got.right || '직전'}` : 'null' });
}
for (const [name, want] of [['유튜브', [2]], ['쿠팡', [1]], ['노션', [4]], ['회의록', [4]]]) {
  const got = (await findTabs(name)).map((t) => t.id);
  results.push({ ok: JSON.stringify(got) === JSON.stringify(want), feature: '탭 이름 찾기', text: name, want: `탭 ${want}`, got: `탭 ${got.join(',') || '없음'}` });
}
const guessed = readTabArgs('유튜브랑 쿠팡 나란히 나눠', { query: '구글' }).query;
results.push({ ok: guessed !== '구글', feature: '라우터가 지은 탭 이름', text: '유튜브랑 쿠팡 나란히 나눠', want: "'구글' 안 씀", got: guessed });

// 봇 사이트 검색 답장: "열고/들어가서/에서" 앞은 사이트, 뒤는 검색어
const { openFromText } = await load('visor-worker/src/queue.js');
live = 1;
for (const [text, want] of [
  ['폰에서 네이버 열고 삼성 검색해줘', /네이버에서 '삼성' 검색/],
  ['네이버 들어가서 삼성 검색해줘', /네이버에서 '삼성' 검색/],
  ['유튜브에서 쫀득 검색해줘', /유튜브에서 '쫀득' 검색/],
]) {
  const reply = String((await openFromText(env, text).catch((e) => `오류: ${e.message}`)) ?? '');
  results.push({ ok: want.test(reply), feature: '봇 사이트 검색 답장', text, want: String(want), got: reply.slice(0, 50) });
}

// 봇 hud 작업(PC의 AI CMD와 같은 처리): PC가 켜져 있으면 바로, 꺼져 있으면 켜지면 처리
for (const on of [1, 0]) {
  live = on;
  const before = jobs.length;
  const reply = await cmdFromText(env, '지출 점심 9000원', 'hud');
  const queued = jobs.length > before && JSON.parse(jobs.at(-1)[1] ?? '{}').kind === 'hud';
  const ok = queued && (on ? /집PC에서 처리해서 결과를 보낼게요/.test(reply) : /켜지면 처리해서 결과를 보낼게요/.test(reply));
  results.push({ ok, feature: `봇 hud 작업(PC ${on ? '켜짐' : '꺼짐'})`, text: '지출 점심 9000원', want: on ? 'hud 작업 + 바로 처리' : 'hud 작업 + 켜지면 처리', got: `${queued ? 'hud 작업' : '작업 없음'} + "${reply}"` });
}

// 봇 일상 명령(Workers): 공휴일·D-day(D1 일정)·택배·타이머(D1 remind)·지출(D1 expenses)·HUD 전용 안내
const { dailyReply } = await load('visor-worker/src/daily.js');
const now = new Date('2026-12-15T10:00:00+09:00');
const added = [];
const spent = [{ id: 'pc-1', title: '커피', amount: 4500, date: '2026-12-14' }]; // PC에서 기록해 /sync로 올라온 지출
const dailyEnv = {
  DB: {
    prepare(sql) {
      const stmt = { args: [], bind: (...a) => ((stmt.args = a), stmt) };
      stmt.all = async () => ({
        results: /FROM schedules/.test(sql) ? [{ id: 1, title: '졸업식', date: '2027-02-20', time: null }] : /FROM expenses/.test(sql) ? spent.filter((e) => e.date >= stmt.args[0] && e.date <= stmt.args[1]) : [],
      });
      stmt.first = async () => null;
      stmt.run = async () => {
        if (/INSERT INTO schedules/.test(sql)) added.push(stmt.args);
        if (/INSERT INTO expenses/.test(sql)) spent.push({ id: stmt.args[0], title: stmt.args[1], amount: stmt.args[2], date: stmt.args[3] });
        return { meta: { last_row_id: added.length } };
      };
      return stmt;
    },
  },
};
for (const [text, want] of [
  ['다음 공휴일 언제야', /성탄절|크리스마스/],
  ['졸업식까지 며칠', /졸업식.*D-67/],
  ['CJ 택배 송장번호 123456789012 조회', /trace\.cjlogistics\.com.*123456789012/],
  ['라면 타이머 3분', /라면 타이머 3분/],
  ['지출 점심 9000원', /점심 9,?000원 지출을 기록/],
  ['이번 달 얼마 썼어', /13,?500원 썼어요.*2건/],
  ['비밀번호 만들어줘 16자리', /HUD에서만/],
]) {
  const reply = (await dailyReply(dailyEnv, text, now).catch((e) => `오류: ${e.message}`)) ?? '';
  results.push({ ok: want.test(reply.replace(/\n/g, ' ')), feature: '봇 일상 명령 답', text, want: String(want), got: reply.split('\n')[0].slice(0, 60) });
}
results.push({ ok: added.some((a) => a.includes('remind')), feature: '봇 타이머', text: '라면 타이머 3분', want: 'D1 remind 일정', got: added.length ? `D1 ${added.length}건` : '없음' });

// 봇 /start 예문은 모두 코드 판별로 바로 되는 명령이어야 한다(라우터·AI로 넘어가지 않게)
for (const example of BOT_EXAMPLES) {
  const text = example.replace(/\s*\(.*\)$/, '');
  const got = /^메모\s*[:：]/.test(text) ? 'memo' : botLabel(text);
  results.push({ ok: !['router', 'open'].includes(got) || /검색/.test(text), feature: '봇 /start 예문', text, want: '코드 판별', got });
}

const pad = (s, n) => {
  const w = [...String(s)].reduce((sum, ch) => sum + (/[ㄱ-힣]/.test(ch) ? 2 : 1), 0);
  return String(s) + ' '.repeat(Math.max(0, n - w));
};
console.log(`${pad('결과', 6)}${pad('기능', 26)}${pad('예문', 36)}${pad('기대(PC 새 탭 / PC 미니 / 폰 봇)', 44)}실제`);
for (const r of results) console.log(`${pad(r.ok ? '통과' : '실패', 6)}${pad(r.feature, 26)}${pad(r.text, 36)}${pad(r.want, 44)}${r.got}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length}개 중 통과 ${results.length - failed}, 실패 ${failed}`);
process.exitCode = failed ? 1 : 0;
