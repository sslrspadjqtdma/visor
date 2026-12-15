// F46 폰→PC 명령: PC가 있어야 하는 명령(캡처·스캔·PDF·QR·지금 탭 요약·음소거·세션 저장·지금 페이지 가격 비교·탭 찾기/정리,
// 보던 페이지 보내기·음악 멈춤/다시 재생·탭 목록·세션 열기·PC 상태·다운로드 완료 알림)을 문장에서 고른다.
// Workers(visor-worker/src/queue.js)와 확장프로그램(js/pc-run.js)이 함께 쓴다. 화면을 쓰지 않는다.
// instant: 지금 화면이 있어야 하는 명령. PC가 /live로 연결돼 있지 않으면 대기열에 넣지 않고 바로 거절한다.
export const PC_COMMANDS = {
  scan: { phrase: '화면을 스캔해 보낼게요', instant: true },
  capture: { phrase: '화면을 캡처해 보낼게요', instant: true },
  pdf: { phrase: '지금 페이지를 PDF로 만들어 보낼게요', instant: false },
  qr: { phrase: '지금 탭 주소를 QR로 만들어 보낼게요', instant: false },
  price: { phrase: '지금 페이지 가격을 비교해 보낼게요', instant: false },
  summary: { phrase: '지금 탭을 요약해 보낼게요', instant: false },
  session: { phrase: '지금 탭을 세션에 저장할게요', instant: false },
  mute: { phrase: '탭 소리를 바꿀게요', instant: false },
  tabs: { phrase: '탭을 찾아 정리할게요', instant: false },
  // 봇 명령: PC가 꺼져 있으면 대기시키지 않고 바로 알린다
  status: { phrase: 'PC 상태를 확인해 보낼게요', instant: true },
  dlwatch: { phrase: '다운로드가 끝나면 알려 드릴게요', instant: true },
  tablist: { phrase: '열린 탭 목록을 보낼게요', instant: true },
  page: { phrase: '보던 페이지 링크를 보낼게요', instant: true },
  media: { phrase: (t) => (/멈춰|멈추|멈춤|정지|스톱/.test(t) ? '소리 나는 탭을 멈출게요' : '멈춘 탭을 다시 틀게요'), instant: true },
  sessionOpen: { phrase: (t) => `${sessionName(t) ? `'${sessionName(t)}' ` : ''}세션을 열게요`, instant: true },
  // 봇이 Workers에서 못 하는 CMD 명령(지출·AI 한도·저장 목록·방문 기록 등)을 PC의 AI CMD와 같은 처리로(js/pc-run.js hud). 문장으로 고르지 않는다
  hud: { phrase: '처리해서 결과를 보낼게요', instant: false },
};

const PAGE = /(?:지금|현재|이)\s*(?:보고\s*있는\s*|보는\s*|열린\s*)?(?:탭|페이지|화면|글|기사|사이트|창|상품)|이거|이것/;

// "이 상품 스캔해서 컴퓨터에 판매링크 띄워줘": 결과(판매 링크)를 PC 화면에 띄워 달라는 말. 폰에는 요약만 보낸다.
export const TO_PC = /(?:컴퓨터|pc|피시|노트북|데스크톱|데스크탑)\s*(?:에|에서|로|화면에)?\s*(?:\S+\s*){0,3}?(?:띄워|열어|보여)/i;

// 위에서부터 먼저 맞는 것. "캡처해서 스캔해줘"는 scan, "이 페이지 PDF로 저장"은 session이 아니라 pdf.
const RULES = [
  ['status', (t) => /(?:pc|컴퓨터|노트북|데스크톱|데스크탑)\s*(?:의\s*)?상태|(?:pc|컴퓨터)\s*(?:켜져|살아)\s*있/i.test(t)],
  ['dlwatch', (t) => /다운로드|다운|내려받/.test(t) && /끝나면|완료되면|다\s*받으면|끝나거든|되면\s*알려/.test(t)],
  ['tablist', (t) => /탭\s*(?:목록|리스트)|열린\s*탭\s*(?:뭐|보여|알려|목록)|탭\s*(?:뭐|뭐가)\s*열려|탭\s*몇\s*개/.test(t)],
  // "PC에서 보던 거 보내줘"·"지금 보고 있는 탭 링크"·"현재 탭 링크"·"보고 있는 거 링크": 맨 앞 창의 지금 탭 제목·주소
  ['page', (t) => (/보던|보고\s*있던|보고\s*있는|보는\s*(?:거|것)/.test(t) || /(?:지금|현재)\s*(?:열린\s*|켜진\s*)?(?:탭|페이지|창|사이트)/.test(t)) && /보내|공유|링크|주소|url|알려/i.test(t) && !/요약|스캔|캡처|pdf|qr|큐알|닫|가격|최저가|세션/i.test(t)],
  ['media', (t) => (/음악|노래|영상|동영상|재생|소리|유튜브/.test(t) && /멈춰|멈추|멈춤|정지|스톱|일시\s*정지/.test(t)) || /(?:음악|노래|영상|동영상)?\s*(?:다시|이어서?|계속)\s*(?:틀|재생|켜)/.test(t)],
  ['sessionOpen', (t) => /세션/.test(t) && /열어|띄워|복원|불러/.test(t) && !/저장|넣어|추가|담아/.test(t)],
  ['scan', (t) => /스캔/.test(t)],
  ['capture', (t) => /캡처|캡쳐|스샷|스크린\s*샷|스크린샷|화면\s*(?:좀\s*)?찍/.test(t)],
  ['pdf', (t) => /pdf|피디에프/i.test(t)],
  ['qr', (t) => /qr|큐알/i.test(t)],
  ['price', (t) => /가격\s*비교|최저가|가격\s*(?:좀\s*)?(?:비교|알아봐|찾아)/.test(t)],
  ['summary', (t) => /요약/.test(t) && PAGE.test(t) && !/일정|메모|하루|주간|오늘/.test(t)],
  ['session', (t) => /세션/.test(t) && /저장|넣어|추가|담아/.test(t)],
  ['mute', (t) => /음소거|소리\s*(?:좀\s*)?(?:꺼|끄|켜|줄)|조용히\s*(?:해|시켜)/.test(t)],
  ['tabs', (t) => /탭/.test(t) && /찾아|어디|정리|중복|겹친|오래|안\s*본|안\s*쓴/.test(t)],
];

// "과제 세션 열어줘" → '과제'. 이름이 없으면 ''
export function sessionName(text) {
  const name = String(text ?? '').match(/['"‘“]?([^\s'"‘’“”]{1,40})['"’”]?\s*세션/)?.[1] ?? '';
  return /^(?:지금|이|현재|그|새|내|저장한|PC|pc)$/.test(name) ? '' : name;
}

// 답장 문구: 문장에 따라 다르면 함수
export const pcPhrase = (kind, text) => {
  const { phrase } = PC_COMMANDS[kind];
  return typeof phrase === 'function' ? phrase(text) : phrase;
};

// → PC_COMMANDS의 이름 또는 ''
export function readPcCommand(text) {
  const t = String(text ?? '').trim();
  if (!t || /^https?:\/\//i.test(t)) return '';
  return RULES.find(([, test]) => test(t))?.[0] ?? '';
}
