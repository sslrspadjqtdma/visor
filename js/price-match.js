// F30 '내가 본 가격': 가격 기록에서 같은 상품을 찾아 쇼핑몰별로 견준다. 이미 본 페이지의 기록만 쓰고, 아무 페이지도 열거나 읽지 않는다.
// 다른 상품을 섞는 것보다 놓치는 편이 낫다.

const toNumber = (text) => Number(text.replaceAll(',', ''));
const flat = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// ── 용량 ── 이름에서 읽는다. '500ml x 20개' → { unit: 'ml', amount: 10000 }, 없으면 1개

const SCALE = { kg: ['g', 1000], g: ['g', 1], mg: ['g', 0.001], l: ['ml', 1000], 리터: ['ml', 1000], ml: ['ml', 1] };
const MEASURE = /(?<![a-z\d.-])(\d[\d,]*(?:\.\d+)?)\s*(kg|mg|g|ml|l|리터)(?![a-z당])(?:\s*[x×*]\s*(\d+))?/gi;
const COUNT = /(?<![a-z\d.+-])(\d+)\s*(?:개입|개(?!월|국)|입(?![가-힣])|병|캔|팩|봉|박스|세트|매(?![가-힣])|롤|정(?![가-힣])|포(?![가-힣])|캡슐|(?:ea|pcs|p)(?![a-z]))/gi;
const BONUS = /(?<![\d+])([12])\s*\+\s*1(?!\d)/g; // 1+1, 2+1
const STORAGE = /\d+\s*[gt]b(?![a-z])/gi;

const round = (n) => Math.round(n * 1000) / 1000;

function readSize(name) {
  const text = name.replace(/(?<!\d)5G(?![a-z])/g, ' ').replace(STORAGE, ' '); // 5G는 통신 방식
  const measures = [...text.matchAll(MEASURE)].map(([, n, unit, times = '1']) => {
    const [base, scale] = SCALE[unit.toLowerCase()];
    return { unit: base, amount: round(toNumber(n) * scale), times: Number(times) || 1 };
  });
  const rest = text.replace(MEASURE, ' ');
  const total = rest.match(/총\s*(\d+)\s*(?:개|매|정|포|롤|병|캔|팩|봉)/);
  const counts = new Map([...rest.matchAll(COUNT)].map(([all, n]) => [all.replace(/\s/g, ''), Number(n) || 1]));
  const count = total ? Number(total[1]) || 1 : [...counts.values()].reduce((a, b) => a * b, 1);
  const bonus = [...rest.matchAll(BONUS)].slice(0, 1).reduce((a, [, n]) => a * (Number(n) + 1), 1);

  const kinds = [...new Set(measures.map((m) => `${m.amount}${m.unit}`))].sort();
  if (kinds.length > 1) return { unit: kinds.join('+'), amount: count * bonus }; // 구성이 여럿이면 같은 구성끼리만 견준다
  if (!kinds.length) return { unit: '개', amount: count * bonus };
  const { unit, amount, times } = measures[0];
  return { unit, amount: round(amount * times * count * bonus) };
}

// 페이지에 적혀 있던 단위 가격: { price: 1234, per: '100ml' } → { unit: 'ml', rate: 12.34 }
function readRate(unit) {
  const [, n, name] = unit?.per.match(/^([\d,.]*)\s*(.+)$/) ?? [];
  if (!name) return null;
  const [base, scale] = SCALE[name.toLowerCase()] ?? [name, 1];
  return { unit: base, rate: unit.price / ((toNumber(n) || 1) * scale) };
}

const sameSize = (a, b) => a.size.unit === b.size.unit && a.size.amount === b.size.amount;

// 1g·1ml·1개의 값. 알 수 없으면 0
function rateIn(entry, unit) {
  if (entry.size.unit === unit) return entry.price / entry.size.amount;
  return entry.rate?.unit === unit ? entry.rate.rate : 0;
}

// ── 같은 상품 ──

