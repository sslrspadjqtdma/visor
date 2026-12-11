// HUD 상태 반응: 실행 중 링 가속, 오류 시 바이탈 점멸, 결과 도착·음성 맥동. 모양은 css/hud.css에 있다.

const FAST = 5; // 스킬 실행 중 링 회전 배속
const BLINK_MS = 2400;
const LIT_MS = 1500; // 실행한 스킬의 덱 버튼이 빛나는 시간

const body = document.body;
// 사이드 패널에는 링과 바이탈이 없다.
const rings = document.querySelector('.rings');
const vitals = document.querySelector('.vitals');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

let runs = 0;
let blinkTimer;
let litTimer;

// 길이를 바꾸면 링이 튀므로 재생 속도만 바꾼다.
function renderRunning() {
  body.classList.toggle('running', runs > 0);
  for (const ring of rings?.querySelectorAll('.ring') ?? []) {
    for (const a of ring.getAnimations()) a.updatePlaybackRate(runs ? FAST : 1);
  }
}

// 커맨드 덱에서 그 스킬을 맡은 버튼(data-skills)을 1.5초 빛낸다. 맡은 버튼이 없으면 [AI 명령]이 빛난다. ''이면 모두 끈다.
export function lightSkill(name) {
  const buttons = [...document.querySelectorAll('#deck .deck-main')];
  const has = (b, skill) => b.dataset.skills.split(' ').includes(skill);
  const target = name && (buttons.find((b) => has(b, name)) ?? buttons.find((b) => has(b, 'ask')));
  clearTimeout(litTimer);
  for (const button of buttons) button.classList.toggle('lit', button === target);
  if (target) litTimer = setTimeout(() => target.classList.remove('lit'), LIT_MS);
}

// 스킬 실행을 알린다. 돌려받은 함수를 끝날 때 부른다.
export function startRun() {
  runs++;
  renderRunning();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    runs--;
    renderRunning();
  };
}

// 링이 한 번 커졌다 돌아온다.
export function pulse(scale = 1.07, duration = 700) {
  if (!rings || reduced.matches || document.hidden) return;
  rings.animate({ transform: ['scale(1)', `scale(${scale})`, 'scale(1)'] }, { duration, easing: 'ease-out' });
}

export function flashError() {
  if (!vitals) return;
  clearTimeout(blinkTimer);
  vitals.classList.remove('blink');
  void vitals.offsetWidth; // 점멸을 처음부터 다시
  vitals.classList.add('blink');
  blinkTimer = setTimeout(() => vitals.classList.remove('blink'), BLINK_MS);
}

// 음성의 낱말마다 맥동한다. 낱말 신호가 없는 목소리(Google)는 일정한 박자로 맥동한다.
function onVoice(state) {
  if (state === 'word') {
    body.classList.add('voice-synced');
    pulse(1.04, 260);
    return;
  }
  body.classList.toggle('speaking', state === 'start');
  body.classList.remove('voice-synced');
}

export function initHud() {
  const pauseInBackground = () => body.classList.toggle('paused', document.hidden);
  pauseInBackground();
  document.addEventListener('visibilitychange', pauseInBackground);

  globalThis.VisorVoice.onState = onVoice;

  // 링크 드롭 요약 (새 탭에만 있다)
  if (!globalThis.VisorPopup) return;
  let end = null;
  globalThis.VisorPopup.onState = (state) => {
    end?.();
    end = state === 'run' ? startRun() : null;
    if (state === 'done') pulse();
    if (state === 'error') flashError();
  };
}
