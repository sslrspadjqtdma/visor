// F15 요약과 F23 번역을 Vault 문서 모양으로 바꾼다. 서비스 워커와 사이드 패널이 함께 쓴다.
export function resultDoc(result) {
  return result.mode === 'translate' ? translationDoc(result) : summaryDoc(result);
}

const sourcePart = (url) => (url ? `\n\n## 출처\n${url}` : '');

function translationDoc({ title, url, translation, words }) {
  const list = words.map(({ word, meaning, pos }) => `- ${word}${pos ? ` (${pos})` : ''}: ${meaning}`).join('\n');
  return {
    type: 'translate',
    name: title,
    title,
    summary: translation,
    tags: words.map((w) => w.word),
    source: url,
    body: `## 번역\n${translation}${list ? `\n\n## 주요 단어\n${list}` : ''}${sourcePart(url)}`,
  };
}

function summaryDoc({ title, url, lines, keywords, scenes = [] }) {
  const times = scenes.map((s) => `- ${s.time} ${s.text} ${s.url}`).join('\n'); // 유튜브 영상 (F31)
  const points = lines.map((line, i) => `${i + 1}. ${line}`).join('\n');
  return {
    type: 'summary',
    name: title,
    title,
    summary: lines[0],
    tags: keywords,
    source: url, // 없으면 ''
    body: `## 핵심\n${points}\n\n## 키워드\n${keywords.join(', ')}${times && `\n\n## 주요 장면\n${times}`}${sourcePart(url)}`,
  };
}
