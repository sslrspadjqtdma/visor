// 새로 생긴 것: manifest 버전이 바뀐 뒤 처음 여는 새 탭에 카드 한 번(최대 3줄). 버전별 문구는 여기 NOTES에 적는다.
// 처음 설치한 경우(첫 실행 안내가 뜰 때)는 띄우지 않고 버전만 기억한다. [자세히]는 FEATURES.md를 연다.
import { get, update } from './storage.js';

const MAX_LINES = 3;

// 버전 → 줄. 이모지는 쓰지 않는다.
const NOTES = {
  '4.2.0': [
    '새 탭 카드 넘김: 빈 배경을 왼쪽 버튼으로 끌어 넘기고, 세로로 끌면 INBOX. 오른쪽 클릭은 크롬 기본 메뉴',
    '맨 위 구글 바: [Gmail][이미지][앱][계정]. 앱 패널은 연필로 즐겨찾기 편집',
    '계정 카드: 설정 > 기본 > 구글 계정 카드에서 사진·이름을 넣으면 크롬 로그인 이메일과 함께 보입니다',
  ],
  '4.1.0': [
    'INBOX: 새 탭에서 Alt+↓로 폰과 주고받은 것을 보고 골라서 이 PC에 저장',
    '미니 HUD 정리: TODAY·SUMMARY 먼저, [폰으로 보내기] 버튼 하나, 칸 접기 기억',
    'SUMMARY에 링크를 놓으면 본문 요약, 이미지를 놓으면 스캔. 드래그 도구는 모든 사이트에서',
  ],
  '4.0.0': [
    '드래그 버튼 줄 정리: 기본은 [V][복사][⋯], [넓히기]를 누를 때마다 문장 → 문단 → 전체',
    '알림함: 오른쪽 위 [알림]에서 지난 알림을 다시 열기, 입력칸 밖에서 ?를 누르면 단축키 안내',
    '영어를 드래그하면 바로 번역, VISOR로 복사한 글은 입력칸에서 Alt+Shift+V로 다시 넣기',
  ],
};

// show(card)는 이 화면에 카드를 띄운다(js/mail-view.js의 showCardHere).
export async function showWhatsNew(show) {
  if (document.hidden) {
    // 미리 그려 둔 새 탭이면 보일 때 띄운다
    return document.addEventListener('visibilitychange', () => showWhatsNew(show), { once: true });
  }
  const version = chrome.runtime.getManifest().version;
  let seen = '';
  await update('seenVersion', (old) => {
    seen = old;
    return version;
  });
  if (seen === version) return; // 이미 보여 줬다(다른 새 탭 포함)
  if (!seen && (await get('settings')).firstRun) return; // 처음 설치
  const lines = NOTES[version];
  if (!lines?.length) return;
  await show({
    key: 'whats-new',
    title: 'WHAT\'S NEW',
    time: `v${version}`,
    heading: '새로 생긴 것',
    lines: lines.slice(0, MAX_LINES),
    buttons: [{ label: '자세히', type: 'openFeatures', data: {} }],
    sticky: true,
  });
}
