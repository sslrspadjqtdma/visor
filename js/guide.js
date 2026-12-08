// F17 첫 실행 안내: 호칭 → Gemini API 키 → 즐겨찾기 3개 → 드래그 요약 안내. 건너뛸 수 있다.
import { get, onChange, update, updateSettings } from './storage.js';
import { testKey } from './gemini.js';
import { MAX } from './shortcuts.js';
import { el, normalizeUrl, toHost } from './utils.js';

const NOTICE =
  '드래그 요약은 개인적·비영리 이용을 위한 기능이며, 요약 결과를 공개 배포하지 마세요. AI 이용을 금지한 사이트에서는 요약이 실행되지 않아요.';
const SITES = [['유튜브', 'youtube.com'], ['네이버', 'naver.com'], ['깃허브', 'github.com']]; // 입력 예시

const hint = (...children) => el('p', { className: 'hint' }, ...children);

// 단계마다 보여 줄 것(nodes)과, [다음]을 눌렀을 때 할 일(next). next가 글을 돌려주면 오류로 보여 주고 멈춘다.

function nameStep({ callName }) {
  const input = el('input', { value: callName, maxLength: 20, placeholder: '보스', 'aria-label': '호칭' });
  return {
    title: '어떻게 불러 드릴까요?',
    nodes: [hint('VISOR가 부를 이름이에요.'), input],
    next: () => updateSettings({ callName: input.value.trim() || '보스' }).then(() => ''),
  };
}

function keyStep({ geminiKey }) {
  const input = el('input', { type: 'password', value: geminiKey, autocomplete: 'off', spellcheck: false, className: 'grow', 'aria-label': 'Gemini API 키' });
  const status = el('p', { hidden: true, role: 'status' });
  let turn = 0; // 키를 고치면 올라가, 늦게 온 테스트 결과를 버린다
  const setStatus = (message, className = '') => Object.assign(status, { textContent: message, className, hidden: !message });
  input.oninput = () => {
    turn++;
    setStatus('');
  };
  const test = el('button', {
    type: 'button',
    textContent: '연결 테스트',
    onclick: async () => {
      const id = ++turn;
      test.disabled = true;
      setStatus('확인하는 중…');
      const { ok, message } = await testKey(input.value.trim());
      test.disabled = false;
      if (id === turn) setStatus(message, ok ? 'ok-text' : 'error-text');
    },
  });
  const link = el('a', { href: 'https://aistudio.google.com/apikey', target: '_blank', rel: 'noopener', textContent: 'Google AI Studio' });
  return {
    title: 'Gemini API 키를 넣어 주세요',
    nodes: [
      hint(link, '에서 무료로 받을 수 있어요. 없으면 비워 두고 나중에 설정에서 넣어도 돼요. 키가 없으면 AI 기능만 꺼져요.'),
      el('div', { className: 'form-row' }, input, test),
      status,
      hint('무료 등급에서 Gemini에 보낸 내용은 Google 제품 개선에 쓰일 수 있어요. 비밀번호나 개인정보가 담긴 글은 요약하지 마세요.'),
    ],
    // 비워 두어도 저장해 둔 키는 지우지 않는다.
    next: async () => {
      const key = input.value.trim();
      if (key && key !== geminiKey) await updateSettings({ geminiKey: key });
      return '';
    },
  };
}

function siteStep() {
  const rows = SITES.map(([name, url], i) => ({
    name: el('input', { maxLength: 20, placeholder: name, 'aria-label': `즐겨찾기 ${i + 1} 이름` }),
    url: el('input', { placeholder: url, spellcheck: false, className: 'grow', 'aria-label': `즐겨찾기 ${i + 1} 주소` }),
  }));
  return {
    title: '자주 가는 사이트 3개를 적어 주세요',
    nodes: [hint('새 탭의 즐겨찾기에 들어가요. 비워 두어도 되고, 나중에 + 버튼으로 바꿀 수 있어요.'), ...rows.map((r) => el('div', { className: 'form-row' }, r.name, r.url))],
    async next() {
      const sites = [];
      for (const [i, row] of rows.entries()) {
        const [name, address] = [row.name.value.trim(), row.url.value.trim()];
        if (!name && !address) continue;
        const url = normalizeUrl(address);
        if (!url) {
          row.url.focus();
          return `${i + 1}번째 주소를 확인해 주세요. 예: youtube.com`;
        }
        sites.push({ name: name || toHost(url).replace(/^www\./, '').slice(0, 20), url });
      }
      if (!sites.length) return '';
      await update('shortcuts', (list) => {
        const next = [...list].sort((a, b) => a.order - b.order);
        for (const site of sites) {
          if (next.length < MAX && !next.some((s) => s.url === site.url)) next.push({ id: crypto.randomUUID(), ...site });
        }
        return next.map((s, order) => ({ ...s, order }));
      });
      return '';
    },
  };
}

const lastStep = () => ({ title: '준비가 끝났어요', nodes: [el('p', { className: 'notice', textContent: NOTICE })], next: async () => '' });

const STEPS = [nameStep, keyStep, siteStep, lastStep];
const LABELS = ['1 / 3 · 호칭', '2 / 3 · AI 연결', '3 / 3 · 즐겨찾기', '부팅 완료'];

async function open() {
  const dialog = el('dialog', { id: 'guide', 'aria-labelledby': 'guide-title' });
  const form = el('form', { autocomplete: 'off' });
  dialog.append(form);
  let busy = false;

  async function show(index) {
    const step = STEPS[index](await get('settings'));
    const last = index === STEPS.length - 1;
    const error = el('p', { className: 'error-text', role: 'alert', hidden: true });
    const skip = el('button', { type: 'button', textContent: '건너뛰기', hidden: last, onclick: () => dialog.close() });
    const back = el('button', { type: 'button', textContent: '이전', hidden: index === 0, onclick: () => !busy && show(index - 1) });
    const next = el('button', { className: 'primary', textContent: last ? '시작하기' : '다음' });
    const bar = el('div', { className: 'guide-bar', 'aria-hidden': 'true' }, ...STEPS.map((_, i) => el('i', { className: i <= index ? 'on' : '' })));

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (busy) return; // Enter를 두 번 눌러도 한 번만
      busy = true;
      let message;
      try {
        message = await step.next();
      } catch (e) {
        console.error(e);
        message = '저장하지 못했어요. 다시 시도하세요.';
      }
      busy = false;
      error.textContent = message;
      error.hidden = !message;
      if (message || !dialog.open) return;
      if (last) dialog.close();
      else show(index + 1);
    };
    form.replaceChildren(
      el('p', { className: 'guide-label', textContent: `V.I.S.O.R  ${LABELS[index]}` }),
      bar,
      el('h2', { id: 'guide-title', textContent: step.title }),
      ...step.nodes,
      error,
      el('div', { className: 'form-row' }, skip, el('span', { className: 'spacer' }), back, next),
    );
    (form.querySelector('input') ?? next).focus();
  }

  await show(0);
  // 다 봤거나, 건너뛰었거나, Esc로 닫았다
  dialog.addEventListener('close', () => {
    dialog.remove();
    updateSettings({ firstRun: false });
  });
  onChange('settings', (s) => !s.firstRun && dialog.open && dialog.close()); // 다른 탭에서 끝냈다
  document.body.append(dialog);
  dialog.showModal();
  form.querySelector('input').focus();
}

export async function initGuide() {
  if ((await get('settings')).firstRun) open();
}
