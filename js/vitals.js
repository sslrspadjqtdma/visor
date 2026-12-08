// F11 SYSTEM VITALS: Gemini 상태, 오늘 AI 호출 수, 할 일 완료율, Vault 문서 수와 어제 대비. (집계는 vitals-data.js)
import { get, onChange } from './storage.js';
import { testKey } from './gemini.js';
import { check as checkGoogle } from './google.js';
import { callStats, dayBefore, isSpent, recordRate, setGemini, todoStats, warnCount } from './vitals-data.js';
import { dateKey } from './utils.js';

const CHECK_MS = 10 * 60 * 1000; // 마지막 확인에서 이만큼 지났으면 연결을 다시 확인한다
const TICK_MS = 5000;

const $ = (id) => document.querySelector(`#vital-${id}`);
let checking = false;
let ratedDay = '';

// '↑3' · '↓3' · '＝'. 비교할 어제 기록이 없으면 비운다.
function setDiff(id, diff, unit = '') {
  const node = $(id);
  const size = `${Math.abs(diff)}${unit}`;
  node.textContent = diff === null ? '' : diff > 0 ? `↑${size}` : diff < 0 ? `↓${size}` : '＝';
  node.title = diff === null ? '' : '어제 대비';
  const spoken = diff > 0 ? `어제보다 ${size} 늘어남` : diff < 0 ? `어제보다 ${size} 줄어듦` : '어제와 같음';
  node.setAttribute('aria-label', diff === null ? '' : spoken);
}

// ── Gemini 상태등 ──

// → [등 상태, 짧은 글, 자세한 글]. ok 시안 · off 회색 · nokey 레드 · error 레드 점멸
function linkState({ geminiKey }, gemini, now) {
  if (!geminiKey) return ['nokey', '키 없음', '설정에서 Gemini API 키를 입력하세요.'];
  if (!navigator.onLine) return ['error', '오프라인', '인터넷에 연결돼 있지 않아요.'];
  if (isSpent(gemini, now)) return ['error', '한도 소진', gemini.message];
  if (checking) return ['off', '확인 중', ''];
  if (gemini?.state === 'error') return ['error', '오류', gemini.message];
  if (gemini?.state === 'ok') return ['ok', '연결됨', ''];
  return ['off', '확인 중', ''];
}

// 모델 정보만 조회하므로 글 생성 호출 수에 들어가지 않는다.
async function checkLink(force = false) {
  if (checking || document.hidden || !navigator.onLine) return;
  const [{ geminiKey }, { gemini }] = await Promise.all([get('settings'), get('vitals')]);
  if (!geminiKey || checking) return;
  if (!force && (isSpent(gemini) || Date.now() - (gemini?.at ?? 0) < CHECK_MS)) return;
  checking = true;
  render();
  let changed = false;
  try {
    const { ok, message } = await testKey(geminiKey);
    changed = (await get('settings')).geminiKey !== geminiKey;
    if (!changed) await setGemini(ok ? 'ok' : 'error', ok ? '' : message);
  } finally {
    checking = false;
    render();
  }
  if (changed) checkLink(true); // 그사이 키가 바뀌었다
}

// ── 화면 ──

function renderLink(settings, gemini, now) {
  const [lamp, label, detail] = linkState(settings, gemini, now);
  $('lamp').dataset.state = lamp;
  $('link').textContent = label;
  $('link').title = detail;
}

// 경고 기준에 닿았는지 돌려준다.
function renderCalls(settings, { calls, gemini }, now) {
  const { count, diff } = callStats(calls, now);
  const limit = settings.callLimit;
  const warnAt = warnCount(settings);
  const spent = isSpent(gemini, now) || (limit > 0 && count >= limit);
  const warn = spent || (warnAt > 0 && count >= warnAt);

  $('calls').textContent = count;
  $('limit').textContent = limit ? `/ ${limit}` : '';
  setDiff('calls-diff', diff);

  $('meter').hidden = !limit;
  $('meter').style.setProperty('--fill', limit ? Math.min(count / limit, 1) : 0);
  $('meter').style.setProperty('--mark', limit ? Math.min(warnAt / limit, 1) : 0);
  $('meter').classList.toggle('warn', warn);
  $('set-limit').hidden = limit > 0;

  const text = spent
    ? '오늘 무료 사용량을 다 썼어요. 오후 5시에 초기화돼요.'
    : warn
      ? `무료 한도에 가까워요.${limit ? ` ${limit - count}번 남았어요.` : ''}`
      : '';
  if ($('warning').textContent !== text) $('warning').textContent = text; // 같은 안내를 거듭 읽지 않게
  return warn;
}

function renderTodo({ done, total, rate }, rates, now) {
  const before = rates[dayBefore(dateKey(now))];
  $('pie').style.setProperty('--rate', rate ?? 0);
  $('rate').textContent = rate === null ? '–' : `${rate}%`;
  $('todo').textContent = total ? `${done} / ${total}` : '없음';
  setDiff('rate-diff', rate === null || before === undefined ? null : rate - before, '%p');
}

function renderVault(docs, now) {
  const today = dateKey(now);
  $('docs').textContent = docs.length;
  // 문서는 지워지지 않으므로 오늘 만든 문서 수가 곧 어제와의 차이다.
  setDiff('docs-diff', docs.filter((d) => d.created.slice(0, 10) === today).length);
}

// 새 메일 알림(F27)을 켜고 Gmail 탭이 열려 있을 때만 보여 준다.
async function renderMail({ mail: { enabled } }) {
  const accounts = Object.values((await chrome.storage.session.get('mail')).mail ?? {});
  $('mail-row').hidden = !enabled || !accounts.length;
  $('mail').textContent = accounts.reduce((sum, { unread }) => sum + unread, 0);
}

async function render() {
  const now = new Date();
  const [settings, vitals, docs, todo] = await Promise.all([get('settings'), get('vitals'), get('vault'), todoStats(now)]);
  renderLink(settings, vitals.gemini, now);
  const warn = renderCalls(settings, vitals, now);
  renderTodo(todo, vitals.rates, now);
  renderVault(docs, now);
  renderMail(settings);
  $('google').hidden = !(settings.google.connected && settings.google.needsReconnect);
  document.querySelector('.vitals').classList.toggle('warn', warn || $('lamp').dataset.state === 'error');
}

// 날짜가 바뀌면 새 날의 완료율 기록을 시작한다.
function tick() {
  if (document.hidden) return;
  render();
  checkLink();
  checkGoogle();
  if (ratedDay === dateKey()) return;
  ratedDay = dateKey();
  recordRate();
}

export function initVitals() {
  for (const key of ['vitals', 'vault', 'schedules']) onChange(key, render);
  onChange('settings', (now, before) => {
    render();
    if (now.geminiKey !== before.geminiKey) checkLink(true);
  });
  chrome.storage.session.onChanged.addListener((changes) => changes.mail && render());
  for (const type of ['online', 'offline']) addEventListener(type, render);
  $('google').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('set-limit').addEventListener('click', () => chrome.runtime.openOptionsPage());
  document.addEventListener('visibilitychange', tick);
  setInterval(tick, TICK_MS);
  tick();
}
