// 날씨: 설정한 도시의 현재 날씨와 예보를 OpenWeatherMap에서 가져온다.
import { get, update } from './storage.js';
import { dateParts, timeKey } from './utils.js';

const API = 'https://api.openweathermap.org';
const CACHE_MS = 30 * 60 * 1000; // 무료 호출 한도를 아끼려고 다시 쓰는 시간
const OLD_MS = 24 * 60 * 60 * 1000; // 새로 받지 못하면 이만큼 지난 것까지 쓴다
const TIMEOUT_MS = 8000;

// kind는 GeminiError와 같은 뜻이다. 'key'면 설정 화면으로 안내한다.
class WeatherError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

function toError(status) {
  if (status === 401) {
    return new WeatherError('key', '날씨 API 키가 올바르지 않아요. 새로 받은 키는 켜지는 데 두 시간쯤 걸릴 수 있어요.');
  }
  if (status === 429) return new WeatherError('retry', '날씨 요청이 많아요. 잠시 후 다시 시도하세요.');
  return new WeatherError('retry', `날씨 서버가 응답하지 못했어요(${status}). 잠시 후 다시 시도하세요.`);
}

async function request(path, params, signal) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const res = await fetch(`${API}${path}?${new URLSearchParams(params)}`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) throw toError(res.status);
    return await res.json();
  } catch (e) {
    if (e instanceof WeatherError || signal?.aborted) throw e;
    throw new WeatherError('retry', '날씨를 가져오지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.');
  }
}

// 날씨 코드 → 우리말. OpenWeatherMap의 한국어는 어색해서 쓰지 않는다.
// https://openweathermap.org/weather-conditions
function skyName(id) {
  if (id < 300) return '천둥번개';
  if (id < 400) return '이슬비';
  if (id === 511) return '어는 비';
  if (id >= 520 && id < 600) return '소나기';
  if (id >= 502 && id < 600) return '강한 비';
  if (id < 600) return '비';
  if (id >= 611 && id <= 616) return '진눈깨비';
  if (id < 700) return '눈';
  if ([701, 721, 741].includes(id)) return '안개';
  if (id === 771) return '돌풍';
  if (id === 781) return '토네이도';
  if (id < 800) return '먼지나 연기';
  return { 800: '맑음', 801: '구름 조금', 802: '구름 조금', 803: '구름 많음' }[id] ?? '흐림';
}

// 도시 이름을 좌표로 바꾼 뒤 현재 날씨와 예보를 받는다.
async function load(appid, city, signal) {
  const [place] = await request('/geo/1.0/direct', { q: city, limit: 1, appid }, signal);
  if (!place) throw new WeatherError('key', `'${city}'을(를) 찾지 못했어요. 설정에서 날씨 도시를 확인하세요.`);
  const params = { lat: place.lat, lon: place.lon, units: 'metric', appid };
  const [now, forecast] = await Promise.all([
    request('/data/2.5/weather', params, signal),
    request('/data/2.5/forecast', params, signal),
  ]);
  return {
    place: place.local_names?.ko ?? place.name,
    offset: forecast.city.timezone, // 그 도시의 UTC 시차(초)
    now: {
      sky: skyName(now.weather[0].id),
      temp: now.main.temp,
      feels: now.main.feels_like,
      humidity: now.main.humidity,
      wind: now.wind.speed,
    },
    // 3시간 간격. 오늘과 내일만 쓰므로 이틀 치면 된다.
    forecast: forecast.list.slice(0, 17).map((f) => ({
      at: f.dt,
      sky: skyName(f.weather[0].id),
      temp: f.main.temp,
      pop: f.pop ?? 0,
    })),
  };
}

// oldAt은 새로 받지 못해 전에 받은 것을 쓸 때, 그 시각.
async function getWeather(signal) {
  const { weatherKey, city } = await get('settings');
  if (!weatherKey) throw new WeatherError('key', '설정에서 OpenWeatherMap API 키를 입력하면 날씨를 알려 드려요.');
  const cache = await get('weather');
  const age = Date.now() - cache?.at;
  if (cache?.city === city && age >= 0 && age < CACHE_MS) return cache.data;
  let data;
  try {
    data = await load(weatherKey, city, signal);
  } catch (e) {
    if (signal?.aborted || e.kind !== 'retry' || cache?.city !== city || !(age >= 0 && age < OLD_MS)) throw e;
    return { ...cache.data, oldAt: cache.at };
  }
  await update('weather', () => ({ city, at: Date.now(), data }));
  return data;
}

