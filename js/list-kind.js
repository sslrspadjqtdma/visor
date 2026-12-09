// '저장한 단어 보여줘'처럼 저장 목록의 종류만 말한 문장인지 본다. 이런 문장은 Gemini를 부르지 않는다.
// 화면을 쓰지 않아 폰 명령에서도 쓴다.
const SAVED = '(?:저장(?:한|된|해\\s*(?:둔|놓은))|모아\\s*(?:둔|놓은))';
const BEFORE = `(?:(?:내|나의|${SAVED}|전체|모든)\\s*)*`;
const AFTER = '(?:들|장)?\\s*(?:목록|리스트)?\\s*[을를은는]?\\s*(?:(?:전체|전부|모두|다|좀)\\s*)*';
const show = (verbs) => `(?:${verbs})\\s*(?:줘|주세요|줄래|봐)?요?`;
const END = '\\s*[.!?~]*$';

const PATTERNS = {
  words: new RegExp(`^${BEFORE}단어${AFTER}${show('보여|찾아|열어')}${END}`),
  memo: new RegExp(`^${BEFORE}메모${AFTER}${show('보여|찾아|알려|열어')}${END}`),
  // '세션 열어줘'는 탭을 여는 말이고, '저장한'이 없는 '사이트 보여줘'는 목록이 아닐 수 있다.
  sessions: new RegExp(`^(?:${BEFORE}세션|(?:(?:내|나의|전체|모든)\\s*)*${SAVED}\\s*(?:(?:전체|모든)\\s*)*(?:링크|사이트|탭))${AFTER}${show('보여|찾아')}${END}`),
};

// '세션 목록', '저장한 메모'처럼 동사 없이 말한 것
const NAMES = {
  words: new RegExp(`^(?:${BEFORE}단어\\s*(?:목록|리스트)|${BEFORE}단어장|${SAVED}\\s*단어)${END}`),
  memo: new RegExp(`^(?:${BEFORE}메모\\s*(?:목록|리스트)|${BEFORE}메모장|${SAVED}\\s*메모)${END}`),
  sessions: new RegExp(`^(?:${BEFORE}세션\\s*(?:목록|리스트)|${SAVED}\\s*(?:세션|링크|사이트)(?:\\s*(?:목록|리스트))?)${END}`),
};

// → 'sessions' | 'words' | 'memo', 아니면 ''
export function listKind(sentence) {
  const text = sentence.trim();
  return Object.keys(PATTERNS).find((kind) => PATTERNS[kind].test(text) || NAMES[kind].test(text)) ?? '';
}