const NOISE = new Set(
  '무료배송 당일발송 로켓배송 정품 공식 공식몰 국내 국내정품 특가 할인 세일 사은품 증정 쿠폰 행사 이벤트 신상 신상품 추천 선물 선물세트 블랙 화이트 그레이 실버 골드 블루 레드 핑크 그린 베이지 네이비 색상 선택 택1 쿠팡 11번가 g마켓 옥션 ssg닷컴 롯데on 무신사 29cm 오늘의집 컬리 네이버 스마트스토어'.split(' '),
);
// 하나에만 있으면 다른 상품으로 본다.
const OTHERS = [/케이스|커버|필름|거치대|스트랩|파우치|호환|부품/, /리필/, /중고|리퍼|렌탈|대여/, /프로(?!모션|그램)/, /맥스/, /플러스/, /울트라/, /미니/, /라이트(?!닝)/, /제로/, /무선/, /유선/];
const KOREAN = { pro: '프로', max: '맥스', plus: '플러스', ultra: '울트라', mini: '미니', lite: '라이트', zero: '제로', refill: '리필', case: '케이스', cover: '커버', apple: '애플', samsung: '삼성', sony: '소니', nike: '나이키', adidas: '아디다스', logitech: '로지텍', dyson: '다이슨', xiaomi: '샤오미', philips: '필립스' };
const brandOf = (brand) => KOREAN[flat(brand)] ?? flat(brand);
const NOT_CODE = /^(usb|hdmi|wifi|ipx?\d|ddr|type|bt\d)/;

// 영문자로 시작하고 숫자가 섞인 5자 이상은 모델명: WH-1000XM5 → wh1000xm5
function toCode(word) {
  const code = word.toLowerCase().replace(/[-/_.]/g, '');
  return /^[a-z][a-z\d]{4,}$/.test(code) && /\d/.test(code) && !NOT_CODE.test(code) ? code : '';
}

function readName(name, brand) {
  const text = name.toLowerCase().replace(MEASURE, ' ').replace(COUNT, ' ').replace(BONUS, ' ').replace(STORAGE, ' ');
  const bare = text.replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' ');
  const codes = text.split(/[\s,()[\]【】|:]+/).map(toCode).filter(Boolean);
  const pieces = (/\p{L}/u.test(bare) ? bare : text).split(/[\s,()[\]【】|:]+/).filter((p) => !toCode(p));
  const words = pieces.flatMap((p) => p.split(/[^\p{L}\p{N}]+/u)).map((w) => KOREAN[w] ?? w).filter((w) => w && !NOISE.has(w));
  const brandName = brandOf(brand);
  return {
    codes,
    words: [...new Set(words.filter((w) => w.length > 1 && /\p{L}/u.test(w) && w !== brandName))],
    // 아이폰 15, s24, 2세대
    versions: [...new Set(words.filter((w) => /^\d{1,3}(세대|호|단계|인용)?$|^[a-z]\d{1,3}$/.test(w)))].sort().join(),
    whole: words.join('') + brandName,
  };
}

function describe({ url = '', name, query = '', brand = '', model = '', price, unit = null, currency, at }) {
  return {
    url,
    name,
    price,
    currency,
    at,
    brand: brandOf(brand),
    model: toCode(model),
    size: readSize(name),
    rate: readRate(unit),
    storage: [...new Set((name.match(STORAGE) ?? []).map(flat))].sort().join(),
    names: [...new Set([name, query].filter(Boolean))].map((n) => readName(n, brand)),
  };
}

const coverage = (a, b) => a.words.filter((w) => b.whole.includes(w)).length / (a.words.length || 1);

function isAlike(a, b) {
  if (a.versions !== b.versions || !a.words.length || !b.words.length) return false;
  const [low, high] = [coverage(a, b), coverage(b, a)].sort((x, y) => x - y);
  // 낱말이 하나뿐이면 양쪽이 다 맞아야 한다
  return Math.min(a.words.length, b.words.length) > 1 ? high >= 0.8 && low >= 0.6 : low === 1;
}

