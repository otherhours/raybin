const $ = selector => document.querySelector(selector);
const tokenKey = 'raybin-cleanup-token';
const parameters = new URLSearchParams(location.hash.slice(1));
const requestedFolder = parameters.get('folder');
if (parameters.has('token')) {
  sessionStorage.setItem(tokenKey, parameters.get('token'));
  history.replaceState(null, '', location.pathname);
}
const token = sessionStorage.getItem(tokenKey) || '';
let state = null, filter = 'all', query = '', selected = new Set(), detailId = null, currentSession = null;
let galleryStamp = '', pending = false, notice = '', noticeError = false, pollTimer, initialLoad = true, noteId = null;
const escape = text => String(text ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const bytes = number => number < 1024 ? `${number} B` : number < 1024 ** 2 ? `${(number / 1024).toFixed(0)} KB` : `${(number / 1024 ** 2).toFixed(1)} MB`;
const items = () => state?.session?.items || [];
const effective = item => item.decision || item.suggestion || 'unsure';
const duplicates = () => new Set(items().filter(item => item.duplicateOf).flatMap(item => [item.id, item.duplicateOf]));
const busy = () => pending || state?.busy;
const labels = { keep: 'Keep', trash: 'Trash', unsure: 'Unsure' };

async function request(path, body) {
  const response = await fetch(path, { method: body ? 'POST' : 'GET', headers: {
    Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}),
  }, ...(body ? { body: JSON.stringify({ sessionId: state?.session?.id, ...body }) } : {}) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'The request could not be completed.');
  return value;
}

function showNotice(message, error = false) { notice = message; noticeError = error; renderNotice(); }
function renderNotice() {
  const jobError = state?.job?.error;
  const content = notice || jobError || (state?.demo ? 'Demo review · These are sample images and sample AI suggestions.' : '');
  $('#notice').hidden = !content; $('#notice').textContent = content;
  $('#notice').classList.toggle('error', noticeError || Boolean(jobError));
}

async function refresh() {
  state = await request('/api/state');
  if (state.session?.id !== currentSession) {
    currentSession = state.session?.id; selected.clear(); galleryStamp = '';
    $('#folder').value = (initialLoad && (requestedFolder || state.requestedFolder)) || state.session?.root || state.defaultFolder;
    $('#recursive').checked = Boolean(state.session?.recursive);
    $('#instructions').value = state.session?.instructions || '';
  } else if (!$('#folder').value) $('#folder').value = state.defaultFolder;
  initialLoad = false; render();
}

async function act(action, afterSave) {
  if (pending) return;
  let saved = false;
  pending = true; notice = ''; noticeError = false; render();
  try { await action(); await refresh(); saved = true; }
  catch (error) { showNotice(error.message, true); }
  finally {
    pending = false; render();
    if (saved) afterSave?.();
    schedulePoll();
  }
}

function visibleItems() {
  const group = duplicates();
  const result = items().filter(item => {
    if (filter === 'moved') { if (!item.trashed) return false; }
    else {
      if (item.trashed) return false;
      if (filter === 'duplicates' && !group.has(item.id)) return false;
      if (['keep', 'trash', 'unsure'].includes(filter) && effective(item) !== filter) return false;
    }
    return !query || `${item.name} ${item.reason} ${item.category}`.toLowerCase().includes(query);
  });
  if (filter === 'duplicates') result.sort((a, b) => {
    const groupA = items().find(item => item.id === (a.duplicateOf || a.id))?.name || '';
    const groupB = items().find(item => item.id === (b.duplicateOf || b.id))?.name || '';
    return groupA.localeCompare(groupB) || Number(Boolean(a.duplicateOf)) - Number(Boolean(b.duplicateOf));
  });
  return result;
}