function oldNote({ oldAt }) {
  if (!oldAt) return '';
  const d = new Date(oldAt);
  const [, month, day] = dateParts(d);
  return `새 날씨를 받지 못해 ${month}월 ${day}일 ${timeKey(d)}에 받은 자료로 알려 드려요.`;
}

// 그 도시의 현지 시각. 'YYYY-MM-DDTHH:MM…'
const localTime = (seconds, offset) => new Date((seconds + offset) * 1000).toISOString();

// 아직 지나지 않은 오늘과 내일의 예보
function byDay({ forecast, offset }) {
  const now = Date.now() / 1000;
  const [today, tomorrow] = [0, 86400].map((s) => localTime(now + s, offset).slice(0, 10));
  const on = (day) => forecast.filter((f) => f.at >= now && localTime(f.at, offset).startsWith(day));
  return { today: on(today), tomorrow: on(tomorrow) };
}

const percent = (pop) => Math.round(pop * 100);

// weather 스킬에 보낼 자료(context)와, 오래된 자료일 때 덧붙일 말(note)
export async function weatherContext(signal) {
  const data = await getWeather(signal);
  const { now, offset, place } = data;
  const { today, tomorrow } = byDay(data);
  const rows = (list) =>
    list
      .map((f) => `- ${localTime(f.at, offset).slice(11, 16)} ${f.sky}, ${f.temp.toFixed(1)}도, 비나 눈 올 확률 ${percent(f.pop)}%`)
      .join('\n') || '- 남은 예보 없음';
  const context = [
    '## 날씨 자료',
    `도시: ${place}`,
    `현재: ${now.sky}, ${now.temp.toFixed(1)}도, 체감 ${now.feels.toFixed(1)}도, 습도 ${now.humidity}%, 바람 초속 ${now.wind}m`,
    `오늘 남은 예보:\n${rows(today)}`,
    `내일 예보:\n${rows(tomorrow)}`,
  ].join('\n');
  return { context, note: oldNote(data) };
}

// 소리 내어 읽기 좋게 음수는 '영하'로 쓴다.
function degrees(temp) {
  const n = Math.round(temp);
  return n < 0 ? `영하 ${-n}도` : `${n}도`;
}

// 브리핑에 넣을 날씨 한 줄. AI를 부르지 않는다. 키가 없거나 가져오지 못하면 ''.
export async function weatherLine(signal) {
  try {
    if (!(await get('settings')).weatherKey) return '';
    const data = await getWeather(signal);
    const { today } = byDay(data);
    const note = oldNote(data);
    const line = `${note ? `${note} ` : ''}${data.place} 날씨는 ${note ? '그때' : '지금'} ${data.now.sky}, ${degrees(data.now.temp)}`;
    if (!today.length) return `${line}예요.`;
    const temps = [...(data.oldAt ? [] : [data.now.temp]), ...today.map((f) => f.temp)];
    const [low, high] = [Math.min(...temps), Math.max(...temps)].map(degrees);
    const range = low === high ? low : `${low}에서 ${high} 사이`;
    const pop = Math.max(...today.map((f) => f.pop));
    return `${line}. 오늘 남은 시간은 ${range}, 비나 눈 올 확률은 ${percent(pop)}%예요.`;
  } catch (e) {
    if (!signal?.aborted) console.warn('날씨:', e.message);
    return '';
  }
}

// 설정 화면의 연결 테스트. 키와 도시를 함께 확인한다.
export async function testWeather(key, city) {
  if (!key) return { ok: false, message: '날씨 API 키를 입력하세요.' };
  try {
    const { place, now } = await load(key, city);
    return { ok: true, message: `연결됐어요. ${place}: ${now.sky}, ${degrees(now.temp)}` };
  } catch (e) {
    if (!e.kind) console.error(e);
    return { ok: false, message: e.kind ? e.message : '날씨를 읽지 못했어요.' };
  }
}
