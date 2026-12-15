// F10 Vault 피드: 방금 실행한 스킬 결과와 최근 결과물 5개(제목 + 한 줄 요약).
import { onChange } from './storage.js';
import { listDocs } from './vault.js';
import { docView, showVault } from './vault-view.js';
import { exportDoc } from './export.js';
import { showResponse } from './response.js';
import { isReading, onReading, readLabel, startReading, stopReading, toSpeech } from './reader.js';
import { el } from './utils.js';

const FRESH_MS = 3000; // 타자 효과가 끝날 때까지

const box = document.querySelector('#vault-feed');
let docs = [];
let recent = 5; // 보여 줄 문서 수
let known = null; // 이미 본 파일 이름. 처음 불러온 문서에는 타자 효과를 주지 않는다
let latest = null; // 방금 실행한 결과 { skill, title, summary, file, reopen }
const fresh = new Map(); // 새로 온 결과 → 타자 효과를 끝낼 시각
let fitting = false; // 새 탭: 줄 수를 패널 높이에 맞춘다

const markFresh = (key) => fresh.set(key, Date.now() + FRESH_MS);

// 글자를 하나씩 나눠 차례로 나타나게 한다. 움직임은 css/hud.css에 있다.
function typed(text) {
  return [...text].map((textContent, i) => {
    const char = el('span', { className: 'typed', textContent });
    char.style.animationDelay = `${i * 25}ms`;
    return char;
  });
}

// when: 날짜(MM-DD)나 '방금', tag: 스킬 이름(scan·file·memo…). 둘 다 고정폭이고 tag는 같은 폭 배지로 그린다.
function row({ key, when, tag, title, summary, onOpen, speech, doc }) {
  const isFresh = fresh.get(key) > Date.now();
  const open = el(
    'button',
    { type: 'button', className: 'feed-open', onclick: onOpen, 'aria-label': `${when} ${tag} ${title}. ${summary}` },
    el('span', { className: 'feed-label' }, el('span', { className: 'feed-when', textContent: when }), el('span', { className: 'feed-tag', textContent: tag })),
    el('span', { className: 'title' }, ...(isFresh ? typed(title) : [title])),
    el('span', { className: 'hint', textContent: summary }),
  );
  const item = el('li', {}, open);
  if (doc) {
    const save = { type: 'button', className: 'icon-button', textContent: '↓', title: '.md 내려받기', onclick: () => exportDoc(doc) };
    item.append(el('button', { ...save, 'aria-label': `${title} .md 내려받기` }));
  }
  if (!speech || !globalThis.VisorVoice.list().length) return item;
  const read = el('button', {
    type: 'button',
    className: 'icon-button read',
    'aria-label': `${title} 읽기/정지`,
    onclick: () => (isReading(key) ? stopReading() : startReading(key, speech)),
  });
  read.dataset.key = key;
  read.textContent = readLabel(key);
  open.after(read);
  return item;
}

function openDoc(doc) {
  showResponse(docView(doc), {
    actionLabel: '전체 목록',
    onClick: showVault,
    speech: doc.body,
    speechKey: doc.file,
  });
}

function docRow(doc) {
  const isLatest = latest?.file === doc.file;
  return row({
    key: doc.file,
    when: isLatest ? '방금' : doc.created.slice(5, 10),
    tag: doc.type,
    title: doc.title,
    summary: doc.summary,
    onOpen: isLatest ? latest.reopen : () => openDoc(doc),
    speech: toSpeech(`${doc.title}.\n${doc.body}`),
    doc,
  });
}

function render() {
  const extra = latest && !latest.file ? 1 : 0; // 저장 안 한 방금 결과가 한 줄을 쓴다
  const rows = docs.slice(0, Math.max(1, recent - extra)).map(docRow);
  // 저장한 결과는 아래 목록에 있으므로 따로 보여 주지 않는다.
  if (latest && !latest.file) {
    const { skill, title, summary, reopen } = latest;
    rows.unshift(row({ key: 'latest', when: '방금', tag: skill, title, summary, onOpen: reopen }));
  }
  if (!rows.length) rows.push(el('li', { className: 'empty', textContent: '스킬을 실행하면 결과가 여기에 모여요.' }));
  box.replaceChildren(...rows);
}

async function load() {
  docs = await listDocs();
  if (known) for (const doc of docs) if (!known.has(doc.file)) markFresh(doc.file);
  known = new Set(docs.map((doc) => doc.file));
  render();
  if (fitting) fitRows(); // 그려진 줄 높이로 다시 맞춘다
}

// 방금 실행한 결과를 맨 위에 둔다. 돌려받은 함수에 저장한 파일 이름을 주면 그 문서와 합친다.
export function setLatest(result) {
  latest = result;
  markFresh(result.file ?? 'latest');
  render();
  return (file) => {
    result.file = file;
    render();
  };
}

// 새 탭: 보여 줄 줄 수를 패널 높이에 맞춰 늘려 아래 빈 자리를 채운다(줄 높이는 그려진 첫 줄, 없으면 32px).
function fitRows() {
  const scroll = box.parentElement;
  const row = box.querySelector('li:not(.empty)')?.offsetHeight || 32;
  const next = Math.max(3, Math.floor(scroll.clientHeight / row));
  if (next === recent) return;
  recent = next;
  render();
}

export function initVaultFeed(options = {}) {
  recent = options.recent ?? recent;
  fitting = !options.recent;
  if (fitting) new ResizeObserver(fitRows).observe(box.parentElement);
  onChange('vault', load);
  onReading(() => {
    for (const button of box.querySelectorAll('.read')) button.textContent = readLabel(button.dataset.key);
  });
  speechSynthesis.addEventListener('voiceschanged', render); // 목소리가 생기면 ▶를 보여 준다
  return load();
}