function render() {
  if (!state) return;
  const all = items(), shown = visibleItems(), locked = busy();
  for (const id of selected) if (!all.some(item => item.id === id && !item.trashed)) selected.delete(id);
  const marked = all.filter(item => item.decision === 'trash' && !item.trashed);
  $('#image-count').textContent = all.filter(item => !item.trashed).length;
  $('#scan').disabled = locked;
  $('#browse').disabled = locked;
  $('#analyze').disabled = locked || !all.some(item => !item.trashed && !item.error && !item.decision) || !state.codexAvailable;
  $('#analyze').innerHTML = `<span aria-hidden="true">✧</span> ${all.some(item => item.suggestion) ? 'Refine AI suggestions' : 'Get AI suggestions'}`;
  $('#ai-note').textContent = state.codexAvailable ? 'Uses your Codex sign-in. Image previews are sent for analysis.' : 'Install Codex and sign in with “codex login” to get image suggestions. You can still review manually.';
  const learning = state.learning;
  $('#learning-status').textContent = learning?.enabled ? 'Learning from your choices' : 'Learning is paused';
  $('#learning-count').textContent = learning?.count ? `${learning.count} saved choice${learning.count === 1 ? '' : 's'} · ${learning.corrections} correction${learning.corrections === 1 ? '' : 's'}` : 'Your next review choices will help guide future suggestions.';
  $('#review-learning').disabled = !learning;
  $('#learning-enabled').checked = Boolean(learning?.enabled);
  $('#learning-enabled').disabled = locked;
  $('#forget-learning').disabled = locked || !learning?.count;
  $('#confirm-forget').disabled = locked;
  $('#save-note').disabled = locked;
  if ($('#learning-dialog').open) renderLearning();
  $('#cancel').hidden = !state.busy || !['scan', 'analyze'].includes(state.job?.type);
  $('#cancel').disabled = pending;
  $('#cancel').textContent = state.job?.type === 'scan' ? 'Stop scanning' : 'Stop analysis';
  $('#undo').hidden = !state.session?.canUndo; $('#undo').disabled = locked;
  $('#progress').hidden = !state.busy;
  const jobLabels = { scan: 'Finding your images…', analyze: 'Taking a closer look…', trash: 'Moving images to Trash…', restore: 'Bringing your images back…' };
  $('#progress-label').textContent = jobLabels[state.job?.type] || '';
  $('#progress-count').textContent = `${state.job?.done || 0} / ${state.job?.total || '…'}`;
  if (state.job?.total) { $('#progress-bar').max = state.job.total; $('#progress-bar').value = state.job.done; }
  else $('#progress-bar').removeAttribute('value');
  $('#shown-count').textContent = all.length ? `${shown.length} shown` : '';
  $('#select-shown').disabled = locked || !shown.some(item => !item.trashed);
  $('#accept-suggestions').disabled = locked || !shown.some(item => item.suggestion && !item.decision && !item.trashed);
  $('#review-trash').disabled = locked || marked.length === 0;
  $('#trash-summary').textContent = marked.length ? `${marked.length} image${marked.length === 1 ? '' : 's'} marked for Trash` : 'Nothing marked for Trash';
  $('#trash-detail').textContent = marked.length ? `${bytes(marked.reduce((sum, item) => sum + item.size, 0))} · Move only after your review.` : 'Your choices will appear here.';
  $('#selection').hidden = selected.size === 0;
  $('#selection-count').textContent = `${selected.size} selected`;
  $('#selection').querySelectorAll('button').forEach(button => { button.disabled = locked; });
  $('#filters').querySelectorAll('button').forEach(button => {
    button.classList.toggle('active', button.dataset.filter === filter);
    button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  });
  const stamp = JSON.stringify([shown, [...selected], locked]);
  if (stamp !== galleryStamp) { galleryStamp = stamp; $('#gallery').innerHTML = shown.map(card).join(''); }
  $('#empty').hidden = shown.length > 0 || state.busy;
  if (!shown.length && all.length) {
    $('#empty h3').textContent = 'Nothing here right now.';
    $('#empty p').textContent = 'Try another filter or search.';
  } else if (!all.length && state.session && !state.busy) {
    $('#empty h3').textContent = 'No images found in this folder.';
    $('#empty p').textContent = 'Try including subfolders, or choose another folder.';
  } else {
    $('#empty h3').textContent = 'A clearer desktop starts here.';
    $('#empty p').textContent = 'Choose your folder and scan your images. Then decide what deserves to stay.';
  }
  $('#warnings').innerHTML = (state.session?.warnings || []).slice(0, 30).map(message => `<p>${escape(message)}</p>`).join('');
  renderNotice();
  if ($('#image-dialog').open) renderDetail();
}

