자세한 규칙은 [AGENTS.md](../AGENTS.md)·[PRD.md](../PRD.md)

# VISOR 규칙 요약

VISOR는 크롬 새 탭을 HUD로 바꾸는 개인용 AI 비서 확장이다.

## 코드
- Manifest V3, 바닐라 HTML/CSS/JS. 빌드 도구·외부 CDN·음성 입력(STT)을 쓰지 않는다.
- 요청한 범위만, 있는 파일은 필요한 부분만 고친다.
- `lib/`, `assets/`는 읽거나 고치지 않는다.
- 날짜는 Asia/Seoul 기준으로 만든다.
- 스킬 동작이 바뀌면 `skills/<이름>/SKILL.md`도 고친다. 실행 조건이 바뀌면 description부터.

## 보안
- API 키, 텔레그램 토큰, iCal 주소, 백업 JSON을 코드나 커밋에 넣지 않는다.
- 크롤링하지 않는다. 뉴스는 RSS·요약 모두 제외한다.
- `content/ai-guard.js`의 차단을 우회하지 않는다.
- 메일 정보는 Gemini·텔레그램·백업으로 보내지 않는다.

## 커밋과 답변
- 메시지는 `F번호: 한 줄 요약`(없으면 `docs:`, `fix:`, `design:`).
- main 합치기와 태그는 사용자가 말할 때만 한다.
- 답변은 한국어로 짧게: 바꾼 파일과 확인할 것 3줄 이내. 코드를 다시 붙이지 않는다.
