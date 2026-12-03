import { t } from '../shared/i18n.js';

// Chrome only allows these dialogs in a top-level document with a user gesture.
export function fileDialog(label, choose) {
  if (window.top === window) return choose(window);

  const popup = window.open('', '_blank', 'popup,width=400,height=160');
  if (!popup) throw new Error(t('Could not open the file dialog.'));
  const doc = popup.document;
  doc.title = t(label);
  doc.documentElement.lang = document.documentElement.lang;
  doc.documentElement.dataset.theme = document.documentElement.dataset.theme;
  const style = doc.createElement('link');
  style.rel = 'stylesheet';
  style.href = chrome.runtime.getURL('viewer-style.css');
  doc.head.append(style);
  doc.body.className = 'modal-body';
  const buttons = doc.createElement('div');
  buttons.className = 'row';
  const proceed = doc.createElement('button');
  proceed.className = 'btn primary';
  proceed.textContent = t(label);
  const cancel = doc.createElement('button');
  cancel.className = 'btn';
  cancel.textContent = t('Cancel');
  buttons.append(proceed, cancel);
  doc.body.append(buttons);
  proceed.focus();

  return new Promise((resolve, reject) => {
    const close = () => popup.close();
    window.addEventListener('pagehide', close, { once: true });
    popup.addEventListener('pagehide', () => {
      window.removeEventListener('pagehide', close);
      reject(new DOMException('', 'AbortError'));
    }, { once: true });
    cancel.onclick = close;
    proceed.onclick = async () => {
      proceed.disabled = true;
      try {
        resolve(structuredClone(await choose(popup)));
      } catch (e) {
        reject(e);
      } finally {
        close();
      }
    };
  });
}
