// chrome.storage.local 래퍼. 모든 화면은 이 파일을 통해서만 데이터를 읽고 쓴다.

const DEFAULTS = {
  schedules: [],
  rhythmRuns: {}, // 하루 리듬을 마지막으로 실행한 시각(ms) { brief, plan, close }
  scheduleAlerts: { pending: [], missed: [] }, // 일정 알림(F9): 울릴 것 [{ id, kind, at, start }]과 놓친 것 [{ id, start }]
  reminders: [], // 맞춘 알림 [{ id, title, at: 울릴 시각(ms) }]
  expenses: [], // 지출 [{ id, title, amount(원), date(YYYY-MM-DD) }]. Workers 연동 중이면 /sync로 D1 expenses와 주고받는다(js/workers-sync.js, 폰 봇과 같은 목록)
  shortcuts: [],
  vault: [],
  changelog: [], // 변경 로그. 덧붙이기만 한다
  vitals: { gemini: null, calls: {}, rates: {} }, // 시스템 바이탈: Gemini 상태, 날짜별 AI 호출 수·할 일 완료율
  feedCache: { feeds: {}, note: null }, // 최근에 받은 RSS { 주소: { at, items } }와 AI 정리
  sessionFolder: '', // 세션을 담는 북마크 폴더의 ID(F25)
  sessionColors: {}, // 세션을 열 때 쓰는 탭 그룹 색(F25) { 북마크 폴더 ID: 색 }
  sessionsMoved: false, // 예전 세션을 북마크로 옮겼는지
  sessions: [], // 북마크로 옮기기 전의 탭 세션. 더 쓰지 않는다 [{ name, at: 저장 시각(ms), tabs: [{ title, url }] }]
  prices: [], // 가격 기록(F30). 최근에 본 상품 200개. 모양은 price.js
  priceCategories: [], // 상품마다 직접 고른 카테고리(F30) [{ url, category }] 최근 200개
  priceQueries: [], // 상품마다 AI가 정한 검색어·카테고리(F30) [{ url, query, category }] 최근 200개
  videos: [], // 요약한 유튜브 영상(F31) [{ id, title, channels, lines, keywords, scenes, at }] 최근 100개
  sessionsOpen: false, // 떠 있는 창의 SESSIONS를 펼쳤는지(F25)
  todayOpen: true, // 미니 HUD의 TODAY를 펼쳤는지
  closedOpen: false, // 미니 HUD의 최근 닫은 탭·창을 펼쳤는지
  floatBox: null, // 떠 있는 창(F19)의 자리와 크기 { left, top, width, height }
  fx: null, // 최근에 받은 환율 { at, date, rates }
  wikiCache: {}, // 하루 동안 다시 쓰는 위키백과 답(F33) { 질문: { at, lines, title, url } }
  scanCache: [], // 스캔 결과(F36) [{ hash: dHash 16진수, url, result, at }] 최근 100개·7일. 그림은 저장하지 않는다. 백업하지 않는다
  scanWikiCache: {}, // 스캔 카드의 위키백과 문서(F36) { "이름|영어 이름": { at, page: { title, url, extract } } } 100개·7일
  weather: null, // 최근에 받은 날씨 { city, at, data }
  seenVersion: '', // 새로 생긴 것 카드(js/whats-new.js)를 보여 준 manifest 버전
  alertInbox: [], // 알림함: 최근 알림 카드 30개 [{ id: 카드 key, at, read, card }]. 백업하지 않는다
  accountPhoto: '', // 구글 바 계정 카드 사진(data URL, 128px). 이 PC에만 두고 백업하지 않는다
  clipHistory: [], // VISOR [복사]·결과 카드 복사 최근 5개 [{ text, at }]. 같은 글은 맨 위로. 백업하지 않는다
  // F41 Workers 동기화. since: 마지막으로 받은 Workers 시각(ms, 처음 -1). known: 올렸거나 받은 항목의 모양 { 's:id'|'m:id': JSON }.
  // pending: 아직 올리지 못한 변경 { 키: { id, ..., deleted, updatedAt } }. 백업하지 않는다
  workersSync: { since: -1, known: {}, pending: {}, at: 0, error: '', inboxDone: [], queueDone: [] }, // inboxDone·queueDone: 처리했지만 Workers에 아직 알리지 않은 폰 사진·파일(F44·F45)·PC 작업(F46) id
  settings: {
    firstRun: false, // 새 탭에 첫 실행 안내를 띄울지. 처음 설치하거나 [안내 다시 보기]를 누르면 켠다
    geminiKey: '',
    callLimit: 0, // 하루 무료 호출 한도. 0이면 모름
    callWarn: 0, // 경고할 호출 수. 0이면 한도의 80%
    callName: '보스',
    syncKeys: false, // 키를 다른 PC와 동기화
    weatherKey: '', // OpenWeatherMap API 키
    city: 'Seoul', // 날씨를 볼 도시
    feeds: [], // RSS 구독 [{ name, type: 'youtube' | 'blog' | 'site', url, keywords, aiSummary }]
    lastMode: 'GOOGLE', // 'GOOGLE' | 'AI'
    videoMinutes: 0, // 이보다 긴(분) 유튜브 영상은 요약하기 전에 물어본다(F31). 0이면 30분
    openIn: 'current', // 'current' | 'new'
    googleApps: null, // 구글 바 앱 패널 '내 즐겨찾기' [{ id, name, url }]. null이면 기본 목록(google-bar.js)
    accountName: '', // 구글 바 계정 카드에 보일 이름. 사진은 accountPhoto(이 PC에만, 백업 안 함)
    blockedSites: [], // V 버튼을 끄는 사이트(호스트 이름)
    clipPaste: true, // 복사 기록·붙여넣기 칩·Alt+Shift+V 목록
    quickOffSites: [], // 바로 번역을 끈 사이트(호스트 이름). 카드의 [이 사이트에서 끄기]로 넣고 설정에서 지운다
    quickTranslate: true, // 영어를 드래그하면 0.4초 뒤 바로 번역 카드(단어 뜻·문장 번역)
    shops: null, // 가격 비교 쇼핑몰(F30) [{ id, name, url, on, tags }]. null이면 기본 목록(shops.js)
    words: [], // 단어장 [{ word, meaning, pos, source, saved }]
    aiGuardCache: {}, // 사이트별 tdmrep.json { 주소: { at, rules } }. 7일 동안 쓴다
    trustedSites: [], // 한 번 확인하고 연 사이트(호스트 이름)
    autoRead: true, // AI 명령 결과를 바로 읽는다
    voiceName: '', // 읽어 줄 목소리. ''이면 자동
    speechRate: 1.05, // 읽는 속도
    speechPitch: 1, // 목소리 높낮이
    speechWords: [], // 발음 사전에 더한 말 [{ word, say }]
    // 폰 연동. owner는 연결한 사람 이름, lastBrief는 아침 브리핑을 보낸 날짜
    telegram: {
      token: '',
      bot: '',
      chatId: '',
      owner: '',
      error: '',
      alerts: true, // 일정 알림과 리마인더를 폰으로도 보낸다
      morningBrief: false,
      weekly: false, // 주간 리포트를 폰으로 보낸다
      askSend: true, // 요약·번역·스캔·가격·답변 결과 카드 아래에 "폰으로 보낼까요?"를 묻는다. 끄면 작은 [폰으로] 버튼만
      lastBrief: '',
      lastUpdateId: 0,
      lastUpdateAt: 0,
      workers: false, // F41 Workers 연동. 켜면 텔레그램 받기(getUpdates)·폰 일정 알림·폰 아침 브리핑은 Workers가 맡는다
    },
    // 새 메일 알림. 방해 금지 시간은 둘 다 적었을 때만 쓴다
    mail: { enabled: false, speak: false, quietFrom: '', quietTo: '' },
    scheduleAlert: { enabled: true, minutes: 10, speak: true }, // 일정 알림(F9). minutes는 미리 알림(분), 0이면 없음
    downloadAlert: true, // 다운로드가 끝나면 알린다
    rhythm: { brief: '07:00', plan: '09:00', close: '19:00', weekly: '19:00' }, // weekly는 일요일에만
    lastWeekly: '', // 주간 리포트를 자동으로 만든 날짜
    // F41 Workers 주소와 API_TOKEN. 이 컴퓨터에만 둔다(백업·키 동기화·깃허브 제외)
    workersUrl: '',
    workersToken: '',
    pcName: '', // F46 이 PC 이름(예: 집PC, 노트북). 폰에서 "노트북에 띄워놔"처럼 고른다
    pcId: '', // F46 Workers에 등록하는 무작위 id. 처음 동기화할 때 만든다(백업하지 않는다)
  },
};

