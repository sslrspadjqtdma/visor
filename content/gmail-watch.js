// F27 Gmail 새 메일 감지 (mail.google.com 전용): 안 읽은 수가 늘면 새로 생긴 줄의 보낸 사람·제목을 서비스 워커로 보낸다.
// 설정에서 켰을 때만 읽는다. 알림을 띄우는 일은 js/mail-alert.js가 한다.
if (!globalThis.VisorGmail && location.pathname.startsWith('/mail/')) {
  globalThis.VisorGmail = true;

  const SETTLE_MS = 5000; // Gmail을 열거나 받은편지함으로 옮긴 직후에는 화면이 채워지는 중이다
  const WAIT_MS = 1500; // 수가 늘고 나서 새 줄이 그려지기를 기다리는 시간
  const FRESH_MS = 15000; // 이 안에 처음 본 줄을 새 메일로 본다
  const SCAN_MS = 5000;
  const account = location.pathname.match(/^\/mail\/u\/(\d+)/)?.[1] ?? '0';

  let on = false;
  let last = null; // 마지막으로 읽은 { count, source }
  let settledAt = 0;
  let pending = 0; // 아직 알리지 않은 새 메일 수
  const seen = new Map(); // 줄 → 처음 본 시각. 새 메일이 아니면 0

  async function send(type, data = {}) {
    try {
      return (await chrome.runtime.sendMessage({ type, account, ...data }))?.data;
    } catch {
      return undefined; // 확장프로그램을 새로고침했다
    }
  }

  const isInbox = () => ['', '#inbox'].includes(location.hash);

  // ── 안 읽은 수 ── 읽지 못하면 null

  function readCount() {
    const toNumber = (text) => Number(text.replace(/\D/g, ''));
    // 받은편지함을 보고 있으면 탭 제목: '받은편지함 (3) - 나@gmail.com - Gmail'
    if (isInbox() && / - .*@/.test(document.title)) {
      return { count: toNumber(document.title.match(/^[^()@]*\(([\d,.]+)\) - /)?.[1] ?? '0'), source: 'title' };
    }
    // 메일을 열어 보고 있으면 왼쪽 메뉴의 받은편지함
    const label = document.querySelector('[role="navigation"] a[href$="#inbox"][aria-label]')?.getAttribute('aria-label');
    return label ? { count: toNumber(label), source: 'menu' } : null;
  }

  // ── 받은편지함 목록 ── Gmail의 화면 구조가 바뀌어 읽지 못하면 빈 목록

  function readRows() {
    if (!isInbox()) return [];
    return [...document.querySelectorAll('tr.zA')].flatMap((row) => {
      const senders = [...row.querySelectorAll('[email]')];
      const sender = senders.findLast((s) => s.classList.contains('zF')) ?? senders.at(-1); // zF: 아직 안 읽은 사람
      const from = (sender?.getAttribute('name') || sender?.textContent || '').trim();
      const subject = row.querySelector('.bog')?.textContent.trim() ?? '';
      if (!from || !subject || !row.offsetParent) return [];
      const id = row.querySelector('[data-legacy-last-message-id]')?.dataset.legacyLastMessageId ?? `${from}\n${subject}`;
      return [{ id, from, subject, unread: row.classList.contains('zE') }];
    });
  }

  function trackRows() {
    const now = Date.now();
    for (const { id } of readRows()) if (!seen.has(id)) seen.set(id, now < settledAt ? 0 : now);
  }

  function newRows() {
    const rows = readRows().filter(({ id, unread }) => unread && Date.now() - seen.get(id) < FRESH_MS);
    return [...new Map(rows.map((r) => [r.id, r])).values()];
  }

  // ── 감지 ──

  function flush() {
    const count = pending;
    pending = 0;
    if (!on || !count) return;
    trackRows();
    const rows = newRows().slice(0, count);
    for (const { id } of rows) seen.set(id, 0); // 한 번만 알린다
    send('newMail', { count, items: rows.map(({ from, subject }) => ({ from, subject })) });
  }

  function scan() {
    if (!chrome.runtime?.id) return stop();
    if (!on) return;
    const now = readCount();
    if (!now) return;
    if (!last) settledAt = Date.now() + SETTLE_MS;
    trackRows();
    const before = last;
    last = now;
    if (!before || before.count !== now.count) send('mailCount', { unread: now.count });
    // 읽는 곳이 바뀌었으면 수를 비교하지 않는다.
    if (!before || before.source !== now.source || Date.now() < settledAt || now.count <= before.count) return;
    if (!pending) setTimeout(flush, WAIT_MS);
    pending += now.count - before.count;
  }

  function setOn(value) {
    on = value === true;
    last = null;
    pending = 0;
    seen.clear();
    scan();
  }

  function onMove() {
    if (isInbox()) settledAt = Date.now() + SETTLE_MS;
    scan();
  }

  // 뒤에 있는 탭에서는 타이머가 느려지므로 탭 제목이 바뀌는 순간을 본다.
  const observer = new MutationObserver(scan);
  const timer = setInterval(scan, SCAN_MS);
  function stop() {
    observer.disconnect();
    clearInterval(timer);
    window.removeEventListener('hashchange', onMove);
  }

  if (document.head) observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  window.addEventListener('hashchange', onMove);
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'mail-on') setOn(message.on);
  });
  send('mailOn').then(setOn);
}
