// F46 폰→PC 명령: PC가 있어야 하는 명령(캡처·스캔·PDF·QR·지금 탭 요약·음소거·세션 저장·지금 페이지 가격 비교·탭 찾기/정리)을 문장에서 고른다.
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
};

const PAGE = /(?:지금|현재|이)\s*(?:보고\s*있는\s*|보는\s*|열린\s*)?(?:탭|페이지|화면|글|기사|사이트|창|상품)|이거|이것/;

// 위에서부터 먼저 맞는 것. "캡처해서 스캔해줘"는 scan, "이 페이지 PDF로 저장"은 session이 아니라 pdf.
const RULES = [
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

// → PC_COMMANDS의 이름 또는 ''
export function readPcCommand(text) {
  const t = String(text ?? '').trim();
  if (!t || /^https?:\/\//i.test(t)) return '';
  return RULES.find(([, test]) => test(t))?.[0] ?? '';
}