// 예전 구독의 분야(영상·개발·뉴스·공공)를 종류로 바꾼다.
function withType({ category, ...feed }) {
  if (feed.type) return feed;
  const isYoutube = /^https?:\/\/([\w-]+\.)*youtube\.com\//i.test(feed.url);
  return { ...feed, type: isYoutube ? 'youtube' : category === 'dev' ? 'blog' : 'site' };
}

// 저장된 값에 없는 항목은 기본값으로 채운다.
function withDefaults(key, value) {
  const base = structuredClone(DEFAULTS[key]);
  if (value === undefined) return base;
  if (key === 'vitals' || key === 'feedCache') return { ...base, ...value };
  if (key !== 'settings') return value;
  return {
    ...base,
    ...value,
    feeds: (value.feeds ?? base.feeds).map(withType),
    rhythm: { ...base.rhythm, ...value.rhythm },
    telegram: { ...base.telegram, ...value.telegram },
    mail: { ...base.mail, ...value.mail },
    scheduleAlert: { ...base.scheduleAlert, ...value.scheduleAlert },
  };
}

export async function get(key) {
  const data = await chrome.storage.local.get(key);
  return withDefaults(key, data[key]);
}

// 읽고 → 고치고 → 쓰기. 탭 여러 개가 동시에 저장해도 덮어쓰지 않도록 잠근다.
export function update(key, change) {
  return navigator.locks.request(`visor:${key}`, async () => {
    const next = change(await get(key));
    await chrome.storage.local.set({ [key]: next });
    return next;
  });
}

// 여러 값을 한 번에 바꾼다. 저장하지 못하면 하나도 바뀌지 않는다. changes: { 이름: 고치는 함수 }
export async function updateAll(changes) {
  const keys = Object.keys(changes);
  const locked = (i) =>
    i < keys.length
      ? navigator.locks.request(`visor:${keys[i]}`, () => locked(i + 1))
      : Promise.all(keys.map(async (key) => [key, changes[key](await get(key))])).then((entries) =>
          chrome.storage.local.set(Object.fromEntries(entries)),
        );
  await locked(0);
}

export function updateSettings(patch) {
  return update('settings', (s) => ({ ...s, ...patch }));
}

// 다른 탭·설정 화면에서 바뀐 내용도 바로 받는다. callback(새 값, 이전 값)
export function onChange(key, callback) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[key]) {
      callback(withDefaults(key, changes[key].newValue), withDefaults(key, changes[key].oldValue));
    }
  });
}
