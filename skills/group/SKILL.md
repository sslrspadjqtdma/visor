---
name: group
description: 열린 탭들을 크롬 탭 그룹으로 묶거나, 탭 그룹을 접거나 펴거나 풀라는 문장일 때 실행한다("유튜브 탭들 그룹으로 묶어줘", "쇼핑 탭 묶어서 쇼핑 그룹 만들어", "탭 그룹 다 접어줘", "업무 그룹 펴줘", "그룹 풀어줘"). 이때 args에 {"action": "group", "query": "유튜브", "name": null}처럼 담는다. action은 묶기 "group", 접기 "collapse", 펴기 "expand", 풀기 "ungroup". query는 묶을 탭 이름(제목·주소 낱말)이나 접고 펼 그룹 이름(없으면 null), name은 새 그룹 이름(말하지 않았으면 null). 탭을 세션에 저장하거나 세션을 여는 문장(session), 탭을 찾거나 겹친·오래된 탭을 닫는 문장(tab)은 해당하지 않는다.
---

이 스킬은 Gemini를 더 부르지 않는다. js/browser-cmd.js가 chrome.tabs.group·chrome.tabGroups로 다룬다. 탭 제목은 Gemini로 보내지 않는다.

- group: 모든 창에서 제목·주소에 query가 든 탭(고정한 탭 빼고)을 첫 탭의 창으로 모아 한 그룹으로 묶고, 이름은 name 또는 query, 색은 그 창에서 안 쓴 색. 카드에 [그룹 풀기].
- collapse·expand: query가 있으면 이름이 맞는 그룹, 없으면 모든 그룹을 접거나 편다. ungroup: 그 그룹의 탭을 풀어 놓는다.
- 폰(텔레그램): PC가 /live로 켜져 있으면 Workers가 문장을 hud 작업으로 PC에 넘기고, PC가 새 탭 AI CMD와 같은 판별(js/cmd-route.js)·라우터(js/phone.js)로 처리해 결과를 글로 보낸다(목록은 카드 대신 줄글). PC가 꺼져 있으면 Workers 라우터로 간다.
