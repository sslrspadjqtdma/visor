# 자연어 명령 예문

`node tests/commands.mjs`가 이 표를 읽어 코드 판별(js/cmd-route.js)과 진입점별 실행 대상을 확인한다. Gemini는 부르지 않는다.

용어: "지금 보고 있는 탭·사이트·페이지·이거"는 PC 맨 앞 창의 지금 탭이다(새 탭 HUD를 보고 있으면 그 창에서 직전에 본 웹페이지 탭). 폰에서 온 명령도 대상은 PC의 그 탭이다.

칸의 뜻
- PC 새 탭·PC 미니: 새 탭 HUD 검색 바(AI CMD)·미니 HUD cmd가 라우터 없이 실행할 스킬. `router`는 Gemini 라우터로 보낸다는 뜻이고, `router:스킬`이면 그 스킬이 라우터 목록(js/router.js)과 실행 목록(js/actions.js ACTIONS)에 있는지도 본다.
- 폰 봇: 텔레그램 봇(Workers). `daily:종류`·`todo`·`calc`는 Workers가 바로, `router`는 Workers 라우터(메모·환율). `close`·`cmd:종류`·`hud`는 PC 작업 대기열이고 `hud`는 PC의 AI CMD와 같은 판별·라우터로 처리해 결과를 폰으로 보낸다. `open`은 사이트를 여는 말이면 PC에서 열고, 아니면 PC가 켜져 있을 때 `hud`, 꺼져 있을 때 Workers 라우터.
- 시험은 칸마다 기대와 같은지, 그리고 PC와 폰이 같은 일을 하는지(동등)를 본다. HUD 전용(비밀번호·글자 수)은 폰에서 안내만 한다.

