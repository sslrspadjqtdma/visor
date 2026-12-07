// F15 ① 글 선택 → V 버튼 → 요약 팝업. 팝업·TTS·저장은 popup.js가 맡는다.
{
  const MIN_TEXT = 50;
  const MAX_TEXT = 15000;
  const ui = globalThis.VisorPopup;

  let button = null;
  let selected = ''; // V 버튼을 누르면 요약할 글

  function mount(css) {
    const root = ui.mount(css);
    if (button) return;
    button = ui.action('V', run);
    button.className = 'v';
    button.title = 'VISOR로 요약';
    button.setAttribute('aria-label', 'VISOR로 요약');
    button.addEventListener('mousedown', (e) => e.preventDefault()); // 선택이 풀리지 않게
    button.hidden = true;
    root.prepend(button);
    ui.onChange = () => {
      button.hidden = true;
      button.disabled = false;
    };
  }

  function run() {
    if (ui.busy) return;
    const { left, top } = button.getBoundingClientRect();
    const page = { text: selected, title: document.title, url: location.href };
    button.disabled = true;
    ui.summarize(() => page, { left, top });
  }

  // ── 글 선택 ──

  // 입력 중인 칸에서는 V 버튼을 띄우지 않는다.
  function isEditing(selection) {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    if (active?.matches('input, textarea, select') || active?.isContentEditable) return true;
    const at = selection.anchorNode;
    const parent = at instanceof Element ? at : at?.parentElement;
    return Boolean(parent?.isContentEditable || parent?.closest('input, textarea'));
  }

  function siteHosts() {
    const parents = [...(location.ancestorOrigins ?? [])].map((o) => o.replace(/^\w+:\/\//, '').replace(/:\d+$/, ''));
    return [location.hostname, ...parents].filter(Boolean);
  }

  function readSelection() {
    const selection = window.getSelection();
    const text = selection?.toString().trim() ?? '';
    return text.length >= MIN_TEXT && !isEditing(selection) ? text.slice(0, MAX_TEXT) : '';
  }

  document.addEventListener(
    'mouseup',
    (e) => {
      if (e.button !== 0 || ui.busy || ui.isOurs(e) || !chrome.runtime?.id) return;
      // 클릭으로 선택이 풀리는 것은 mouseup 뒤에 반영된다.
      setTimeout(async () => {
        const text = readSelection();
        if (!text) return;
        const res = await ui.send('prepare', { hosts: siteHosts() });
        if (!res?.ok || !res.data.show || ui.busy || readSelection() !== text) return;
        mount(res.data.css);
        selected = text;
        ui.place(button, e.clientX + 8, e.clientY + 8);
      });
    },
    true,
  );

  document.addEventListener('mousedown', (e) => button && !ui.busy && !ui.isOurs(e) && (button.hidden = true), true);
  document.addEventListener('scroll', () => button && !ui.busy && (button.hidden = true), { capture: true, passive: true });
}
