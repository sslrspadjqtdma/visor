---
name: reopen
description: 방금·최근에 닫은 탭(또는 창)을 다시 열어 되살리라는 문장일 때 실행한다("방금 닫은 탭 다시 열어줘", "실수로 닫은 탭 살려줘", "닫은 유튜브 탭 되살려줘", "닫은 탭 3개 다시 열어"). 이때 args에 {"query": "유튜브", "count": 1}처럼 담는다. query는 닫은 탭의 이름(없으면 null), count는 개수(말하지 않았으면 null). 저장한 세션을 여는 문장(session), 사이트를 새로 여는 문장(open), 지금 열린 탭을 찾는 문장(tab), 예전 방문 기록을 찾는 문장(history)은 해당하지 않는다.
---

이 스킬은 Gemini를 더 부르지 않는다. js/browser-cmd.js가 chrome.sessions.getRecentlyClosed(최근 25개)에서 웹페이지 탭(창이면 그 안의 탭)을 고르고 chrome.sessions.restore로 다시 연다.

- query가 있으면 제목·주소에 그 말이 든 것만, count는 기본 1개, "모두·전부"면 10개까지.
- 결과 카드: "닫은 탭 N개를 다시 열었어요"와 제목 목록. 없으면 "최근에 닫은 웹페이지 탭이 없어요".
- 폰(텔레그램): PC가 /live로 켜져 있으면 Workers가 문장을 hud 작업으로 PC에 넘기고, PC가 새 탭 AI CMD와 같은 판별(js/cmd-route.js)·라우터(js/phone.js)로 처리해 결과를 글로 보낸다(목록은 카드 대신 줄글). PC가 꺼져 있으면 Workers 라우터로 간다.
- "방금 닫은 탭 다시 열어줘"처럼 '닫'이 들어가도 다시·되살·복원·되돌이 있으면 탭 닫기(js/tab-tidy.js readClose)로 고르지 않는다.
