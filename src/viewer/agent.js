// "Ask Agent" panel. The agent runs on the AI provider configured in Settings → AI
// Provider, straight from this page; it is unavailable until one is set up. It works on
// a copy of the current buffer; its result is shown as a diff and only applied when the
// user accepts it.
import * as llm from '../shared/llm.js';
import { renderDiff, diffStats } from './diffview.js';
import { t } from '../shared/i18n.js';

const TASKS = {
  polish: 'Polish the writing for clarity and flow. Preserve the meaning and Markdown formatting.',
  shorten: 'Make the document more concise. Remove repetition while keeping all key information.',
  summary: 'Add a short summary at the beginning of the document. Keep the rest unchanged.',
  proofread: 'Fix spelling, grammar and punctuation. Preserve the tone, meaning and structure.',
};

export class AgentPanel {
  constructor({ el, getDoc, onApply, openSettings, toast }) {
    this.el = el;
    this.getDoc = getDoc;
    this.onApply = onApply;
    this.openSettings = openSettings;
    this.toast = toast;
    this.prompt = el.querySelector('#agent-prompt');
    this.log = el.querySelector('#agent-log');
    this.runBtn = el.querySelector('[data-act="agent-run"]');
    this.stopBtn = el.querySelector('[data-act="agent-stop"]');
    this.status = el.querySelector('#agent-status');
    this.result = el.querySelector('#agent-result');
    this.copyBtn = el.querySelector('[data-act="agent-copy"]');

    this.runBtn.addEventListener('click', () => this.run());
    this.stopBtn.addEventListener('click', () => this.stop());
    this.prompt.addEventListener('input', () => this.syncControls());
    el.querySelector('[data-act="agent-settings"]').onclick = () => this.openSettings('ai');
    el.querySelectorAll('[data-task]').forEach((button) => {
      button.onclick = () => {
        const task = t(TASKS[button.dataset.task]);
        this.setPrompt(this.prompt.value.trim() ? `${this.prompt.value.trim()}\n${task}` : task);
      };
    });
    this.prompt.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this.run(); }
    });
    this.copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(this.fullPrompt());
        this.toast('Prompt copied — paste it into any AI assistant');
      } catch {
        this.toast(t('Could not copy. Please try again.'));
      }
    });
  }

  syncControls() {
    const busy = !!this.abort || !!this.applying;
    this.runBtn.disabled = busy || !!this.pending || !this.prompt.value.trim() || !llm.providerReady();
    this.copyBtn.disabled = busy || !this.prompt.value.trim();
    this.prompt.disabled = busy;
    this.el.querySelectorAll('[data-task]').forEach((button) => { button.disabled = busy; });
  }

  refresh() {
    this.el.querySelector('#agent-document').textContent = this.getDoc().name;
    this.syncControls();
    const box = this.el.querySelector('#agent-host');
    const dest = this.el.querySelector('#agent-dest');
    const p = llm.getProvider();
    if (!llm.providerReady(p)) {
      box.hidden = false;
      box.innerHTML = `<b>${t('No AI provider configured.')}</b> ${t('The built-in agent sends the document to an AI provider you choose. Add one with its API format (OpenAI or Anthropic), base URL, model and API key.')}<br><button class="btn small" data-act="agent-config">${t('Configure AI provider')}</button>`;
      box.querySelector('[data-act="agent-config"]').onclick = () => this.openSettings('ai');
      dest.hidden = true;
      this.runBtn.disabled = true;
      return;
    }
    box.hidden = true;
    dest.hidden = false;
    dest.textContent = t('Sends this document to {host} · {model}', { host: llm.providerHost(p), model: p.model });
  }

  setPrompt(text) {
    this.prompt.value = text;
    this.syncControls();
    this.prompt.focus();
  }

  fullPrompt() {
    const doc = this.getDoc();
    const { system, user } = llm.editPrompt({ text: doc.text, name: doc.name, task: this.prompt.value.trim() });
    return `${system}\n\n${user}`;
  }

  appendLog(text, cls = '') {
    const line = document.createElement('div');
    line.className = 'log-line ' + cls;
    line.textContent = text;
    this.log.append(line);
    this.log.scrollTop = this.log.scrollHeight;
  }

  async run() {
    const task = this.prompt.value.trim();
    if (!task || this.abort || this.pending || this.applying) return;
    const provider = llm.getProvider();
    if (!llm.providerReady(provider)) return this.refresh();
    const doc = this.getDoc();
    const original = doc.text;
    const { system, user, tag } = llm.editPrompt({ text: original, name: doc.name, task });
    this.log.innerHTML = '';
    this.result.hidden = true;
    this.el.classList.add('running');
    this.runBtn.disabled = true;
    this.stopBtn.hidden = false;
    this.abort = new AbortController();
    this.syncControls();
    this.el.setAttribute('aria-busy', 'true');
    let received = 0;
    this.status.textContent = t('Waiting for {host}…', { host: llm.providerHost(provider) });
    this.appendLog(`→ ${llm.providerHost(provider)} · ${provider.model}`, 'dim');
    try {
      const res = await llm.complete({
        system,
        user,
        signal: this.abort.signal,
        onText: (d) => { received += d.length; this.status.textContent = t('Receiving… {n} characters', { n: received.toLocaleString() }); },
      });
      if (res.stopped === 'refusal') throw new Error(t('The model declined this request.'));
      if (res.stopped === 'length') throw new Error(t('The reply was cut off before the document was complete, so nothing was changed. Try a smaller document or a model with a larger output limit.'));
      const edit = llm.parseEdit(res.text, tag, original);
      if (!edit) throw new Error(t('The reply did not contain a revised document, so nothing was changed.'));
      this.status.textContent = t('Ready to review');
      if (edit.summary) this.appendLog(edit.summary);
      this.showResult(doc, edit.doc);
    } catch (e) {
      this.status.textContent = this.abort.signal.aborted ? t('Stopped — your document is unchanged.') : t('Could not generate changes. Try again.');
      if (e.message !== 'Stopped') this.appendLog(e.message, 'stderr');
    } finally {
      this.abort = null;
      this.el.classList.remove('running');
      this.el.setAttribute('aria-busy', 'false');
      this.syncControls();
      this.stopBtn.hidden = true;
    }
  }

  stop() {
    this.abort?.abort();
  }

  showResult(doc, next) {
    const original = doc.text;
    this.result.hidden = false;
    if (next === original || next == null) {
      this.status.textContent = t('The agent made no changes to the document.');
      this.result.hidden = true;
      return;
    }
    this.pending = true;
    const { added, removed } = diffStats(original, next);
    this.result.innerHTML = `<div class="result-head"><b>${t('Proposed changes')}</b> <span class="stat add">+${added}</span> <span class="stat del">−${removed}</span></div>
      <p class="hint">${t('Review the preview, then apply or discard it to continue.')}</p>
      <div class="diff">${renderDiff(original, next)}</div>
      <div class="agent-result-actions"><button class="btn small" data-act="discard">${t('Discard')}</button><span class="spacer"></span><button class="btn small primary" data-act="apply">${t('Apply')}</button><button class="btn small" data-act="apply-save">${t('Apply & Save')}</button></div>`;
    const dismiss = (message) => {
      this.pending = false;
      this.result.hidden = true;
      this.status.textContent = t(message);
      this.syncControls();
    };
    const apply = async (save) => {
      const current = this.getDoc();
      if (current.path !== doc.path || current.key !== doc.key || current.text !== original) {
        this.status.textContent = t('The document changed. Discard this preview and generate a new one.');
        return;
      }
      this.applying = true;
      this.syncControls();
      this.result.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        await this.onApply(next, save);
        dismiss('Changes applied');
      } catch (e) {
        this.status.textContent = t('Could not apply changes. Check the document and try again.');
        this.appendLog(e.message, 'stderr');
      } finally {
        this.applying = false;
        this.syncControls();
        this.result.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      }
    };
    this.result.querySelector('[data-act="discard"]').onclick = () => dismiss('Preview discarded — your document is unchanged.');
    this.result.querySelector('[data-act="apply"]').onclick = () => apply(false);
    this.result.querySelector('[data-act="apply-save"]').onclick = () => apply(true);
  }
}
