// 바꿔 쓸 수 있는 설정 상수.

// Gemini 모델명. 앞의 모델이 과부하거나 없어졌으면 다음 모델을 쓴다.
// 무료 등급이 있는 정식 버전만 적는다: https://ai.google.dev/gemini-api/docs/models
export const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash'];

// 서버 오류(5xx)가 나면 이만큼씩 기다렸다가 다시 부른다.
export const GEMINI_RETRY_MS = [1000, 2000, 4000];

// 이 시간 안에 답이 없으면 포기한다.
export const GEMINI_TIMEOUT_MS = 30000;
