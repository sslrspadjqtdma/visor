// AI 이용 금지 사이트 판별: ① 내장 차단 목록 ② 페이지 meta ③ /.well-known/tdmrep.json ④ 뉴스 기사 표시 ⑤ 저작권 문구 ⑥ 유튜브 뉴스 채널과 영상 설명(F31)
// 콘텐츠 스크립트·새 탭·서비스 워커가 함께 쓰므로 모듈이 아닌 일반 스크립트다. ③의 결과 저장은 background.js가 한다.
globalThis.VisorGuard ??= (() => {
  const MESSAGE = '이 사이트는 AI 이용을 허용하지 않아 요약하지 않아요';
  const TIMEOUT_MS = 3000;
  const MAX_RULES = 200;

  // ① 뉴스 제외 원칙에 따라 막는 포털 뉴스와 언론사. 하위 도메인도 막는다.
  const NEWS = [
    'news.naver.com', 'v.daum.net', 'news.daum.net',
    'yna.co.kr', 'ytn.co.kr', 'kbs.co.kr', 'imbc.com', 'sbs.co.kr',
    'chosun.com', 'joongang.co.kr', 'donga.com', 'hani.co.kr', 'khan.co.kr', 'hankookilbo.com',
    'mk.co.kr', 'hankyung.com', 'sedaily.com',
    'nytimes.com', 'wsj.com', 'reuters.com', 'apnews.com', 'bbc.com', 'bbc.co.uk', 'theguardian.com', 'cnn.com', 'bloomberg.com',
  ];

  // ① 그 밖의 사이트는 약관 확인한 도메인만, 확인 날짜 함께.
  // 예: { domain: 'example.com', checked: '2026-12-08' }
  const BLOCKED = [{ domain: 'namu.wiki', checked: '2026-12-09' }];

  const DOMAINS = [...NEWS, ...BLOCKED.map(({ domain }) => domain)];

  // 아래 함수들은 막는 이유를 돌려준다. 막지 않으면 ''.
  function listReason(host) {
    const found = DOMAINS.find((domain) => host === domain || host.endsWith(`.${domain}`));
    return found ? `① 내장 차단 목록 (${found})` : '';
  }

  // 페이지 안에서 알 수 있는 ②④⑤
  function pageReason(doc) {
    return metaReason(doc) || newsReason(doc) || noticeReason(doc);
  }

  // ② robots의 noai·noimageai, tdm-reservation의 1
  function metaReason(doc) {
    for (const meta of doc.querySelectorAll('meta[name][content]')) {
      const name = meta.getAttribute('name').trim().toLowerCase();
      const values = meta.getAttribute('content').toLowerCase().split(/[\s,]+/);
      const found = name === 'robots' ? values.find((v) => v === 'noai' || v === 'noimageai') : name === 'tdm-reservation' && values.includes('1') && '1';
      if (found) return `② 페이지 meta (${name}: ${found})`;
    }
    return '';
  }

  // ④ JSON-LD의 @type이 NewsArticle, ReportageNewsArticle 등. 페이지가 언급만 한 기사는 보지 않는다.
  function newsType(data) {
    if (Array.isArray(data)) return data.map(newsType).find(Boolean) ?? '';
    if (!data || typeof data !== 'object') return '';
    const type = [data['@type']].flat().find((t) => typeof t === 'string' && t.endsWith('NewsArticle'));
    return type ?? newsType([data['@graph'], data.mainEntity].flat());
  }

  function newsReason(doc) {
    for (const { textContent } of doc.querySelectorAll('script[type="application/ld+json" i]')) {
      let type;
      try {
        type = newsType(JSON.parse(textContent));
      } catch {
        type = textContent.match(/"@type"\s*:\s*(?:\[[^\]]*)?"([^"]*NewsArticle)"/)?.[1]; // 문법이 틀린 JSON
      }
      if (type) return `④ 뉴스 기사 표시 (${type})`;
    }
    return '';
  }

  // ⑤ '무단 전재, 재배포, AI 학습 및 활용 금지' 같은 줄
  const OWNER = /저작권자|무단\s*전재/;
  const isNotice = (line) => OWNER.test(line) && /(?<![A-Za-z])AI(?![A-Za-z])/.test(line) && /금지|금합|금함/.test(line);

  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'TEXTAREA']);
  const INLINE = new Set(['A', 'ABBR', 'B', 'EM', 'FONT', 'I', 'MARK', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U']);

  // 화면에 보이는 줄에 가깝게, 문단이나 <br>마다 나눈 글
  function textOf(node) {
    if (node.nodeType === 3) return node.data.replace(/\s+/g, ' ');
    if (node.nodeType !== 1 || SKIP.has(node.tagName)) return '';
    const text = [...node.childNodes].map(textOf).join('');
    return INLINE.has(node.tagName) ? text : `\n${text}\n`;
  }

  function noticeReason({ body }) {
    if (!body || !OWNER.test(body.textContent)) return ''; // 대부분의 페이지는 여기서 끝난다
    const line = textOf(body).split('\n').find(isNotice);
    return line ? `⑤ 저작권 문구 (${line.trim().slice(0, 80)})` : '';
  }

  // ⑥ 방송사·통신사·신문사의 유튜브 뉴스 채널. 띄어쓰기·기호·대소문자는 보지 않는다.
  const CHANNELS = [
    'YTN', 'KBS News', 'KBS 뉴스', 'KBS시사', 'MBCNEWS', 'MBC 뉴스', '엠빅뉴스', 'SBS 뉴스', 'SBS News', 'SBS Biz 뉴스', '스브스뉴스', '스브스뉴스 SUBUSUNEWS', '비디오머그', '비디오머그 VIDEOMUG',
    'JTBC News', 'JTBC 뉴스', '채널A News', '채널A 뉴스', '뉴스TVCHOSUN', 'TV조선 뉴스', 'MBN News', 'MBN 뉴스', 'EBS 뉴스', 'OBS 뉴스', '크랩 KLAB', '14F 일사에프', '노컷뉴스', 'CBS 김현정의 뉴스쇼',
    '연합뉴스', '연합뉴스 Yonhapnews', '연합뉴스TV', '연합뉴스경제TV', '뉴시스', '뉴시스 NEWSIS', '뉴스1', '뉴스1 NEWS1', '뉴스1TV', '뉴스타파', '뉴스타파 Newstapa', '뉴스핌', '뉴스핌TV',
    '조선일보', '조선일보 chosunilbo', '중앙일보', '동아일보', '동아일보 THE DONG-A ILBO', '한겨레', '한겨레TV', '한겨레 HANI', '경향신문', '한국일보', '한국일보 Hankookilbo', '서울신문', '세계일보', '국민일보', '문화일보', '매일신문', '부산일보',
    '매일경제', '매일경제TV', '한국경제', '한국경제신문', '한국경제TV', '한국경제TV뉴스', '서울경제', '서울경제TV', '머니투데이', '머니투데이방송 MTN', '이데일리', '이데일리TV', '아시아경제', '오마이뉴스', '오마이TV', '프레시안', '시사IN', '아리랑뉴스', 'Arirang News',
    'CNN', 'CNN International', 'BBC', 'BBC News', 'BBC News 코리아', 'Reuters', 'AFP News Agency', 'Associated Press', 'AP Archive', 'Bloomberg', 'Bloomberg News', 'Bloomberg Television', 'Bloomberg Originals', 'CNBC', 'CNBC Television', 'CNBC International', 'MSNBC', 'Fox News', 'NBC News', 'CBS News', 'ABC News', 'PBS NewsHour', 'Sky News', 'Al Jazeera English', 'DW News', 'FRANCE 24 English', 'euronews',
    'The New York Times', 'The Wall Street Journal', 'Washington Post', 'The Guardian', 'Guardian News', 'Financial Times', 'The Economist', 'NHK WORLD-JAPAN', 'ANNnewsCH', 'TBS NEWS DIG Powered by JNN', '日テレNEWS', 'FNNプライムオンライン', 'CCTV中文', 'CGTN', 'VOA 한국어', 'VOA News', 'RFA 자유아시아방송',
  ];
  const channelName = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const channels = new Set(CHANNELS.map(channelName));
  // 목록에 없어도 방송사·통신사 이름과 '뉴스'가 함께 있는 채널: 'SBS 8뉴스', 'JTBC NEWS 라이브', 'BBC News 日本語'
  const NEWS_CHANNEL = /^(kbs|mbc|sbs|jtbc|ytn|mbn|tv조선|tvchosun|채널a|channela|ebs|obs|tbs|cbs|연합|yonhap|knn|tbc|kbc|jtv|ubc|cjb|g1|jibs|bbc|cnn|nbc|abc|fox|sky|itv|pbs|reuters|bloomberg|nhk|arirang).*(news|뉴스)/;
  const isNewsChannel = (name) => channels.has(channelName(name)) || NEWS_CHANNEL.test(channelName(name));

  // 영상 설명의 'AI 학습 이용 금지', 'No AI training' 같은 줄. 설명에는 저작권자를 따로 적지 않는 일이 많다.
  const isVideoNotice = (line) =>
    isNotice(line) ||
    (/(?<![A-Za-z])AI(?![A-Za-z])|인공지능/i.test(line) &&
      ((/학습|활용|이용|사용|수집|데이터|요약/.test(line) && /금지|금합|금함|불허|불가(?!피|능|결)|허용하지/.test(line)) ||
        (/train|data ?mining|scrap|machine learning|summar/i.test(line) && /prohibit|forbid|forbidden|not (be )?(permitted|allowed|used?)|do not|don't|\bno\b/i.test(line))));

  function videoReason(names, description) {
    const channel = names.find(isNewsChannel);
    if (channel) return `⑥ 유튜브 뉴스 채널 (${channel})`;
    const line = description.split('\n').find(isVideoNotice);
    return line ? `⑥ 영상 설명 (${line.trim().slice(0, 80)})` : '';
  }

  const log = (reason) => console.info(`[VISOR] 요약 차단: ${reason}`);

  // ③ tdmrep.json의 규칙 [{ path, reserved }]. 파일이 없으면 []. 연결하지 못하면 오류를 던진다.
  async function fetchRules(origin) {
    const res = await fetch(`${origin}/.well-known/tdmrep.json`, { credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status >= 500) throw new Error(`tdmrep.json ${res.status}`);
    if (!res.ok) return [];
    let data;
    try {
      data = JSON.parse(await res.text());
    } catch (e) {
      if (e instanceof SyntaxError) return []; // 없는 주소에 안내 페이지를 주는 사이트
      throw e;
    }
    return (Array.isArray(data) ? data : [data])
      .filter((rule) => typeof rule?.location === 'string')
      .slice(0, MAX_RULES)
      .map((rule) => ({ path: rule.location, reserved: Number(rule['tdm-reservation']) === 1 }));
  }

  // robots.txt처럼 앞부분이 같으면 맞는다. *는 아무 글자, 끝의 $는 주소의 끝.
  function matches(pattern, path) {
    const toEnd = pattern.endsWith('$');
    const [first, ...rest] = (toEnd ? pattern.slice(0, -1) : pattern).split('*');
    if (!path.startsWith(first)) return false;
    let at = first.length;
    const last = toEnd ? rest.pop() : undefined;
    for (const part of rest) {
      const found = path.indexOf(part, at);
      if (found < 0) return false;
      at = found + part.length;
    }
    if (!toEnd) return true;
    return last === undefined ? at === path.length : path.length - last.length >= at && path.endsWith(last);
  }

  // 먼저 나온 규칙을 따른다.
  function isReserved(rules, url) {
    const { pathname, search } = new URL(url);
    return rules.find(({ path }) => matches(path, pathname + search))?.reserved ?? false;
  }

  return { MESSAGE, listReason, pageReason, videoReason, fetchRules, isReserved, log };
})();
