// F30 지금 보는 페이지에서 상품명과 가격을 읽는다. 이름은 JSON-LD Product → og 메타 → 페이지 제목, 가격은 JSON-LD → 가격 메타 → 고른 글의 '숫자원' 순.
// 가격이 여러 개면 일반판매가(누구나 사는 값)를 price로, 회원가는 member로 따로 준다.
// 읽기만 하고 아무 데도 보내지 않는다. 부르는 쪽은 js/price.js.
globalThis.VisorPrice ??= (() => {
  const MAX_NAME = 200;
  const clean = (value, max = MAX_NAME) =>
    typeof value === 'string' || typeof value === 'number' ? String(value).replace(/\s+/g, ' ').trim().slice(0, max) : '';

  // '1,299,000원' → 1299000. 읽을 수 없으면 0.
  function toPrice(value) {
    const n = Number(clean(value).replace(/[^\d.]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  const typeOf = (node) => [node['@type']].flat().filter((t) => typeof t === 'string').map((t) => t.replace(/^.*[/#]/, ''));

  // 페이지의 주인공 상품. 추천 상품 목록(ItemList 등)은 보지 않는다.
  function findProduct(data) {
    if (Array.isArray(data)) return data.map(findProduct).find(Boolean) ?? null;
    if (!data || typeof data !== 'object') return null;
    if (typeOf(data).some((t) => ['Product', 'ProductGroup', 'IndividualProduct', 'ProductModel'].includes(t))) return data;
    return findProduct([data['@graph'], data.mainEntity].flat());
  }

  function jsonLd(doc) {
    for (const { textContent } of doc.querySelectorAll('script[type="application/ld+json" i]')) {
      try {
        const product = findProduct(JSON.parse(textContent));
        if (product) return product;
      } catch {
        // 깨진 JSON-LD
      }
    }
    return null;
  }

  // 페이지에 적힌 분류: 상품의 category, 그다음 BreadcrumbList. ['가전 > 이어폰', ...]
  const nameOf = (value) => clean(typeof value === 'object' ? value?.name : value);

  function crumbs(data) {
    if (Array.isArray(data)) return data.flatMap(crumbs);
    if (!data || typeof data !== 'object') return [];
    if (!typeOf(data).includes('BreadcrumbList')) return crumbs([data['@graph'], data.mainEntity, data.breadcrumb].flat());
    const items = [data.itemListElement].flat().filter((i) => i && typeof i === 'object');
    return [items.sort((a, b) => a.position - b.position).map((i) => nameOf(i.name) || nameOf(i.item?.name))];
  }

  function readCategories(doc, product) {
    const trails = [];
    for (const { textContent } of doc.querySelectorAll('script[type="application/ld+json" i]')) {
      try {
        trails.push(...crumbs(JSON.parse(textContent)).map((names) => names.filter((n) => n && n !== clean(product.name)).join(' > ')));
      } catch {
        // 깨진 JSON-LD
      }
    }
    return [[product.category].flat().map(nameOf).filter(Boolean).join(' > '), ...trails].map((t) => clean(t)).filter(Boolean).slice(0, 5);
  }

  // ── JSON-LD 가격 ── 회원가·정가(할인 전)·단위 가격을 일반판매가와 가린다.

  const MEMBER_NAME = /(?<!비)회원\s*(전용|할인|가(?!입))|(멤버십|멤버스|와우)\s*(전용|할인|가격?$)|member(ship)?s?['’]?\s*(only|price)/i;
  const isMember = (node) => Boolean(node.validForMemberTier) || MEMBER_NAME.test(clean(node.name));
  const isListPrice = (node) => /ListPrice|Strikethrough|MSRP|\bSRP\b/i.test(clean(node.priceType));
  const UNITS = { GRM: 'g', G: 'g', KGM: 'kg', KG: 'kg', MLT: 'ml', ML: 'ml', LTR: 'L', L: 'L', MTR: 'm', M: 'm', C62: '개', H87: '개', EA: '개' };
  const unitCode = (quantity) => UNITS[clean(quantity?.unitCode ?? quantity?.unitText).toUpperCase()];
  const round = (n) => Math.round(n * 100) / 100;

  // referenceQuantity: 기준 용량(valueReference)이 있으면 price는 전체 용량의 값이고, 없으면 그 용량당 값이다.
  function readUnit(spec) {
    const quantity = spec.referenceQuantity;
    const price = toPrice(spec.price);
    const base = quantity?.valueReference ?? quantity;
    const unit = unitCode(base);
    const amount = toPrice(base?.value) || 1;
    if (!unit || !price) return null;
    if (!quantity.valueReference) return { price, per: `${amount}${unit}` };
    const whole = toPrice(quantity.value);
    return whole && unitCode(quantity) === unit ? { price: round((price / whole) * amount), per: `${amount}${unit}` } : null;
  }

  // 일반판매가는 가격이 있는 첫 번째. → { price, member, unit, currency }
  function readOffer(product) {
    const found = { price: 0, member: 0, unit: null, currency: '' };
    const offers = [product.offers, [product.hasVariant].flat()[0]?.offers].flat().filter((o) => o && typeof o === 'object');
    for (const offer of offers) {
      const specs = [offer.priceSpecification].flat().filter((s) => s && typeof s === 'object');
      const normal = specs.filter((s) => !isMember(s) && !isListPrice(s) && !(s.referenceQuantity && !s.referenceQuantity.valueReference));
      const first = (list) => list.map((s) => toPrice(s.price)).find(Boolean) ?? 0;
      const price = toPrice(offer.price) || toPrice(offer.lowPrice) || first(normal);
      if (isMember(offer)) {
        found.member ||= price;
        continue;
      }
      if (!price || found.price) continue; // 다른 옵션의 가격은 섞지 않는다
      found.price = price;
      found.member = first(specs.filter(isMember)) || found.member;
      found.unit = specs.filter((s) => !isMember(s)).map(readUnit).find(Boolean) ?? null;
      found.currency = clean(offer.priceCurrency ?? normal[0]?.priceCurrency, 3);
    }
    return found;
  }

  // ── 화면에 보이는 가격 ── 추천 상품의 가격이 섞이지 않게, 상품 제목(h1)과 판매가가 함께 있는 가장 좁은 칸만 본다.

  const MAX_AREA = 3000;
  const WON = '(?:[₩￦]\\s*([\\d,]+)|([\\d,]+)\\s*원)';
  const REGULAR = '일반\\s*판매가|쿠팡\\s*판매가|비회원\\s*가|일반\\s*가';
  const MEMBER = '(?<!비)회원\\s*(?:전용)?\\s*(?:할인)?가격?|(?:멤버십|멤버스)\\s*(?:회원)?\\s*(?:할인)?가격?|와우\\s*(?:회원)?\\s*(?:할인)?가';
  const GAP = '(?:\\s*\\d{1,2}%)?[\\s:]*'; // 이름과 가격 사이의 할인율

  const won = (match) => toPrice(match?.[1] ?? match?.[2]);
  const labeled = (text, label) => won(text.match(new RegExp(`(?:${label})${GAP}${WON}`)));
  const labeledAfter = (text, label) => won(text.match(new RegExp(`${WON}\\s*(?:${label})(?!입)`)));

  // '100ml당 1,234원', '1,234원/100g'. 적립·할인 금액은 뺀다.
  function textUnit(text) {
    const per = text.match(new RegExp(`(?<![\\p{L}\\p{N}.,])(\\d[\\d,.]*)?\\s*(kg|g|mg|ml|l|cm|m|개|매|정|장|포|봉|캡슐|병|팩|롤|입)\\s*당[\\s:]*(?:[₩￦]\\s*)?(\\d[\\d,.]*)\\s*원?(?![\\d,.])(?!\\s*(?:원|적립|할인|추가|배송|쿠폰|포인트))`, 'iu'));
    if (per && /[원₩￦]/.test(per[0])) return { price: toPrice(per[3]), per: (per[1] ?? '') + per[2].toLowerCase() };
    const slash = text.match(/(\d[\d,.]*)\s*원\s*\/\s*(\d[\d,.]*)?\s*(kg|g|ml|l)(?![a-z])/i);
    return slash ? { price: toPrice(slash[1]), per: (slash[2] ?? '') + slash[3].toLowerCase() } : null;
  }

  function priceArea(doc, price) {
    const written = price ? new RegExp(`(?<![\\d,])${price.toLocaleString('ko-KR')}(?![\\d,])`) : new RegExp(WON);
    let area = '';
    for (let el = doc.querySelector('h1'); el && el !== doc.documentElement; el = el.parentElement) {
      const text = el.innerText ?? '';
      if (text.length > MAX_AREA) break;
      area = text;
      if (written.test(text)) break;
    }
    return area;
  }

  // 원화 페이지에서 일반판매가·회원가·단위 가격을 채운다. 판매가를 모르면 화면에서 찾지 않는다(추천 상품의 가격일 수 있다).
  function addVisible(found, doc) {
    const text = priceArea(doc, found.price);
    const member = found.member || labeled(text, MEMBER) || labeledAfter(text, MEMBER);
    const regular = labeled(text, REGULAR) || (found.price === member ? labeled(text, '(?<![가-힣])판매가') : 0);
    const price = found.price && regular && (!member || regular > member) ? regular : found.price;
    return { price, member, unit: found.unit ?? textUnit(text) };
  }

  // ── 고른 글 속의 가격 ── '12,900원', '1만 2,900원'. 배송비·적립·단위 가격 등은 뺀다.

  const PICKED = /(?<![\d,.만])(?:(\d+)만\s*)?(\d[\d,]*)?\s*원/g;
  const NOT_BEFORE = /(?<!원 *)(배송비?|택배비|적립금?|포인트|할인액?|쿠폰|정가|캐시백|최대|월|당)[\s:]*$/;
  const NOT_AFTER = /^\s*(적립|할인|쿠폰|포인트|캐시백|추가|이상|미만|배송|\/\s*\d*\s*(kg|g|ml|l)(?![a-z]))/i;

  function readPicked(text) {
    const member = labeled(text, MEMBER) || labeledAfter(text, MEMBER);
    const extra = { member, unit: textUnit(text) };
    const named = labeled(text, REGULAR) || labeled(text, '(?<![가-힣])판매가');
    if (named && named !== member) return { price: named, ...extra };
    const prices = [...text.matchAll(PICKED)]
      .filter((m) => !NOT_BEFORE.test(text.slice(0, m.index)) && !NOT_AFTER.test(text.slice(m.index + m[0].length)))
      .map(([, man, rest]) => (Number(man) || 0) * 10000 + toPrice(rest))
      .filter((p) => p && p !== member);
    // '15,000원 20% 12,000원'이면 할인한 값
    const off = Number(text.match(/(\d{1,2})\s*%/)?.[1] ?? 0) / 100;
    const sale = off && prices.find((p) => prices.some((full) => p < full && Math.abs(full * (1 - off) - p) <= full * 0.02));
    return { price: sale || prices[0] || 0, ...extra };
  }

  const meta = (doc, ...names) =>
    names.map((n) => clean(doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.getAttribute('content'))).find(Boolean) ?? '';

  // 기본 쇼핑몰 16곳(js/shops.js)의 주소. 네이버쇼핑은 상품이 열리는 스마트스토어·브랜드스토어도 본다.
  const SHOPS =
    /(^|\.)(danawa\.com|enuri\.com|(shopping|smartstore|brand)\.naver\.com|coupang\.com|11st\.co\.kr|gmarket\.co\.kr|auction\.co\.kr|ssg\.com|lotteon\.com|musinsa\.com|29cm\.co\.kr|ohou\.se|kurly\.com|aliexpress\.(com|us)|temu\.com)$|^((www|m)\.)?amazon\.(com|[a-z]{2}|com?\.[a-z]{2})$/;

  // 상품 설명은 iframe에 있기도 해서 맨 바깥 페이지의 주소를 본다.
  function isShop() {
    const top = [...(location.ancestorOrigins ?? [])].at(-1);
    return SHOPS.test(top?.startsWith('http') ? new URL(top).hostname : location.hostname);
  }

  // 짧게 골라도 V 버튼을 띄울 상품 페이지인지: 쇼핑몰이거나 JSON-LD Product가 있다
  const isProductPage = (doc = document) => isShop() || Boolean(jsonLd(doc));

  // 가격 비교 버튼을 보여 줄 페이지인지
  const isProduct = (doc = document) =>
    Boolean(isProductPage(doc) || meta(doc, 'product:price:amount', 'og:price:amount') || /product/i.test(meta(doc, 'og:type')));

  // → { url, name, brand, model, categories, price, member: 회원가, unit: { price, per: '100ml' } | null, currency } 가격은 없으면 0
  // picked: 고른 글. null이면 지금 페이지에서 고른 것을 본다.
  function read(doc = document, picked = null) {
    const product = jsonLd(doc) ?? {};
    const offer = readOffer(product);
    const code = offer.price ? offer.currency : meta(doc, 'product:price:currency', 'og:price:currency');
    let currency = /^[A-Za-z]{3}$/.test(code) ? code.toUpperCase() : 'KRW';
    let found = { ...offer, price: offer.price || toPrice(meta(doc, 'product:price:amount', 'og:price:amount')) };
    if (currency === 'KRW') found = addVisible(found, doc);
    if (!found.price) {
      const chosen = readPicked(picked ?? String(getSelection() ?? ''));
      if (chosen.price) {
        found = { ...chosen, unit: chosen.unit ?? (currency === 'KRW' ? found.unit : null) };
        currency = 'KRW';
      }
    }
    const { price, member, unit } = found;
    return {
      url: location.href,
      name: clean(product.name) || meta(doc, 'og:title') || clean(doc.title) || location.hostname,
      brand: clean(typeof product.brand === 'string' ? product.brand : [product.brand].flat()[0]?.name, 40),
      model: [product.mpn, product.sku].map((v) => clean(v, 40)).find((v) => /\p{L}/u.test(v)) ?? '', // 숫자·기호뿐이면 쇼핑몰 상품 번호
      categories: readCategories(doc, product),
      price,
      member: price && member < price ? member : 0, // 더 싸지 않으면 잘못 읽은 것
      unit: unit?.price ? unit : null,
      currency,
    };
  }

  return { isProduct, isProductPage, read };
})();
