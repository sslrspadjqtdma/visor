// F23 번역과 단어 뜻 찾기. 서비스 워커가 쓴다.
import { runSkill } from './router.js';
import { GeminiError } from './gemini.js';
import { readWord } from './words.js';

const MAX_TEXT = 5000; // 번역문은 요약보다 길어 30초 안에 받을 만큼만 보낸다
const MAX_WORDS = 5;
const KOREAN_RATIO = 0.3; // 영어 낱말이 섞인 한국어 글도 한국어로 본다

const count = (text, pattern) => text.match(pattern)?.length ?? 0;
const isKorean = (text) => count(text, /[가-힣ㄱ-ㅎㅏ-ㅣ]/g) > count(text, /\p{L}/gu) * KOREAN_RATIO;

async function ask(job, text, signal) {
  const to = isKorean(text) ? 'en' : 'ko';
  const way = to === 'en' ? '한국어를 영어로' : '외국어를 한국어로';
  const data = await runSkill('translate', text, { json: true, signal, context: `## 할 일\n${job}: ${way}` });
  const words = (Array.isArray(data?.words) ? data.words : []).map(readWord).filter(Boolean);
  return { data, to, words };
}

// → { to: 'ko' | 'en', translation, words, cut: 앞부분만 번역했는지 }
export async function translate({ text }, signal) {
  const { data, to, words } = await ask('번역', text.slice(0, MAX_TEXT), signal);
  const translation = typeof data?.translation === 'string' ? data.translation.trim() : '';
  if (!translation) throw new GeminiError('retry', '번역하지 못했어요. 다시 시도하세요.');
  return { to, translation, words: words.slice(0, MAX_WORDS), cut: text.length > MAX_TEXT };
}

// 고른 단어 하나의 뜻 → { words: [단어] }
export async function lookUp({ text }, signal) {
  const { words } = await ask('단어', text.slice(0, 30), signal);
  if (!words.length) throw new GeminiError('retry', '단어 뜻을 찾지 못했어요. 다시 시도하세요.');
  return { words: words.slice(0, 1) };
}
