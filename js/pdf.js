// F40 PDF (서비스 워커): 지금 탭 전체 페이지를 chrome.debugger의 Page.printToPDF로 A4 PDF로 만들어
// 다운로드 폴더의 VISOR/page_YYYYMMDD_HHmmss.pdf로 저장한다. 다 쓰면 바로 detach한다. AI는 쓰지 않는다.
import { fileName, hideFloat, isOwnPage } from './capture.js';

const CANT = '이 페이지는 PDF로 저장할 수 없어요.';
const fail = (message) => Object.assign(new Error(message), { kind: 'other' });

// http(s)만. chrome://·확장 페이지·웹스토어·file://은 디버거를 붙일 수 없거나 막혀 있다.
function canPrint(url = '') {
  if (!/^https?:/.test(url)) return false;
  const { hostname, pathname } = new URL(url);
  return hostname !== 'chromewebstore.google.com' && !(hostname === 'chrome.google.com' && pathname.startsWith('/webstore'));
}

// tabId는 화면 쪽에서 고른 지금 보는 탭(F25 viewedTab). → { id(다운로드), filename }
async function savePdf({ tabId }, sender) {
  if (!isOwnPage(sender)) throw fail('VISOR 화면에서만 PDF로 저장할 수 있어요.');
  const tab = Number.isInteger(tabId) ? await chrome.tabs.get(tabId).catch(() => null) : null;
  const { id, filename } = await printPdf(tab);
  return { id, filename };
}

// 그 탭을 PDF로 만들어 VISOR/에 저장한다. 폰→PC 명령(js/pc-run.js)도 쓴다. → { id(다운로드), filename, data(base64) }
export async function printPdf(tab) {
  if (!tab || !canPrint(tab.url)) throw fail(CANT);
  const target = { tabId: tab.id };
  let data;
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch (e) {
    console.warn('PDF 디버거 연결:', e.message);
    throw fail(/attached|already/i.test(e.message) ? '이 탭에 개발자 도구가 열려 있어 PDF로 저장하지 못했어요. 닫고 다시 시도하세요.' : CANT);
  }
  try {
    await hideFloat(tab.id, true); // 미니 HUD 창이 PDF에 나오지 않게
    ({ data } = await chrome.debugger.sendCommand(target, 'Page.printToPDF', {
      printBackground: true,
      paperWidth: 8.27, // A4 (인치)
      paperHeight: 11.69,
      preferCSSPageSize: false,
    }));
  } catch (e) {
    console.warn('PDF 만들기:', e.message);
    throw fail('PDF를 만들지 못했어요. 페이지를 새로고침하고 다시 시도하세요.');
  } finally {
    await chrome.debugger.detach(target).catch(() => {}); // 위쪽 '디버깅 중' 표시를 바로 없앤다
    await hideFloat(tab.id, false);
  }
  const filename = fileName('page', 'pdf');
  const id = await chrome.downloads.download({ url: `data:application/pdf;base64,${data}`, filename, conflictAction: 'uniquify', saveAs: false });
  return { id, filename, data };
}

export const PDF_HANDLERS = { savePdf };
