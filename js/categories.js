// F30 카테고리 맞춤: 고정 카테고리 목록과, 페이지에 적힌 분류를 목록에 맞추기.

export const OTHER = '기타';
export const CATEGORIES = [
  '디지털·가전', '패션·의류', '신발·잡화', '뷰티', '가구·인테리어', '생활·주방', '식품', '건강식품', '도서', '스포츠·레저', '유아·완구', '반려동물', '자동차용품', OTHER,
];

export const isCategory = (value) => CATEGORIES.includes(value);

// 위에서부터 맞춰 본다. '반려동물 식품', '유아 의류', '주방가전'처럼 겹치는 말은 앞의 것으로 본다.
const RULES = [
  ['반려동물', /반려|애견|애완|강아지|고양이|\bpets?\b/i],
  ['유아·완구', /유아|아동|출산|육아|키즈|완구|장난감|\bbaby\b|\bkids?\b|\btoys?\b/i],
  ['자동차용품', /자동차|차량|카용품|automotive|\bcars?\b|vehicle/i],
  ['건강식품', /건강\s*식품|건강\s*기능|건강\s*\/|영양제|비타민|유산균|프로바이오|홍삼|오메가\s*-?\s*3|루테인|supplements?|vitamins?/i],
  ['도서', /도서|서적|음반|e북|\bbooks?\b/i],
  ['스포츠·레저', /스포츠|레저|캠핑|등산|골프|낚시|자전거|헬스용품|\bsports?\b|sporting|outdoors|fitness/i],
  ['뷰티', /뷰티|화장품|스킨케어|메이크업|향수|헤어케어|beauty|cosmetic|makeup/i],
  ['디지털·가전', /가전|디지털|컴퓨터|노트북|휴대폰|스마트폰|태블릿|카메라|음향|이어폰|헤드폰|모니터|게임기|electronic|computer|phones?\b|camera|appliance|\baudio\b/i],
  ['식품', /식품|푸드|과일|채소|정육|수산|음료|간식|grocery|\bfoods?\b|beverage/i],
  ['가구·인테리어', /가구|인테리어|침구|조명|커튼|furniture|\bdecor\b|bedding/i],
  ['신발·잡화', /신발|슈즈|운동화|스니커즈|구두|가방|잡화|지갑|주얼리|쥬얼리|액세서리|\bshoes?\b|footwear|\bbags?\b|handbag|luggage|jewelry/i],
  ['패션·의류', /패션|의류|clothing|apparel|fashion/i],
  ['생활·주방', /생활|주방|욕실|세탁|청소|kitchen|household|\bhome\b/i],
];

const matchOne = (text) => (isCategory(text) ? text : RULES.find(([, rule]) => rule.test(text))?.[0]);

// '패션 > 신발 > 운동화' 같은 분류들에서 카테고리 하나. 넓은 분류부터 보고, 찾지 못하면 ''.
export function matchCategory(trails) {
  for (const trail of trails) {
    const found = trail.split(/\s*(?:>|›|»|\||&gt;)\s*/).filter((s) => !/^(home|홈|전체)$/i.test(s)).map(matchOne).filter(Boolean);
    if (found[0] === '패션·의류' && found.includes('신발·잡화')) return '신발·잡화';
    if (found.length) return found[0];
  }
  return '';
}
