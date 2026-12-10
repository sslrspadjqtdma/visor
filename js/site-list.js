// 내장 사이트 목록: 이름 → 공식 주소. F46 폰 "PC에 유튜브 띄워놔"에서 즐겨찾기·세션 북마크에 없을 때 쓴다.
// 크롬 API·화면을 쓰지 않아 Workers도 같이 쓴다(sites.js가 다시 내보낸다). 이름은 여러 개, 공백·대소문자는 보지 않는다.
export const SITES = [
  [['유튜브', 'youtube', '유투브'], 'https://www.youtube.com/'],
  [['네이버', 'naver'], 'https://www.naver.com/'],
  [['네이버 메일', '네이버메일'], 'https://mail.naver.com/'],
  [['네이버 지도', '네이버지도'], 'https://map.naver.com/'],
  [['다음', 'daum'], 'https://www.daum.net/'],
  [['구글', 'google'], 'https://www.google.com/'],
  [['지메일', 'gmail', '구글 메일'], 'https://mail.google.com/'],
  [['구글 드라이브', '드라이브', 'google drive'], 'https://drive.google.com/'],
  [['쿠팡', 'coupang'], 'https://www.coupang.com/'],
  [['G마켓', '지마켓', 'gmarket'], 'https://www.gmarket.co.kr/'],
  [['11번가', '십일번가', '11st'], 'https://www.11st.co.kr/'],
  [['옥션', 'auction'], 'https://www.auction.co.kr/'],
  [['SSG', 'SSG닷컴', '쓱'], 'https://www.ssg.com/'],
  [['무신사', 'musinsa'], 'https://www.musinsa.com/'],
  [['다나와', 'danawa'], 'https://www.danawa.com/'],
  [['당근', '당근마켓', 'daangn'], 'https://www.daangn.com/'],
  [['위키백과', '위키피디아', '위키', 'wikipedia'], 'https://ko.wikipedia.org/'],
  [['나무위키', 'namuwiki'], 'https://namu.wiki/'],
  [['깃허브', '깃헙', 'github'], 'https://github.com/'],
  [['노션', 'notion'], 'https://www.notion.so/'],
  [['넷플릭스', 'netflix'], 'https://www.netflix.com/'],
  [['인스타그램', '인스타', 'instagram'], 'https://www.instagram.com/'],
  [['페이스북', 'facebook'], 'https://www.facebook.com/'],
  [['엑스', '트위터', 'twitter', 'x'], 'https://x.com/'],
  [['챗GPT', '챗지피티', 'chatgpt'], 'https://chatgpt.com/'],
  [['클로드', 'claude'], 'https://claude.ai/'],
  [['제미나이', 'gemini'], 'https://gemini.google.com/'],
].map(([names, url]) => ({ names, url }));

const flat = (text) => String(text ?? '').toLowerCase().replace(/[\s·._-]+/g, '');

// 이름 → 주소. 없으면 ''
export function findSite(name) {
  const q = flat(name);
  if (!q) return '';
  return SITES.find((s) => s.names.some((n) => flat(n) === q))?.url ?? '';
}

// 내장 목록에 있는 사이트 주소인지(호스트가 같으면)
export function isKnownSite(href) {
  try {
    const host = new URL(href).hostname.replace(/^www\./, '');
    return SITES.some((s) => new URL(s.url).hostname.replace(/^www\./, '') === host);
  } catch {
    return false;
  }
}
