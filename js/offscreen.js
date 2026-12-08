// F22 리마인더 음성: 보이지 않는 페이지에서 글을 읽고, 끝나면 오류 이름(없으면 '')을 돌려준다.
const SPEAK_MS = 25000; // 소리가 끝났다는 신호가 안 와도 이만큼만 기다린다

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type !== 'offscreen-speak') return false;
  const timer = setTimeout(reply, SPEAK_MS, '시간 초과');
  const done = (error = '') => {
    clearTimeout(timer);
    reply(error);
  };
  VisorVoice.find(message.voiceName).then((voice) => {
    const local = voice?.localService ? voice : VisorVoice.list().find((v) => v.localService);
    if (message.localOnly && local) VisorVoice.play(message.text, local, done);
    else if (voice) VisorVoice.play(message.localOnly ? message.plain : message.text, voice, done);
    else done('한국어 목소리 없음');
  });
  return true; // 답을 나중에 보낸다
});
