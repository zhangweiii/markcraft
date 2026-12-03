// Runs at document_start on every page; opens raw Markdown documents in the viewer.
const MD_EXT = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtxt|mdtext|mdx|rmd|qmd)$/i;
const TXT_EXT = /\.txt$/i;

function showLocalViewer(viewer) {
  const frame = document.createElement('iframe');
  frame.src = viewer + location.hash;
  frame.title = 'MarkCraft';
  frame.allow = 'clipboard-write; fullscreen';
  frame.style.cssText = 'display:block;width:100%;height:100vh;border:0';
  frame.addEventListener('load', () => frame.focus(), { once: true });

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type === 'markcraft-local-preview') respond(message.file === location.href);
  });
  const origin = 'chrome-extension://' + chrome.runtime.id;
  window.addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    if (event.data?.type === 'markcraft-title') document.title = event.data.title;
    if (event.data?.type === 'markcraft-heading') {
      const hash = encodeURIComponent(event.data.id);
      history.replaceState(null, '', '#' + (hash === 'raw' ? '%72aw' : hash));
    }
  });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#raw') location.reload();
    else frame.contentWindow.postMessage({ type: 'markcraft-heading', hash: location.hash }, origin);
  });
  document.body.style.margin = '0';
  document.body.replaceChildren(frame);
}

(function detect() {
  if (window.top !== window) return;
  if (location.hash === '#raw' || /[?&]markcraft=raw\b/.test(location.search)) return;
  const type = document.contentType || '';
  const isMarkdownType = /^text\/(x-)?markdown$/i.test(type);
  const isPlain = /^text\/plain$/i.test(type) || type === 'application/octet-stream';
  let path = location.pathname;
  try { path = decodeURIComponent(path); } catch {}
  const isMd = isMarkdownType || (isPlain && MD_EXT.test(path));
  const isTxt = !isMd && isPlain && TXT_EXT.test(path);
  if (!isMd && !isTxt) return;

  chrome.storage.sync.get('settings', ({ settings = {} }) => {
    if (settings.enabled === false) return;
    if (location.protocol !== 'file:' && settings.interceptHttp === false) return;
    if (isTxt && settings.renderTxt === false) return;
    const viewer = () => chrome.runtime.getURL('viewer.html') + '?file=' + encodeURIComponent(location.href);
    if (location.protocol !== 'file:') return location.replace(viewer());
    const mount = () => { if (location.hash !== '#raw') showLocalViewer(viewer()); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
    else mount();
  });
})();
