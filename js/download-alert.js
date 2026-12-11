// F28 다운로드 알림 (서비스 워커): 다운로드가 끝나거나 실패하면 HUD 카드로 알린다. 파일 정보는 저장하지 않는다.
import { get } from './storage.js';
import { clock, isQuiet, showCard } from './hud-alert.js';
import { downloadFinished } from './download-watch.js';

const PREFIX = 'download:';
const WAIT_MS = 2000; // 이 안에 끝난 것은 한 장으로 묶는다
const MAX_LINES = 3;

const done = new Set(); // 끝났지만 아직 알리지 않은 다운로드 번호

// VISOR가 내보낸 파일. 백업·.md는 링크를 눌러 받으므로 byExtensionId 없이 주소로만 알 수 있다.
const isOurs = ({ byExtensionId, url }) => byExtensionId === chrome.runtime.id || url.startsWith(`blob:${chrome.runtime.getURL('')}`);

const nameOf = ({ filename, url }) => (filename || url).split(/[\\/]/).at(-1) || '파일';

function sizeOf({ fileSize, bytesReceived }) {
  const bytes = fileSize > 0 ? fileSize : bytesReceived;
  if (bytes < 1024) return `${bytes}B`;
  const unit = Math.min(Math.floor(Math.log2(bytes) / 10), 3);
  return `${(bytes / 1024 ** unit).toFixed(1)}${['', 'KB', 'MB', 'GB'][unit]}`;
}

function reasonOf({ error = '' }) {
  if (error === 'USER_CANCELED') return '다운로드를 취소했어요.';
  if (error === 'FILE_NO_SPACE') return '저장할 공간이 부족해요.';
  if (/VIRUS|BLOCKED|SECURITY/.test(error)) return '위험할 수 있어 차단됐어요.';
  if (error.startsWith('FILE')) return '파일을 저장하지 못했어요.';
  if (error.startsWith('NETWORK')) return '인터넷 연결이 끊겼어요.';
  if (error.startsWith('SERVER')) return '사이트에서 파일을 받지 못했어요.';
  return '다운로드가 중단됐어요.';
}

async function alertDone(items, failed) {
  if (!items.length) return;
  const [{ id }] = items;
  const one = items.length === 1;
  const detail = failed ? reasonOf : sizeOf;
  const title = failed ? 'DOWNLOAD FAILED' : 'DOWNLOAD COMPLETE';
  const heading = one ? nameOf(items[0]) : `다운로드 ${items.length}개 ${failed ? '실패' : '완료'}`;
  const lines = one ? [detail(items[0])] : items.slice(0, MAX_LINES).map((i) => `${nameOf(i)} · ${detail(i)}`);
  const buttons = [];
  if (!failed && one) buttons.push({ label: '열기', type: 'openDownload', data: { id } });
  if (!failed) buttons.push({ label: '폴더 보기', type: 'showDownload', data: { id } });
  await showCard(
    { title, time: clock(), heading, lines, buttons, failed, sticky: failed },
    { id: PREFIX + id, title, message: [heading, ...lines].join('\n'), requireInteraction: failed },
  );
}

async function flush() {
  const ids = [...done];
  done.clear();
  const { downloadAlert, mail } = await get('settings');
  if (!downloadAlert || isQuiet(mail, clock())) return; // 방해 금지 시간은 새 메일 알림과 같이 쓴다
  const found = await Promise.all(ids.map((id) => chrome.downloads.search({ id })));
  const items = found.flat().filter((item) => !isOurs(item));
  const pick = (state) => items.filter((item) => item.state === state);
  await alertDone(pick('complete'), false);
  await alertDone(pick('interrupted'), true);
}

const show = (id) => chrome.downloads.show(id);

export const DOWNLOAD_HANDLERS = {
  // 파일 열기는 사용자가 누른 순간에만 되므로 기다리지 않고 바로 부른다.
  openDownload: ({ id }) =>
    chrome.downloads.open(id).catch((e) => {
      console.warn('다운로드 열기:', e.message);
      throw Object.assign(new Error('파일을 열지 못했어요. [폴더 보기]로 확인하세요.'), { kind: 'other' });
    }),
  showDownload: ({ id }) => show(id),
};

export function initDownloadAlert() {
  chrome.downloads.onChanged.addListener(({ id, state }) => {
    if (!['complete', 'interrupted'].includes(state?.current)) return;
    downloadFinished(id).catch((e) => console.warn('다운로드 구독:', e.message)); // 봇 "다운로드 끝나면 알려줘"
    if (!done.size) setTimeout(() => flush().catch((e) => console.warn('다운로드 알림:', e.message)), WAIT_MS);
    done.add(id);
  });
  chrome.notifications.onClicked.addListener((id) => {
    if (!id.startsWith(PREFIX)) return;
    chrome.notifications.clear(id);
    show(Number(id.slice(PREFIX.length)));
  });
}
