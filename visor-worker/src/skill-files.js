// 확장프로그램의 SKILL.md를 글자로 묶어 넣는다(wrangler.toml의 Text 규칙). 스킬 설명을 고치면 다음 배포에 함께 바뀐다.
import ask from '../../skills/ask/SKILL.md';
import brief from '../../skills/brief/SKILL.md';
import fx from '../../skills/fx/SKILL.md';
import memo from '../../skills/memo/SKILL.md';
import open from '../../skills/open/SKILL.md';
import recall from '../../skills/recall/SKILL.md';
import remind from '../../skills/remind/SKILL.md';
import schedule from '../../skills/schedule/SKILL.md';
import weather from '../../skills/weather/SKILL.md';
import wiki from '../../skills/wiki/SKILL.md';

export const SKILL_FILES = { ask, brief, fx, memo, open, recall, remind, schedule, weather, wiki };