function card(item) {
  const date = new Date(item.modified).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const status = item.trashed ? 'moved' : effective(item);
  const badge = item.trashed ? 'Moved to Trash' : item.decision ? `Marked ${labels[item.decision]}` : item.suggestion ? `Suggested ${labels[item.suggestion]}` : 'Not reviewed';
  const reason = item.error || item.reason || (item.duplicateOf ? 'An exact extra copy of another image in this folder.' : 'Take a look, or ask for an AI suggestion.');
  return `<article class="card ${selected.has(item.id) ? 'selected' : ''}" data-id="${item.id}">
    <div class="image-wrap">${!item.trashed ? `<input type="checkbox" class="select-card" aria-label="Select ${escape(item.name)}" ${selected.has(item.id) ? 'checked' : ''} ${busy() ? 'disabled' : ''}>` : ''}
    <button class="image-open" data-open="${item.id}" aria-label="Preview ${escape(item.name)}" ${item.previewAvailable ? '' : 'disabled'}>${item.previewAvailable ? `<img loading="lazy" src="/preview/${item.id}" alt="${escape(item.name)}">` : '<span class="preview-unavailable">Preview unavailable</span>'}</button>
    ${item.duplicateOf ? '<button class="duplicate-badge" data-duplicates="true">Duplicate</button>' : ''}</div>
    <div class="card-body"><span class="filename" title="${escape(item.name)}">${escape(item.name)}</span><div class="metadata"><span>${bytes(item.size)}</span><span>·</span><span>${date}</span></div>
    <span class="suggestion ${status}">${badge}</span><p class="reason ${item.error ? 'error' : ''}" title="${escape(reason)}">${escape(reason)}</p>${item.suggestion ? `<button class="text-button why-button" data-open="${item.id}" ${item.previewAvailable ? '' : 'disabled'}>Why ${labels[item.suggestion]}?</button>` : ''}
    <div class="choices">${['keep', 'trash', 'unsure'].map(choice => `<button data-decision="${choice}" aria-pressed="${item.decision === choice}" ${busy() || item.trashed ? 'disabled' : ''}>${labels[choice]}</button>`).join('')}</div>
    <div class="card-foot"><span>${escape(item.category || 'Your call')}</span>${item.decision && !item.trashed ? `<span class="choice-links"><button class="reset-choice" data-note="true">${item.decisionNote ? 'Edit' : 'Add'} context</button><button class="reset-choice" data-reset="true">Reset choice</button></span>` : ''}</div></div></article>`;
}

async function mark(ids, decision, source = 'manual', note) {
  await request('/api/decision', { ids, decision, source, note });
  selected.clear();
}

function chooseImage(id, decision, inDetail = false) {
  // Capture the order before saving: this choice may remove the current
  // image from the active filter, shifting all the following positions.
  const before = visibleItems();
  const index = before.findIndex(item => item.id === id);
  const following = index < 0 ? [] : before.slice(index + 1).map(item => item.id);
  return act(() => mark([id], decision), () => {
    if (inDetail && !$('#image-dialog').open) return;
    const available = new Set(visibleItems().filter(item => !item.trashed && item.previewAvailable).map(item => item.id));
    const next = following.find(candidate => available.has(candidate));
    if (!next) {
      if (inDetail) $('#image-dialog').close();
      showNotice('You reached the end of this list. Your choices are saved.');
      return;
    }
    if (inDetail) {
      detailId = next; renderDetail();
      $('#image-dialog').querySelector(`[data-detail-choice="${decision}"]`).focus({ preventScroll: true });
    }
    else {
      const button = document.querySelector(`[data-open="${next}"]`);
      button?.focus({ preventScroll: true });
      button?.closest('.card').scrollIntoView({ block: 'center' });
    }
  });
}

