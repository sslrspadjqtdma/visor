// F14 읽기 전 글 정리: 마크다운·이모지·URL을 빼고, 날짜·시각·금액·숫자·영어 약자를 한국어 발음으로 바꾼다.
// 소리를 내는 페이지(offscreen.html)에서만 쓴다.
globalThis.VisorSpeechText = (() => {
  // 영어 약자 발음. 대소문자를 구별한다. 설정에서 더하거나 바꿀 수 있다.
  const SAY = {
    AI: '에이아이', TTS: '티티에스', STT: '에스티티', PDF: '피디에프', API: '에이피아이', URL: '유알엘', HUD: '허드',
    RSS: '알에스에스', IT: '아이티', PC: '피씨', TV: '티비', CEO: '씨이오', CPU: '씨피유', GPU: '지피유', USB: '유에스비',
    SNS: '에스엔에스', QR: '큐알', OS: '오에스', UI: '유아이', UX: '유엑스', ID: '아이디', IP: '아이피', LLM: '엘엘엠',
    GPT: '지피티', ChatGPT: '챗지피티', Gemini: '제미나이', VISOR: '바이저', Vault: '볼트', YouTube: '유튜브',
    Gmail: '지메일', Google: '구글', Chrome: '크롬', Claude: '클로드', GitHub: '깃허브', HTML: '에이치티엠엘',
    CSS: '씨에스에스', JSON: '제이슨', MP3: '엠피쓰리', MP4: '엠피포', '3D': '쓰리디', '2D': '투디', '5G': '파이브지',
    '4K': '포케이', 'C#': '씨샵', 'C++': '씨플플', 'R&D': '알앤디', 'Q&A': '큐앤에이', FAQ: '에프에이큐', VIP: '브이아이피',
    GDP: '지디피', KBS: '케이비에스', MBC: '엠비씨', SBS: '에스비에스', USD: '달러', KRW: '원', EUR: '유로', JPY: '엔',
    CNY: '위안', GBP: '파운드', vs: '대',
  };

  const MONEY = { '₩': '원', '￦': '원', $: '달러', '€': '유로', '¥': '엔', '£': '파운드' };
  const UNITS = {
    '%p': '퍼센트포인트', '%': '퍼센트', '℃': '도', '°C': '도', '°': '도', km: '킬로미터', cm: '센티미터', mm: '밀리미터',
    'm²': '제곱미터', '㎡': '제곱미터', m: '미터', kg: '킬로그램', mg: '밀리그램', g: '그램', ml: '밀리리터', mL: '밀리리터',
    L: '리터', l: '리터', KB: '킬로바이트', MB: '메가바이트', GB: '기가바이트', TB: '테라바이트', Hz: '헤르츠', kWh: '킬로와트시',
  };

  // 하나·둘·셋으로 세는 말. 뒤에 다른 말이 붙어 뜻이 달라지는 것은 뺀다(3개월, 3달러).
  const COUNTERS =
    '시간|시(?![가-힣]*즈)|개(?!월|년|국|사|소|점|교)|명|번(?!\\s*(?:출구|문제|버스|홈|방|지|호|국도))|살|달(?!러)|가지|마리|' +
    '잔|권(?!역)|장(?!관)|편(?!의)|곳|건(?!물)|줄|통(?!신)|병(?!원)|벌|채(?!널)|배(?!럴)|군데|차례|사람|송이|그릇|켤레';
  const NATIVE_MAX = { 시간: 24, 시: 12, 살: 99 }; // 이보다 크면 한자어로 읽는다(사십팔 시간)
  const NATIVE_DEFAULT = 39;

  // ── 숫자 ──
  const DIGITS = '영일이삼사오육칠팔구';
  const ONES = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉'];
  const TENS = ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'];

  const spell = (digits, zero = '영') => [...digits].map((d) => (d === '0' ? zero : DIGITS[d])).join('');

  // 정수: 12000 → 만 이천
  function sino(digits) {
    if (/^0\d/.test(digits) || digits.length > 16) return spell(digits, '공');
    if (Number(digits) === 0) return '영';
    const parts = [];
    for (let end = digits.length, i = 0; end > 0; end -= 4, i++) {
      const group = digits.slice(Math.max(0, end - 4), end);
      let text = '';
      [...group].forEach((d, at) => {
        const place = ['', '십', '백', '천'][group.length - 1 - at];
        if (d !== '0') text += (d === '1' && place ? '' : DIGITS[d]) + place;
      });
      if (!text) continue;
      const lone = i === 1 && text === '일' && end - 4 <= 0; // 일만이 아니라 만
      parts.unshift((lone ? '' : text) + ['', '만', '억', '조'][i]);
    }
    return parts.join(' ');
  }

  // 쉼표·소수점이 있는 수: 1,234.5 → 천이백삼십사점오
  function number(text) {
    const [whole, fraction] = text.replace(/,/g, '').split('.');
    return sino(whole) + (fraction ? `점${spell(fraction)}` : '');
  }

  // 1~99: 세, 스무, 스물한
  const native = (n) => (n === 20 ? '스무' : TENS[Math.floor(n / 10)] + ONES[n % 10]);

  // ── 날짜·시각 ──
  const month = (n) => ({ 6: '유', 10: '시' })[n] ?? sino(String(Number(n)));
  const dayText = (m, d) => `${month(Number(m))}월 ${sino(String(Number(d)))}일`;
  const isDay = (m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31;

  function clock(half, h, m = 0, s = 0) {
    const hour = Number(h);
    const name = half || (hour % 24 < 12 ? '오전' : '오후');
    const rest = [[m, '분'], [s, '초']].filter(([n]) => Number(n)).map(([n, unit]) => ` ${sino(String(Number(n)))}${unit}`);
    return `${name} ${native(hour % 12 || 12)} 시${rest.join('')}`;
  }

  function dates(text) {
    return text
      .replace(/(?<![\d.])(\d{4})([-./])\s?(\d{1,2})\2\s?(\d{1,2})(?!\d)(?:\.(?=[ \t]*\S))?(?:T(?=\d))?/g, (all, y, _, m, d) =>
        isDay(m, d) ? `${sino(y)}년 ${dayText(m, d)} ` : all,
      )
      .replace(/(?<![\d/.])(\d{1,2})\/(\d{1,2})(?![\d/])(?=(\s*\([월화수목금토일]\)|\s*(?:까지|부터|마감|오전|오후|\d{1,2}:\d{2})|에)?)/g, (all, a, b, cue) => {
        const [m, d] = [Number(a), Number(b)];
        if (m < d && d <= 10 && !cue) return `${sino(String(d))}분의 ${sino(String(m))}`; // 1/2은 분수로 본다
        return isDay(m, d) ? dayText(m, d) : all;
      })
      .replace(/(?<!\d)(\d{1,2})월(?=\s|[^가-힣]|$|[에은는이을의말초중부까])/g, (all, m) => (isDay(m, 1) ? `${month(Number(m))}월` : all))
      .replace(/\s*\(([월화수목금토일])\)/g, ' $1요일');
  }

  const HALF = { am: '오전', pm: '오후' };
  function times(text) {
    return text
      .replace(/(?<![\d:.])(?:(오전|오후)\s*)?([01]?\d|2[0-4]):([0-5]\d)(?::([0-5]\d))?(?![\d:])(?:\s*(am|pm)\b)?/gi, (all, half, h, m, s, en) =>
        clock(half ?? HALF[en?.toLowerCase()], h, m, s),
      )
      .replace(/(?<![\d:.])(\d{1,2})\s*(am|pm)\b/gi, (all, h, en) => (h >= 1 && h <= 12 ? clock(HALF[en.toLowerCase()], h) : all))
      .replace(/(?:(오전|오후)\s*)?(?<![\d.,])(1[3-9]|2[0-4])시(?![간가-힣]*즈|간)/g, (all, half, h) => clock(half, h));
  }

  // ── 기호 정리 ──
  function clean(text) {
    return text
      .normalize('NFC')
      .replace(/\r\n?/g, '\n')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // 그림
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 링크
      .replace(/(?:https?:\/\/|www\.)[^\s<>"')\]]+|\b(?:[a-z\d-]+\.)+[a-z]{2,}\/[^\s<>"')\]]*/gi, (url) => url.match(/[.!?,]$/)?.[0] ?? '')
      .replace(/<\/?[a-z][^>\n]*>/gi, ' ') // HTML 태그
      .replace(/^```.*$/gm, '')
      .replace(/^[ \t|:*_-]*[-*_]{3,}[ \t|:*_-]*$/gm, '') // 가로줄, 표의 구분줄
      .replace(/^[ \t]*(?:>[ \t]*)+/gm, '')
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
      .replace(/^[ \t]*[-*+•][ \t]+(?:\[[ xX]\][ \t]*)?/gm, '')
      .replace(/^[ \t]*\|[ \t]*|[ \t]*\|[ \t]*$/gm, '')
      .replace(/[ \t]*\|[ \t]*/g, ', ')
      .replace(/[\d#*]\uFE0F?\u20E3/g, '') // 1️⃣
      .replace(/[→⇒➜➔]/g, ', ')
      .replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[\u2500-\u27BF\u200D\uFE0F※]/gu, '')
      .replace(/~~|[*`]/g, '')
      .replace(/(?<![A-Za-z])#/g, '')
      .replace(/_+/g, ' ')
      .replace(/\(\s*\)|\[\s*\]/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+(?=[.,!?])/g, '')
      .replace(/^[ \t]+|[ \t]+$/gm, '')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const longest = (words) => words.sort((a, b) => b.length - a.length).map(escape).join('|');

  // words: 설정에서 더한 발음 [{ word, say }]
  function pronounce(text, words) {
    const say = new Map([...Object.entries(SAY), ...words.map((w) => [w.word, w.say])]);
    const pattern = new RegExp(`(?<![A-Za-z\\d])(?:${longest([...say.keys()])})(?![A-Za-z])`, 'g');
    return text.replace(pattern, (word) => say.get(word));
  }

  const NUM = '\\d{1,3}(?:,\\d{3})+(?!\\d)(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
  const MONEY_RE = new RegExp(`(?:US)?([₩￦$€¥£])\\s?(${NUM})((?:\\s?[조억만천백])*)`, 'g');
  const UNIT_RE = new RegExp(`([-−](?=\\d))?(?<![\\d.,])(${NUM})\\s?(${longest(Object.keys(UNITS))})(?![A-Za-z])`, 'g');
  const COUNT_RE = new RegExp(`(?<![\\d.,A-Za-z])(?<!제\\s?)(\\d{1,2})\\s?(${COUNTERS})(번?째)?`, 'g');
  const RANGE_RE = new RegExp(`(?<![\\d.,])(${NUM})\\s*[~∼～]\\s*(${NUM})\\s?(${COUNTERS}|개월|월|일|년|분|초|원|${longest(Object.keys(UNITS))})(?![A-Za-z])`, 'g');
  const NUM_RE = new RegExp(NUM, 'g');

  function numbers(text) {
    return text
      .replace(MONEY_RE, (all, sign, n, scale) => `${n}${scale} ${MONEY[sign]}`)
      .replace(/km\/h\b/g, 'km')
      .replace(/m\/s\b/g, 'm')
      .replace(UNIT_RE, (all, minus, n, unit, at, whole) => {
        const text = `${number(n)} ${UNITS[unit]}`;
        if (!minus) return text;
        if (/\d/.test(whole[at - 1] ?? '')) return `에서 ${text}`; // 5-10%
        if (/[A-Za-z가-힣)]/.test(whole[at - 1] ?? '')) return ` ${text}`; // 빼기 기호가 아니라 이음표
        return `${UNITS[unit] === '도' ? '영하' : '마이너스'} ${text}`;
      })
      .replace(/번째/g, '번 째') // '번'까지 세는 말로 읽고 뒤에서 되돌린다
      .replace(COUNT_RE, (all, n, unit) => {
        const count = Number(n);
        if (count < 1 || /^0/.test(n) || count > (NATIVE_MAX[unit] ?? NATIVE_DEFAULT)) return all;
        return `${native(count)} ${unit}`;
      })
      .replace(/(^|[^가-힣])한 번 째/g, '$1첫 번째')
      .replace(/번 째/g, '번째')
      .replace(/(?<![\d.,])1(?=[만천백](?![가-힣]*들))/g, '')
      .replace(/(^|[\s(])[-−](?=\d)/gm, '$1마이너스 ')
      .replace(/(^|[\s(])\+(?=\d)/gm, '$1플러스 ')
      .replace(/(?<=\d)\s*\+\s*(?=\d)/g, ' 플러스 ')
      .replace(/(?<=[A-Za-z가-힣])-(?=\d)/g, ' ')
      .replace(/(?<=\d):(?=\d)/g, ' 대 ')
      .replace(/\d+(?:\.\d+){2,}/g, (v) => v.split('.').map(sino).join('점 ')) // 버전
      .replace(NUM_RE, number);
  }

  // korean이 아니면(영어 번역 읽기) 기호만 뺀다.
  function prepare(text, { korean = true, words = [] } = {}) {
    const plain = clean(text);
    if (!korean) return plain;
    let out = plain
      .replace(/(?<=\d)·(?=\d)/g, ' ') // 3·1절
      .replace(/(?<![\d-])(0\d{1,2})-(\d{3,4})-(\d{4})(?![\d-])/g, (all, ...n) => n.slice(0, 3).map((d) => spell(d, '공')).join(', '))
      .replace(RANGE_RE, (all, a, b, unit) => `${a}${unit}에서 ${b}${unit}`);
    out = out.replace(/(?<=[\d가-힣])\s*[~∼～]\s*(?=(?:오전|오후|[₩$])?\s*\d)/g, '\u0001'); // 날짜와 시각을 읽은 뒤 '에서'로 바꾼다
    out = times(dates(out)).replace(/\s*\u0001/g, '에서 ');
    out = out.replace(/^(\d{1,2})[.)][ \t]+(?!\d)/gm, (all, n) => `${sino(String(Number(n)))}번, `); // 번호 목록
    out = numbers(pronounce(out, words));
    return out
      .replace(/[~∼～]/g, '')
      .replace(/(?<=[가-힣])·(?=[가-힣A-Za-z])/g, ', ')
      .replace(/·/g, ' ')
      .replace(/\s=\s/g, ', ')
      .replace(/&/g, ' 앤 ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+(?=[.,!?\n])/g, '')
      .trim();
  }

  return { prepare };
})();