// 한글끼리 또는 영문끼리 다를 때만 다른 브랜드다(한글과 영문은 같은 이름일 수 있다).
function otherBrand(a, b) {
  if (!a.brand || !b.brand || a.brand.includes(b.brand) || b.brand.includes(a.brand)) return false;
  return /[가-힣]/.test(a.brand) === /[가-힣]/.test(b.brand);
}

function isSame(a, b) {
  const [first, second] = [a.names[0], b.names[0]];
  if (a.currency !== b.currency || a.storage !== b.storage || otherBrand(a, b)) return false;
  const text = [first.whole, second.whole];
  if (OTHERS.slice(0, 3).some((rule) => rule.test(text[0]) !== rule.test(text[1]))) return false;
  const codesOf = (entry) => new Set([entry.model, ...entry.names.flatMap((n) => n.codes)].filter(Boolean));
  const codes = codesOf(b);
  if ([...codesOf(a)].some((c) => codes.has(c))) return Math.max(coverage(first, second), coverage(second, first)) >= 0.3;
  if (first.codes.length && second.codes.length) return false; // 이름에 적힌 모델명이 다르다
  if (OTHERS.some((rule) => rule.test(text[0]) !== rule.test(text[1]))) return false;
  return a.names.some((x) => b.names.some((y) => isAlike(x, y)));
}

// ── 쇼핑몰별 비교 ──

const PER = { g: 100, ml: 100 }; // 100g당, 100ml당. 그 밖은 1개당

// 용량이 다른 것이 있으면 견줄 단위. 기준 상품이 아는 단위 중 가장 많은 기록을 견줄 수 있는 것
function pickUnit(base, entries) {
  const count = (unit) => entries.filter((e) => rateIn(e, unit)).length;
  return [base.size.unit, base.rate?.unit].filter((u) => u && rateIn(base, u)).sort((a, b) => count(b) - count(a))[0];
}

// product: 지금 상품 { url, name, query, brand, model, price, unit, currency, at }. 이름만 말했으면 { name }.
// prices: 가격 기록. shopOf: 주소 → 쇼핑몰 이름.
// → { unit: 견준 단위('100ml') | '', rows: [{ shop, name, price, currency, unitPrice, at, now, best }] } 싼 순서. 없으면 null
export function comparePrices(product, prices, shopOf) {
  const records = prices.filter((p) => p.price > 0 && (p.url !== product.url || !product.price)).map(describe);
  let base = describe({ ...product, at: Date.now() });
  let found;
  if (product.currency) found = records.filter((r) => isSame(base, r));
  else {
    // 이름만 말했으면 가장 최근에 본 것을 기준으로 삼는다.
    const named = records.filter((r) => isSame({ ...base, currency: r.currency, storage: base.storage || r.storage }, r));
    base = named.sort((a, b) => b.at - a.at)[0];
    if (!base) return null;
    found = named.filter((r) => r !== base && isSame(base, r));
  }
  const all = base.price ? [base, ...found] : found;
  const unit = all.every((e) => sameSize(base, e)) ? '' : pickUnit(base, all);
  const usable = unit ? all.filter((e) => rateIn(e, unit)) : all.filter((e) => sameSize(base, e));

  const latest = new Map();
  const isNow = (e) => e === base && Boolean(product.price);
  for (const e of usable.sort((a, b) => isNow(b) - isNow(a) || b.at - a.at)) {
    const shop = shopOf(e.url);
    if (!latest.has(shop)) latest.set(shop, e);
  }
  if (![...latest.values()].some((e) => e.url !== product.url)) return null; // 이 페이지의 기록뿐

  const per = PER[unit] ?? 1;
  const score = (e) => (unit ? rateIn(e, unit) : e.price);
  const entries = [...latest].sort(([, a], [, b]) => score(a) - score(b));
  const lowest = score(entries[0][1]);
  const rows = entries.map(([shop, e]) => ({
    shop,
    name: e.name,
    price: e.price,
    currency: e.currency,
    unitPrice: unit ? score(e) * per : 0,
    at: e.at,
    now: isNow(e),
    best: entries.length > 1 && score(e) <= lowest * 1.0001,
  }));
  return { unit: unit && (per > 1 ? `${per}${unit}` : unit), rows };
}
