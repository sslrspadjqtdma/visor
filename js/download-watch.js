// 봇 명령 "다운로드 끝나면 알려줘"(1회 구독, 서비스 워커). 받는 중인 파일이 있으면 그것들이 모두 끝났을 때,
// 없으면 다음에 끝나는 다운로드 하나를 폰으로 한 번 알린다. 24시간이 지나면 버린다. 크롬을 다시 켜도 남도록 storage.local.
import { sendToPhone } from './telegram.js';

const KEY = 'downloadWatch'; // { at, ids: [받는 중이던 id], done: [{ name, ok, size, why }] }
const KEEP_MS = 24 * 60 * 60 * 1000;
const fileName = (path = '') => path.split(/[\\/]/).pop();
const sizeText = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round((bytes || 0) / 1024))}KB`);

// → 받는 중인 파일 이름들
export async function watchDownloads() {
  const going = await chrome.downloads.search({ state: 'in_progress' });
  await chrome.storage.local.set({ [KEY]: { at: Date.now(), ids: going.map((d) => d.id), done: [] } });
  return going.map((d) => fileName(d.filename) || d.url);
}

// download-alert.js의 onChanged에서 부른다(끝남·실패).
export async function downloadFinished(id) {
  const { [KEY]: watch } = await chrome.storage.local.get(KEY);
  if (!watch) return;
  if (Date.now() - watch.at > KEEP_MS) return chrome.storage.local.remove(KEY);
  if (watch.ids.length && !watch.ids.includes(id)) return;
  const [item] = await chrome.downloads.search({ id });
  if (!item) return;
  if (!watch.ids.length && new Date(item.startTime).getTime() < watch.at - 5000) return; // 구독 전에 시작한 다른 다운로드
  const done = [...watch.done.filter((d) => d.id !== id), { id, name: fileName(item.filename) || item.url, ok: item.state === 'complete', size: item.fileSize || item.totalBytes, why: item.error ?? '' }];
  if (watch.ids.length && done.length < watch.ids.length) return chrome.storage.local.set({ [KEY]: { ...watch, done } });
  await chrome.storage.local.remove(KEY); // 1회
  const lines = done.map((d) => (d.ok ? `- ${d.name} (${sizeText(d.size)})` : `- ${d.name} (실패${d.why ? `: ${d.why}` : ''})`));
  const head = done.every((d) => !d.ok) ? 'PC 다운로드가 실패했어요.' : 'PC 다운로드가 끝났어요.';
  await sendToPhone([head, ...lines].join('\n')).catch((e) => console.warn('다운로드 완료 알림:', e.message));
}
