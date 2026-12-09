// 홀로그램 효과(꾸밈 전용): 효과 세기, 새 탭 등장 연출, 패널 기울기, 빛 입자, 빈 게이지의 STANDBY. 떠 있는 창과 사이드 패널(.mini)은 기울기와 입자만 쓴다. 모양은 css/hud.css에 있다.
// 첫 화면부터 세기를 맞추려고 <head>에서 바로 실행한다(모듈이 아님).
(() => {
  const LEVELS = {
    off: { tilt: 0, dots: 0 },
    weak: { tilt: 2, dots: 14 },
    strong: { tilt: 3, dots: 28 },
  };
  const DEFAULT = 'strong';
  const CACHE = 'visor-holo'; // 저장소를 읽기 전에 쓸 값
  const BOOT_KEY = 'holoBootAt'; // 전체 연출을 마지막으로 튼 시각. 브라우저를 닫으면 지워진다(storage.session)
  const BOOT_DAY = 'visor-boot-day'; // 전체 연출을 마지막으로 튼 날. '하루 한 번'은 크롬을 다시 켜도 센다
  // 부팅 연출 설정. 첫 값이 기본값이다
  const BOOT_OPTIONS = {
    bootMode: ['first', 'always', 'short', 'off'],
    bootAgain: ['30', '10', '60', 'day'], // 분 또는 하루 한 번
    bootSpeed: ['normal', 'fast'],
  };
  const FAST = 0.6;
  const PREVIEW = '?boot=preview'; // 설정 화면의 [미리 보기]가 여는 새 탭
  const BOOT_MS = { full: 2400, slide: 400 };
  const FRAME_MS = 33; // 입자는 초당 30번만 그린다

  const MINI_DOTS = 0.5; // 좁은 화면에서는 입자를 줄인다

  const root = document.documentElement;
  // 페이지 위에 떠 있는 창. VISOR가 띄운 것인지 확인할 때까지 잠근다(sidepanel.js).
  if (window !== window.top) root.classList.add('float', 'locked');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const valid = (level) => (Object.hasOwn(LEVELS, level ?? '') ? level : DEFAULT);
  let refresh = () => {}; // 새 탭의 움직임을 지금 세기에 맞춘다

  // 부팅 연출 설정을 저장소를 읽기 전에도 쓸 수 있게 적어 둔다. 다음 새 탭부터 쓴다.
  const bootOption = (name, value) => (BOOT_OPTIONS[name].includes(value) ? value : BOOT_OPTIONS[name][0]);
  const cachedBoot = (name) => bootOption(name, localStorage.getItem(`visor-${name}`));

  function applyBoot(settings) {
    for (const name of Object.keys(BOOT_OPTIONS)) {
      const value = bootOption(name, settings[name]);
      localStorage.setItem(`visor-${name}`, value);
      const select = document.querySelector(`[data-boot-option=${name}]`);
      if (select) select.value = value;
    }
    const again = document.querySelector('[data-boot-option=bootAgain]');
    if (again) again.disabled = cachedBoot('bootMode') !== 'first';
  }

  function apply(value) {
    const level = valid(value);
    root.dataset.holo = level;
    localStorage.setItem(CACHE, level);
    for (const radio of document.querySelectorAll('[name=holo]')) radio.checked = radio.value === level;
    if (level === 'off') endBoot();
    refresh();
  }

  const current = () => (reduced.matches ? LEVELS.off : LEVELS[root.dataset.holo]);

  // ── 새 탭 등장 연출 ── <html data-boot>를 떼면 바로 다 켜진 화면이 된다.
  const preview = location.search === PREVIEW;
  let bootTimer;

  function endBoot() {
    clearTimeout(bootTimer);
    delete root.dataset.boot;
    removeEventListener('keydown', skipByKey, true);
    removeEventListener('pointerdown', skipByClick, true);
    document.removeEventListener('visibilitychange', endBoot);
  }

  // 키는 막지 않는다. 초점이 아무 데도 없으면 첫 글자부터 입력창에 들어가게 한다.
  function skipByKey(e) {
    endBoot();
    const typed = (e.key.length === 1 || e.key === 'Process') && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey;
    if (typed && document.activeElement === document.body) document.querySelector('#search-input').focus();
  }

  // 전체 연출 중에는 안 보이는 버튼(코어의 아침 브리핑 등)이 눌리지 않게, 건너뛰는 클릭만 버린다.
  function skipByClick(e) {
    const blind = root.dataset.boot !== 'slide' && !e.target.closest?.('.bar, dialog');
    endBoot();
    if (!blind) return;
    const drop = (event) => {
      event.preventDefault(); // 입력창의 초점도 그대로 둔다
      event.stopPropagation();
    };
    const stop = () => {
      removeEventListener('mousedown', drop, true);
      removeEventListener('click', drop, true);
    };
    addEventListener('mousedown', drop, true);
    addEventListener('click', drop, true);
    addEventListener('pointerup', () => setTimeout(stop), { capture: true, once: true });
    addEventListener('pointercancel', stop, { capture: true, once: true });
  }

  // 전체 연출을 틀 차례인지. 확인하지 못하면 짧은 연출을 튼다.
  async function pickBoot() {
    if (preview) return 'full';
    const mode = cachedBoot('bootMode');
    if (mode === 'short') return 'slide';
    try {
      const again = cachedBoot('bootAgain');
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
      if (mode === 'first') {
        const { [BOOT_KEY]: at } = await chrome.storage.session.get(BOOT_KEY);
        const played = again === 'day' ? localStorage.getItem(BOOT_DAY) === today : at && Date.now() - at < again * 60 * 1000;
        if (played) return 'slide';
      }
      localStorage.setItem(BOOT_DAY, today);
      await chrome.storage.session.set({ [BOOT_KEY]: Date.now() });
      return 'full';
    } catch {
      return 'slide';
    }
  }

  async function initBoot() {
    if (root.dataset.boot !== 'wait') return;
    addEventListener('keydown', skipByKey, true);
    addEventListener('pointerdown', skipByClick, true);
    if (document.hidden) await new Promise((done) => document.addEventListener('visibilitychange', done, { once: true }));
    document.addEventListener('visibilitychange', endBoot);
    const mode = await pickBoot();
    if (root.dataset.boot !== 'wait') return; // 그사이 건너뛰었다
    const speed = cachedBoot('bootSpeed') === 'fast' ? FAST : 1;
    root.style.setProperty('--boot-speed', speed);
    root.dataset.boot = mode;
    bootTimer = setTimeout(endBoot, BOOT_MS[mode] * speed + 100);
  }

  // ── 패널 기울기 ── 기울어진 모양이 아니라 원래 자리로 판단해, 가장자리에서 떨리지 않는다.
  function initTilt() {
    const panels = [...document.querySelectorAll(':is(.hud, .mini, .side) > .panel')];
    const flatten = () => panels.forEach((p) => (p.style.transform = ''));
    const typing = (p) => p.contains(document.activeElement) && document.activeElement.matches('input, textarea');

    document.addEventListener('pointermove', ({ clientX, clientY, pointerType, buttons }) => {
      const { tilt } = current();
      if (!tilt || pointerType !== 'mouse' || buttons) return flatten();
      for (const p of panels) {
        const x = (clientX + scrollX - p.offsetLeft) / p.offsetWidth;
        const y = (clientY + scrollY - p.offsetTop) / p.offsetHeight;
        const inside = x >= 0 && x <= 1 && y >= 0 && y <= 1 && !typing(p);
        p.style.transform = inside
          ? `perspective(1200px) rotateX(${((0.5 - y) * 2 * tilt).toFixed(2)}deg) rotateY(${((x - 0.5) * 2 * tilt).toFixed(2)}deg)`
          : '';
      }
    });
    root.addEventListener('pointerleave', flatten);
    document.addEventListener('focusin', flatten);
    return flatten;
  }

  // ── 빛 입자 ── 가려진 탭에서는 requestAnimationFrame이 멈춘다.
  function initDots() {
    const canvas = document.createElement('canvas');
    canvas.id = 'holo-dots';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.append(canvas);
    const ctx = canvas.getContext('2d');
    const rgb = getComputedStyle(root).getPropertyValue('--cyan-rgb').trim();
    const rand = (min, max) => min + Math.random() * (max - min);
    let dots = [];
    let frame = 0;
    let last = 0;

    const resize = () => {
      canvas.width = innerWidth;
      canvas.height = innerHeight;
    };
    const create = () => ({ x: Math.random(), y: Math.random(), r: rand(3, 8), vx: rand(-4, 4), vy: rand(-14, -5), phase: rand(0, 6.28) });

    function draw(now) {
      frame = requestAnimationFrame(draw);
      if (now - last < FRAME_MS) return;
      const dt = Math.min(now - last, 100) / 1000;
      last = now;
      const { width: w, height: h } = canvas;
      ctx.clearRect(0, 0, w, h);
      for (const d of dots) {
        d.x = (d.x + (d.vx * dt) / w + 1) % 1;
        d.y = (d.y + (d.vy * dt) / h + 1) % 1;
        const [x, y] = [d.x * w, d.y * h];
        const alpha = 0.45 + 0.3 * Math.sin(now / 1200 + d.phase);
        const glow = ctx.createRadialGradient(x, y, 0, x, y, d.r);
        glow.addColorStop(0, `rgb(${rgb} / ${alpha})`);
        glow.addColorStop(0.25, `rgb(${rgb} / ${alpha * 0.45})`);
        glow.addColorStop(1, `rgb(${rgb} / 0)`);
        ctx.fillStyle = glow;
        ctx.fillRect(x - d.r, y - d.r, d.r * 2, d.r * 2);
      }
    }

    resize();
    addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(frame);
      dots = Array.from({ length: current().dots * (document.body.classList.contains('mini') ? MINI_DOTS : 1) }, (_, i) => dots[i] ?? create());
      if (dots.length) frame = requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }

  // ── 빈 게이지 ── 완료율이 '–'이면 데이터가 없다는 뜻이다(js/vitals.js).
  function initStandby() {
    const rate = document.querySelector('#vital-rate');
    const check = () => rate.parentElement.classList.toggle('standby', rate.textContent.trim() === '–');
    new MutationObserver(check).observe(rate, { childList: true, characterData: true, subtree: true });
    check();
  }

  function initSetting(updateSettings) {
    let timer;
    const save = async (patch) => {
      await updateSettings(patch);
      const saved = document.querySelector('#saved');
      saved.hidden = false;
      clearTimeout(timer);
      timer = setTimeout(() => (saved.hidden = true), 1500);
    };
    for (const radio of document.querySelectorAll('[name=holo]')) {
      radio.addEventListener('change', () => {
        apply(radio.value);
        save({ holo: radio.value });
      });
    }
    for (const select of document.querySelectorAll('[data-boot-option]')) {
      select.addEventListener('change', () => {
        localStorage.setItem(`visor-${select.dataset.bootOption}`, select.value); // 저장을 기다리지 않고 미리 보기에 반영
        save({ [select.dataset.bootOption]: select.value });
      });
    }
    document.querySelector('#boot-preview')?.addEventListener('click', () => {
      const status = document.querySelector('#boot-status');
      status.textContent = reduced.matches
        ? 'Windows의 애니메이션 효과가 꺼져 있어 연출을 틀지 않아요.'
        : current().tilt
          ? ''
          : "홀로그램 효과가 '끔'이라 연출을 틀지 않아요.";
      status.hidden = !status.textContent;
      if (status.hidden) chrome.tabs.create({ url: `newtab.html${PREVIEW}` });
    });
  }

  root.dataset.holo = valid(localStorage.getItem(CACHE));

  if (current().tilt && (preview || cachedBoot('bootMode') !== 'off')) root.dataset.boot = 'wait'; // 연출을 고를 때까지 새 탭의 섹션을 숨긴다

  document.addEventListener('DOMContentLoaded', async () => {
    const isHud = Boolean(document.querySelector('.hud'));
    if (isHud) {
      initBoot();
      if (preview) history.replaceState(null, '', location.pathname); // 새로고침하면 다시 틀지 않는다
      initStandby();
    } else endBoot();
    if (isHud || document.body.classList.contains('mini')) {
      const flatten = initTilt();
      const syncDots = initDots();
      refresh = () => {
        flatten();
        syncDots();
      };
      refresh();
    }
    reduced.addEventListener('change', () => {
      if (reduced.matches) endBoot();
      refresh();
    });

    const { get, onChange, updateSettings } = await import('./storage.js');
    initSetting(updateSettings);
    const sync = (settings) => {
      applyBoot(settings);
      apply(settings.holo);
    };
    onChange('settings', sync);
    sync(await get('settings'));
  });
})();
