// chrome.storage.local 래퍼. 모든 화면은 이 파일을 통해서만 데이터를 읽고 쓴다.

const DEFAULTS = {
  schedules: [],
  shortcuts: [],
  vault: [],
  settings: {
    geminiKey: '',
    callName: '보스',
    lastMode: 'GOOGLE', // 'GOOGLE' | 'AI'
    openIn: 'current', // 'current' | 'new'
    blockedSites: [], // V 버튼을 끄는 사이트(호스트 이름)
    trustedSites: [], // 한 번 확인하고 연 사이트(호스트 이름)
    rhythm: { brief: '07:00', plan: '09:00', close: '19:00' },
  },
};

// 저장된 값에 없는 항목은 기본값으로 채운다.
function withDefaults(key, value) {
  const base = structuredClone(DEFAULTS[key]);
  if (value === undefined) return base;
  if (key !== 'settings') return value;
  return { ...base, ...value, rhythm: { ...base.rhythm, ...value.rhythm } };
}

export async function get(key) {
  const data = await chrome.storage.local.get(key);
  return withDefaults(key, data[key]);
}

// 읽고 → 고치고 → 쓰기. 탭 여러 개가 동시에 저장해도 덮어쓰지 않도록 잠근다.
export function update(key, change) {
  return navigator.locks.request(`visor:${key}`, async () => {
    const next = change(await get(key));
    await chrome.storage.local.set({ [key]: next });
    return next;
  });
}

export function updateSettings(patch) {
  return update('settings', (s) => ({ ...s, ...patch }));
}

// 다른 탭·설정 화면에서 바뀐 내용도 바로 받는다.
export function onChange(key, callback) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[key]) {
      callback(withDefaults(key, changes[key].newValue));
    }
  });
}
