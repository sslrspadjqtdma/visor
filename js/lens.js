// F30 이미지로 찾기: 이미지 주소를 Google 렌즈에 넘기는 주소. 쓸 수 없는 이미지면 null.
import { normalizeUrl } from './utils.js';

const MAX_URL = 4000;

export function lensUrl(src) {
  const url = /^https?:/i.test(src ?? '') && src.length <= MAX_URL ? normalizeUrl(src) : null;
  return url && `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(url)}`;
}