| 기능 | 예문 | PC 새 탭 | PC 미니 | 폰 봇 |
|---|---|---|---|---|
| 지금 탭 링크 | 지금 보고 있는 탭 폰으로 보내줘 | send | send | cmd:page |
| 지금 탭 링크 | 지금 보고 있는 탭 링크 보내줘 | send | send | cmd:page |
| 지금 탭 캡처 | 지금 보고 있는 사이트 캡처해줘 | capture | capture | cmd:capture |
| 지금 탭 캡처 | 지금 보고 있는 탭 캡처해줘 | capture | capture | cmd:capture |
| 상품 스캔 | 보고 있는 사이트 제품 스캔해줘 | scan | scan | cmd:scan |
| 상품 스캔 | 이 상품 스캔해서 컴퓨터에 판매링크 띄워줘 | scan | scan | cmd:scan |
| 할일·일정 | 오늘 할일 추가해줘 우유 사기 | todo | todo | todo |
| 할일·일정 | 내일 일정 추가해줘 치과 오후 3시 | todo | todo | todo |
| 할일·일정 | 할일 추가: 빨래 | todo | todo | todo |
| 지출 | 지출 점심 9000원 | daily | daily | daily:expenseAdd |
| 지출 | 지출 커피 4,500원 | daily | daily | daily:expenseAdd |
| 지출 | 이번 달 얼마 썼어 | daily | daily | daily:expenseSum |
| D-day·공휴일 | 크리스마스까지 며칠 | daily | daily | daily:dday |
| D-day·공휴일 | 2027-01-01까지 며칠 남았어 | daily | daily | daily:dday |
| D-day·공휴일 | 다음 공휴일 언제야 | daily | daily | daily:holiday |
| 택배 | CJ 택배 송장번호 123456789012 조회 | daily | daily | daily:parcel |
| 택배 | 우체국 택배 6012345678901 조회해줘 | daily | daily | daily:parcel |
| 택배 | 송장 1234-5678-9012 조회 | daily | daily | daily:parcel |
| 타이머 | 라면 타이머 3분 | daily | daily | daily:timer |
| 타이머 | 타이머 10분 맞춰줘 | daily | daily | daily:timer |
| 타이머 | 회의 타이머 1시간 30분 | daily | daily | daily:timer |
| 비밀번호·글자 수 | 비밀번호 만들어줘 16자리 | daily | daily | daily:password |
| 비밀번호·글자 수 | 랜덤 비밀번호 생성해줘 | daily | daily | daily:password |
| 비밀번호·글자 수 | 글자 수 세줘 | daily | daily | daily:count |
| 브라우저 | 어제 본 유튜브 방문 기록 찾아줘 | router:history | router:history | open |
| 브라우저 | 방금 닫은 탭 다시 열어줘 | router:reopen | router:reopen | open |
| 브라우저 | 다운로드 폴더 열어줘 | router:download | router:download | open |
| 브라우저 | 이 페이지 읽어줘 | router:read | router:read | open |
| 브라우저 | 유튜브랑 노션 탭 좌우로 나란히 놔줘 | split | split | hud |
| 브라우저 | 유튜브랑 쿠팡 나란히 나눠 | split | split | hud |
| 브라우저 | 쇼핑 탭들 그룹으로 묶어줘 | router:group | router:group | open |
| 폰→PC 지금 탭 링크 | 지금 보고 있는 탭 링크 | send | send | cmd:page |
| 폰→PC 지금 탭 링크 | 현재 탭 링크 | send | send | cmd:page |
| 폰→PC 지금 탭 링크 | 보고 있는 거 링크 | send | send | cmd:page |
| 폰→PC 지금 탭 링크 | PC에서 보던 거 보내줘 | send | send | cmd:page |
| 폰→PC | PC 상태 알려줘 | router | router | cmd:status |
| 폰→PC | 다운로드 끝나면 알려줘 | router | router | cmd:dlwatch |
| 폰→PC | PC 탭 목록 보여줘 | router | router | cmd:tablist |
| 폰→PC | PC 음악 멈춰줘 | router | router | cmd:media |
| 스캔 | 스캔해줘 | scan | scan | cmd:scan |
| 스캔 | 이 화면 스캔해서 뭔지 알려줘 | scan | scan | cmd:scan |
| 스캔 | 방금 찍은 거 스캔 | scan | scan | cmd:scan |
| 스샷 | 스샷 찍어줘 | capture | capture | cmd:capture |
| 스샷 | 화면 캡처해줘 | capture | capture | cmd:capture |
| 스샷 | 스크린샷 | capture | capture | cmd:capture |
| 음소거 | 음소거해줘 | mute | mute | cmd:mute |
| 음소거 | 유튜브 탭 소리 꺼줘 | mute | mute | cmd:mute |
| 음소거 | 조용히 해줘 | mute | mute | cmd:mute |
| 탭 정리·찾기 | 탭 정리해줘 | tab | tab | cmd:tabs |
| 탭 정리·찾기 | 중복 탭 정리 | tab | tab | cmd:tabs |
| 탭 정리·찾기 | 유튜브 탭 찾아줘 | tab | tab | cmd:tabs |
| 탭 닫기 | 이 탭 닫아줘 | tab | tab | close |
| 탭 닫기 | 유튜브 탭 닫아줘 | tab | tab | close |
| 탭 닫기 | 쇼핑 탭 다 닫아 | tab | tab | close |
| QR | 이 페이지 QR 만들어줘 | qr | qr | cmd:qr |
| QR | 큐알 코드 | qr | qr | cmd:qr |
| QR | 지금 탭 QR로 보여줘 | qr | qr | cmd:qr |
| 계산 | 3+4*2 | calc | calc | calc |
| 계산 | 20000의 15% | calc | calc | calc |
| 계산 | 5km를 마일로 | calc | calc | calc |
| 환율 | 100달러 원화로 | fx | fx | router |
| 환율 | 50유로 얼마야 | fx | fx | router |
| 환율 | 1000엔 원으로 | fx | fx | router |
| PDF | 이 페이지 PDF로 저장 | pdf | pdf | cmd:pdf |
| PDF | 피디에프 만들어줘 | pdf | pdf | cmd:pdf |
| PDF | PDF | pdf | pdf | cmd:pdf |
| 요약 | 지금 페이지 요약해줘 | summary | summary | cmd:summary |
| 요약 | 이 기사 요약해줘 | summary | summary | cmd:summary |
| 요약 | 현재 탭 요약 | summary | summary | cmd:summary |
| 사이트 검색 | 유튜브에서 쫀득 검색해줘 | open | open | open |
| 사이트 검색 | 네이버에서 날씨 찾아줘 | open | open | open |
| 사이트 검색 | 쿠팡에서 에어팟 검색 | open | open | open |
| 사이트 검색 | 폰에서 네이버 열고 삼성 검색해줘 | open | open | open |
| 메모 | 메모: 우유 사기 | memo | memo | router |
| 메모 | 메모: 스캔 방법 정리 | memo | memo | router |
| 메모 | 우유 사기 메모해줘 | router:memo | router:memo | open |
| 저장 목록 | 저장한 단어 보여줘 | list | list | hud |
| 저장 목록 | 메모 목록 | list | list | hud |
| 저장 목록 | 세션 목록 보여줘 | list | list | hud |
| AI 한도 | AI 한도 얼마나 남았어 | quota | quota | hud |
| AI 한도 | 제미나이 사용량 알려줘 | quota | quota | hud |
| AI 한도 | 남은 한도 알려줘 | quota | quota | hud |
| 일정·질문 | 내일 3시 회의 추가 | router:schedule | router:schedule | open |
| 일정·질문 | 오늘 날씨 어때 | router:weather | router:weather | open |
| 일정·질문 | 세종대왕은 누구야 | router | router | open |