function renderDetail() {
  const item = items().find(image => image.id === detailId);
  if (!item) { $('#image-dialog').close(); return; }
  $('#detail-name').textContent = item.name;
  const source = `/preview/${item.id}`;
  if ($('#detail-image').getAttribute('src') !== source) $('#detail-image').src = source;
  $('#detail-image').alt = item.name;
  $('#detail-explanation').innerHTML = `${item.suggestion ? `<span class="suggestion ${item.suggestion}">AI suggests ${labels[item.suggestion]}</span>` : '<span class="eyebrow">YOUR CALL</span>'}
    ${item.decision ? `<p class="human-choice">You chose ${labels[item.decision]}${item.suggestion && item.suggestion !== item.decision ? ' instead' : ''}.</p>` : ''}
    ${item.observations?.length ? `<section><h3>What it sees</h3><ul>${item.observations.map(value => `<li>${escape(value)}</li>`).join('')}</ul></section>` : ''}
    <section><h3>${item.suggestion ? `Why ${labels[item.suggestion]}?` : 'Take a look'}</h3><p>${escape(item.error || item.reason || 'Choose what deserves to stay. Your choices help guide future suggestions.')}</p></section>
    ${item.uncertainty ? `<section><h3>What’s uncertain</h3><p>${escape(item.uncertainty)}</p></section>` : ''}
    ${item.preferenceMatch ? `<section><h3>What influenced this</h3><p>${escape(item.preferenceMatch)}</p></section>` : ''}
    ${item.suggestion && !item.observations?.length ? '<p class="field-note">Refine AI suggestions for a fuller explanation on undecided images.</p>' : ''}
    ${item.decisionNote ? `<section><h3>Your context</h3><p>${escape(item.decisionNote)}</p></section>` : ''}`;
  $('#image-dialog').querySelectorAll('[data-detail-choice]').forEach(button => { button.disabled = busy() || item.trashed; button.setAttribute('aria-pressed', String(button.dataset.detailChoice === item.decision)); });
  $('#previous-image').disabled = pending;
  $('#next-image').disabled = pending;
}
function renderLearning() {
  const learning = state.learning;
  $('#learning-detail').textContent = learning.count ? `${learning.count} saved choice${learning.count === 1 ? '' : 's'}, including ${learning.corrections} correction${learning.corrections === 1 ? '' : 's'}. Showing the latest ${learning.examples.length}.` : 'No saved feedback yet. Make a choice on an image to start.';
  $('#learning-examples').innerHTML = learning.examples.map(row => `<article class="learning-example"><strong>You chose ${labels[row.decision]}</strong><span>${escape(row.category || 'Image not analyzed')}${row.duplicate ? ' · Extra copy' : ''}</span>${row.previousSuggestion && row.previousSuggestion !== row.decision ? `<p class="human-choice">AI had suggested ${labels[row.previousSuggestion]}.</p>` : ''}<p>${escape(row.observations?.join(' ') || 'No visual description saved. This choice can help recognize the same image.')}</p>${row.note ? `<p class="saved-note">Your context: ${escape(row.note)}</p>` : ''}</article>`).join('');
}
function stepImage(delta) {
  const visible = visibleItems(), index = visible.findIndex(item => item.id === detailId);
  if (!visible.length) return;
  detailId = visible[(index + delta + visible.length) % visible.length].id; renderDetail();
}

