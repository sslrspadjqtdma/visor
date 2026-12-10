// 폰→PC 실시간 신호 (서비스 워커): Workers GET /live에 WebSocket을 열어 두고 "sync"가 오면 바로 /sync한다.
// 브라우저 WebSocket은 Authorization 헤더를 못 붙이므로 연결하자마자 "auth <API_TOKEN>"을 보낸다(주소에 토큰을 넣지 않는다).
// 20초마다 "ping"을 보내 연결과 서비스 워커를 살려 둔다(크롬 116+는 WebSocket 메시지가 오가면 서비스 워커를 끄지 않는다).
// 끊기면 1·2·4…초, 최대 5분 간격으로 다시 연결한다. 1분 alarm 동기화는 끊겼을 때 대비로 그대로 둔다.
import { get } from './storage.js';

const PING_MS = 20000;
const BASE_MS = 1000;
const MAX_MS = 5 * 60 * 1000;
const OPEN_TIMEOUT_MS = 15000;

let socket = null;
let target = ''; // 지금 연결(또는 연결 중)한 주소|토큰
let tries = 0;
let retryTimer = 0;
let pingTimer = 0;
let onSignal = () => {};

const liveUrl = (url) => `${url.replace(/\/+$/, '').replace(/^https:/, 'wss:')}/live`;

function clearTimers() {
  clearTimeout(retryTimer);
  clearInterval(pingTimer);
  retryTimer = pingTimer = 0;
}

function stop() {
  clearTimers();
  target = '';
  tries = 0;
  const old = socket;
  socket = null;
  try {
    old?.close(1000, 'stop');
  } catch {}
}

function retry(url, token) {
  clearTimers();
  socket = null;
  const wait = Math.min(MAX_MS, BASE_MS * 2 ** tries) * (0.8 + Math.random() * 0.4); // 여러 PC가 한꺼번에 붙지 않게 조금 흔든다
  tries++;
  retryTimer = setTimeout(() => open(url, token), wait);
}

function open(url, token) {
  clearTimers();
  let ws;
  try {
    ws = new WebSocket(liveUrl(url));
  } catch (e) {
    console.warn('실시간 연결:', e.message);
    return retry(url, token);
  }
  socket = ws;
  const opening = setTimeout(() => ws.readyState !== WebSocket.OPEN && ws.close(), OPEN_TIMEOUT_MS);
  ws.onopen = () => {
    clearTimeout(opening);
    ws.send(`auth ${token}`);
  };
  ws.onmessage = ({ data }) => {
    if (socket !== ws) return;
    if (data === 'ok') {
      tries = 0;
      clearInterval(pingTimer);
      pingTimer = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('ping'), PING_MS);
      onSignal(); // 끊겨 있던 동안 생긴 것을 받는다
    } else if (data === 'sync') onSignal();
  };
  ws.onclose = ({ code }) => {
    clearTimeout(opening);
    if (socket !== ws) return; // 멈췄거나 새 연결로 바꿨다
    if (code === 4001) console.warn('실시간 연결: API_TOKEN이 맞지 않아요.');
    retry(url, token);
  };
  ws.onerror = () => {}; // 이어서 onclose가 온다
}

// 설정대로 연결을 맞춘다. 서비스 워커가 깨어날 때(시작·alarm)와 설정이 바뀔 때 부른다. signal: "sync"를 받으면 부를 함수
export async function keepLive(signal) {
  onSignal = signal;
  const { telegram, workersUrl, workersToken } = await get('settings');
  const want = telegram.workers && /^https:\/\//.test(workersUrl) && workersToken ? `${workersUrl}|${workersToken}` : '';
  if (!want) return stop();
  if (want === target && (socket || retryTimer)) return; // 이미 연결했거나 다시 연결을 기다리는 중
  stop();
  target = want;
  open(workersUrl, workersToken);
}
