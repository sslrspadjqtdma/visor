// SKILL.md를 읽어 스킬을 실행한다.
import { get } from './storage.js';
import { generate } from './gemini.js';

// frontmatter(name·description)와 본문(지시문)을 나눈다.
async function loadSkill(name) {
  const res = await fetch(chrome.runtime.getURL(`skills/${name}/SKILL.md`));
  const [, head, body] = (await res.text()).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  const meta = Object.fromEntries(
    head.split(/\r?\n/).map((line) => {
      const i = line.indexOf(':');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
  );
  return { ...meta, body: body.trim() };
}

export async function runSkill(name, text, signal) {
  const [skill, { callName }] = await Promise.all([loadSkill(name), get('settings')]);
  return generate({ system: `${skill.body}\n- 사용자를 부를 때는 "${callName}"(이)라고 한다.`, text, signal });
}