$('#scan').addEventListener('click', () => act(() => request('/api/scan', { folder: $('#folder').value, recursive: $('#recursive').checked })));
$('#browse').addEventListener('click', () => act(async () => { const value = await request('/api/choose-folder', {}); $('#folder').value = value.folder; }));
$('#analyze').addEventListener('click', () => act(() => request('/api/analyze', { instructions: $('#instructions').value })));
$('#cancel').addEventListener('click', () => act(() => request('/api/cancel', {})));
$('#undo').addEventListener('click', () => act(() => request('/api/undo', {})));
$('#search').addEventListener('input', event => { query = event.target.value.trim().toLowerCase(); render(); });
$('#filters').addEventListener('click', event => {
  if (event.target.dataset.filter) { filter = event.target.dataset.filter; render(); }
});
$('#select-shown').addEventListener('click', () => { visibleItems().filter(item => !item.trashed).forEach(item => selected.add(item.id)); render(); });
$('#clear-selection').addEventListener('click', () => { selected.clear(); render(); });
$('#selection').addEventListener('click', event => { if (event.target.dataset.choice) act(() => mark([...selected], event.target.dataset.choice)); });
$('#accept-suggestions').addEventListener('click', () => act(async () => {
  for (const choice of ['keep', 'trash', 'unsure']) {
    const ids = visibleItems().filter(item => !item.trashed && !item.decision && item.suggestion === choice).map(item => item.id);
    if (ids.length) await mark(ids, choice, 'suggestion');
  }
}));
$('#gallery').addEventListener('change', event => {
  if (event.target.matches('.select-card')) {
    const id = event.target.closest('[data-id]').dataset.id;
    event.target.checked ? selected.add(id) : selected.delete(id); render();
  }
});
$('#gallery').addEventListener('click', event => {
  const target = event.target.closest('button'), article = target?.closest('[data-id]');
  if (!target || !article) return;
  if (target.dataset.open) { detailId = article.dataset.id; renderDetail(); $('#image-dialog').showModal(); }
  else if (target.dataset.decision) chooseImage(article.dataset.id, target.dataset.decision);
  else if (target.dataset.reset) act(() => mark([article.dataset.id], null));
  else if (target.dataset.note) {
    const item = items().find(image => image.id === article.dataset.id);
    noteId = item.id; $('#note-image').textContent = `${item.name} · You chose ${labels[item.decision]}`;
    $('#decision-note').value = item.decisionNote || ''; $('#note-dialog').showModal(); $('#decision-note').focus();
  }
  else if (target.dataset.duplicates) { filter = 'duplicates'; render(); }
});
$('#review-trash').addEventListener('click', () => {
  const marked = items().filter(item => item.decision === 'trash' && !item.trashed);
  $('#confirm-description').textContent = `${marked.length} image${marked.length === 1 ? '' : 's'} · ${bytes(marked.reduce((sum, item) => sum + item.size, 0))}`;
  $('#confirm-list').innerHTML = marked.map(item => `<li>${escape(item.name)}</li>`).join('');
  $('#trash-dialog').showModal();
});
$('#cancel-trash').addEventListener('click', () => $('#trash-dialog').close());
$('#confirm-trash').addEventListener('click', () => {
  $('#trash-dialog').close();
  act(() => request('/api/trash', { ids: items().filter(item => item.decision === 'trash' && !item.trashed).map(item => item.id) }));
});
$('#previous-image').addEventListener('click', () => stepImage(-1));
$('#next-image').addEventListener('click', () => stepImage(1));
$('#image-dialog').addEventListener('click', event => {
  const button = event.target.closest('[data-detail-choice]');
  if (button) chooseImage(detailId, button.dataset.detailChoice, true);
});
$('#image-dialog').addEventListener('keydown', event => {
  if (pending || event.target.matches('input,textarea,[contenteditable]') || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); stepImage(event.key === 'ArrowLeft' ? -1 : 1); }
  const choice = { k: 'keep', t: 'trash', u: 'unsure' }[event.key.toLowerCase()];
  if (choice && !event.repeat && !busy() && !items().find(item => item.id === detailId)?.trashed) { event.preventDefault(); chooseImage(detailId, choice, true); }
});
$('#save-note').addEventListener('click', () => {
  const item = items().find(image => image.id === noteId);
  if (item?.decision) act(() => mark([item.id], item.decision, 'manual', $('#decision-note').value), () => $('#note-dialog').close());
});
$('#review-learning').addEventListener('click', () => { renderLearning(); $('#forget-confirm').hidden = true; $('#learning-dialog').showModal(); });
$('#learning-enabled').addEventListener('change', event => {
  const enabled = event.target.checked;
  act(() => request('/api/learning', { enabled }));
});
$('#forget-learning').addEventListener('click', () => { $('#forget-confirm').hidden = false; });
$('#cancel-forget').addEventListener('click', () => { $('#forget-confirm').hidden = true; });
$('#confirm-forget').addEventListener('click', () => act(() => request('/api/learning', { forget: true }), () => { $('#forget-confirm').hidden = true; }));

function schedulePoll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    try { await refresh(); } catch (error) { showNotice(`Connection lost. Reopen Desktop Cleanup from Raybin. ${error.message}`, true); }
    schedulePoll();
  }, state?.busy ? 1100 : 15000);
}
try { await refresh(); } catch (error) { showNotice(error.message, true); }
schedulePoll();
