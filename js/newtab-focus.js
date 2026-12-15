// 새 탭 자동 포커스. Chrome은 확장이 바꾼 새 탭을 열면 커서를 주소창에 두고, 페이지의 autofocus·focus()로는 못 가져온다.
// 확장이 그 탭을 한 번 다시 열면(tabs.update) 커서가 페이지 안으로 들어오므로, 처음 연 새 탭에서만 ?focus 주소로 바꿔 연다.
// 조건: 주소에 ?·#가 없고(미리 보기·#inbox 제외), 기록이 1개(뒤로 가기로 돌아온 경우 제외), 보이는 탭(뒤에서 연 탭 제외).
// 대가: 주소창에 확장 주소가 보이고, 첫 화면이 한 번 다시 그려진다.
if (!location.search && !location.hash && history.length === 1 && document.visibilityState === 'visible') {
  chrome.tabs.getCurrent((tab) => {
    if (tab?.active) chrome.tabs.update(tab.id, { url: chrome.runtime.getURL('newtab.html?focus') });
  });
}
