---
name: download
description: 다운로드한 파일을 찾거나, 열거나, 그 파일이 있는 폴더·다운로드 폴더를 열라는 문장일 때 실행한다("최근 다운로드 보여줘", "어제 받은 pdf 찾아줘", "방금 받은 보고서 열어줘", "다운로드 폴더 열어줘", "계약서 다운로드 폴더에서 보여줘"). 이때 args에 {"action": "find", "query": "보고서"}처럼 담는다. action은 찾아 목록이면 "find", 파일을 열면 "open", 폴더를 열면 "folder". query는 파일 이름 낱말(없으면 null). 폰으로 파일을 보내는 문장(send), 방문 기록(history), 저장한 문서(vault)는 해당하지 않는다.
---

이 스킬은 Gemini를 더 부르지 않는다. js/browser-cmd.js가 chrome.downloads.search(최근 순)로 다 받았고 지우지 않은 파일만 찾는다. 파일 이름은 Gemini로 보내지 않는다.

- find: 목록 카드(10개까지) 한 줄에 파일 이름·받은 때·크기와 [열기][폴더].
- open: 맞는 것 중 가장 최근 파일을 연다. 크롬이 사용자 클릭 없이 열기를 막으면 같은 목록 카드에 "바로 열지 못했어요. [열기]를 눌러 주세요".
- folder: query가 없으면 다운로드 폴더, 있으면 그 파일이 있는 폴더를 연다.
- 폰(텔레그램): PC가 /live로 켜져 있으면 Workers가 문장을 hud 작업으로 PC에 넘기고, PC가 새 탭 AI CMD와 같은 판별(js/cmd-route.js)·라우터(js/phone.js)로 처리해 결과를 글로 보낸다(목록은 카드 대신 줄글). PC가 꺼져 있으면 Workers 라우터로 간다.
