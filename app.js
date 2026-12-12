const $ = selector => document.querySelector(selector);
const statuses = {
  wanted: 'Wanted', priority: 'Priority', expensive: 'Too expensive',
  acquired: 'Got it', scrapped: 'Scrapped'
};
const euroAmount = new Intl.NumberFormat('en-IE', {
  minimumFractionDigits: 2, maximumFractionDigits: 2, trailingZeroDisplay: 'stripIfInteger'
});
const formatPrice = amount => euroAmount.format(amount) + '€';
const storageKey = 'lego-wishlist-v1';
const syncStorageKey = 'lego-wishlist-sheets-v1';
const collectorOrigin = 'https://cmcollector.com';
const hasLocalCatalogue = ['127.0.0.1', 'localhost'].includes(location.hostname);
const patterns = {
  minifigs: /^[a-z0-9][a-z0-9_-]{0,39}$/,
  sets: /^\d{1,8}(?:-\d{1,3})?$/
};
const form = $('#form');
const editor = $('#editor');
const detail = $('#detail');
const masthead = $('.masthead');
const updateHeaderShadow = () => masthead.classList.toggle('is-scrolled', window.scrollY > 0);
window.addEventListener('scroll', updateHeaderShadow, { passive: true });
updateHeaderShadow();
const idInput = $('#catalogue-id');
const lookupButton = $('#lookup');
const importButton = $('#open-bricklink-import');
const importEntry = $('#bricklink-entry');
const importCode = $('#bricklink-code');
const importSubmit = $('#fetch-bricklink');
const importPreview = $('#bricklink-preview');
const recentMinifigs = $('#recent-minifigs');
const editorFields = $('#editor-fields');
const recentList = $('#recent-list');
let recentCatalogue;
const feedback = $('#feedback');
let section = 'minifigs';
let items = [];
let syncState = { scope: '', pending: [] };
let accountApi, accountUser, syncRequest, syncTimer;
let legacyTransfer;
const legacyOrigin = 'https://mreizinho.github.io';
const legacyOpener = new URLSearchParams(location.search).get('legacy') === '1' ? window.opener : null;
const syncStatus = $('#spreadsheet-status');
const collectorLink = $('#collector-settings');
const identity = item => item.type + ':' + (item.type === 'sets' ? item.id.replace(/-1$/, '') : item.id);
let editing = null;
let draftImage = '';
let lookupRequest;
let priceRequest;
let draftPriceInfo;
let draftThemeInfo;
const selectedThemes = new Set();
const sortFields = { id: 'ID', name: 'Name', price: 'Price', priority: 'Priority' };
let sortField = 'id';
let sortDirection = 'asc';
const themeKey = theme => theme.trim().toLowerCase();

function normalizeItem(item) {
  if (item.type !== 'minifigs') return item;
  const { status, ...minifig } = item;
  let group = minifig.group;
  if (/^priorit(?:y|ário)$/i.test(group)) group = '';
  const collectionState = ['owned', 'wishlist', 'none'].includes(minifig.collectionState) ? minifig.collectionState : 'wishlist';
  return { ...minifig, group, collectionState, priority: minifig.priority ?? status === 'priority' };
}

function node(tag, className = '', content = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = content;
  return element;
}

function options(select, choices) {
  select.replaceChildren(...choices.map(([value, name]) => new Option(name, value)));
}

function icon(name) {
  const symbol = node('span', 'material-symbols-rounded', name);
  symbol.setAttribute('aria-hidden', 'true');
  return symbol;
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const dark = theme === 'dark';
  $('#theme .material-symbols-rounded').textContent = dark ? 'light_mode' : 'dark_mode';
  $('#theme').setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
}

function setView(view) {
  $('#items').dataset.view = view;
  for (const button of document.querySelectorAll('.view-buttons button')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  }
}

function saveWishlist(next, state) {
  localStorage.setItem(syncStorageKey, JSON.stringify({ ...state, items: next }));
  syncState = state;
  items = next;
}

function changeFor(item, value = item) {
  return { type: item.type, id: item.id, item: value, operation: crypto.randomUUID() };
}

function applyPending(remote, pending) {
  const next = new Map(remote.map(item => [identity(item), item]));
  for (const change of pending) {
    const key = identity(change);
    if (change.item) next.set(key, change.item);
    else next.delete(key);
  }
  return [...next.values()];
}

function persist(next) {
  const pending = [...syncState.pending];
  if (syncState.scope || syncRequest) {
    const before = new Map(items.map(item => [identity(item), item]));
    for (const item of next) {
      const key = identity(item);
      if (JSON.stringify(before.get(key)) !== JSON.stringify(item)) pending.push(changeFor(item));
      before.delete(key);
    }
    for (const item of before.values()) pending.push(changeFor(item, null));
  }
  saveWishlist(next, { ...syncState, pending });
  if (accountUser || syncState.scope) {
    syncStatus.textContent = 'Changes saved on this device. Waiting for Google Sheets.';
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncWishlist, 250);
  }
}

async function syncWishlist() {
  const user = accountUser;
  if (!user || syncRequest || !ownsCachedWishlist(user)) return;
  const pending = syncState.pending.slice(0, 1000);
  const legacy = syncState.scope ? [] : items.map(item => changeFor(item));
  const transfer = legacyTransfer;
  const sent = new Set(pending.map(change => change.operation));
  const request = {};
  syncRequest = request;
  syncStatus.textContent = 'Syncing with Google Sheets…';
  collectorLink.hidden = true;
  let uploaded = false;
  try {
    const data = await accountApi.syncAccount(user, transfer ? {
      scope: transfer.scope || syncState.scope,
      pending: [...transfer.pending, ...pending],
      legacy: [...legacy, ...transfer.items.map(item => changeFor(normalizeItem(item)))]
    } : { scope: syncState.scope, pending, legacy });
    if (syncRequest !== request || accountUser !== user) return;
    const remaining = syncState.pending.filter(change => !sent.has(change.operation));
    saveWishlist(applyPending(data.items.map(normalizeItem), remaining), { scope: data.scope, pending: remaining });
    syncStatus.textContent = 'Saved to Google Sheets.';
    uploaded = true;
    render();
    if (transfer) {
      legacyTransfer = undefined;
      legacyOpener.postMessage({ type: 'wishlist-legacy-saved' }, legacyOrigin);
    }
  } catch (error) {
    if (syncRequest !== request || accountUser !== user) return;
    syncStatus.textContent = error.message || 'Sync failed. Edits are saved on this device.';
    collectorLink.hidden = !['google_reconnect_required', 'spreadsheet_required'].includes(error.code);
    if (transfer) legacyOpener.postMessage({ type: 'wishlist-legacy-error', error: syncStatus.textContent }, legacyOrigin);
  } finally {
    if (syncRequest === request) {
      syncRequest = null;
      if (uploaded && (syncState.pending.length || legacyTransfer)) syncWishlist();
    }
  }
}

function ownsCachedWishlist(user) {
  return !syncState.scope || !!user && syncState.scope.split(':')[0] === user.uid;
}

function accountChanged(user) {
  syncRequest = null;
  accountUser = user;
  collectorLink.hidden = !!user;
  const allowed = ownsCachedWishlist(user);
  if (syncState.scope) items = allowed ? JSON.parse(localStorage.getItem(syncStorageKey)).items.map(normalizeItem) : [];
  for (const id of ['add', 'export', 'import']) $('#' + id).disabled = !allowed;
  if (editor.open) editor.close();
  if (detail.open) detail.close();
  syncStatus.textContent = user && !allowed ? 'Sign in with the account that saved the wishlist on this device.'
    : user ? '' : 'Sign in to Collector to open your wishlist.';
  render();
  if (legacyOpener && allowed && user) legacyOpener.postMessage({ type: 'wishlist-legacy-ready' }, legacyOrigin);
  if (legacyOpener && !user) legacyOpener.postMessage({
    type: 'wishlist-legacy-error', error: 'Sign in to Collector, then try moving the saved edits again.'
  }, legacyOrigin);
  if (allowed && user) syncWishlist();
}

if (legacyOpener) window.addEventListener('message', event => {
  const data = event.data;
  if (event.origin !== legacyOrigin || event.source !== legacyOpener || data?.type !== 'wishlist-legacy-edits'
    || !accountUser || typeof data.scope !== 'string' || !Array.isArray(data.pending) || !Array.isArray(data.items)) return;
  legacyTransfer = data;
  syncWishlist();
});

window.addEventListener('online', syncWishlist);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncWishlist(); });
setInterval(() => { if (!document.hidden && !editor.open && !detail.open) syncWishlist(); }, 60000);

function catalogueLink(item, className) {
  const link = node('a', className);
  const code = encodeURIComponent(item.id);
  const isSet = item.type === 'sets';
  const setNumber = item.id.includes('-') ? code : code + '-1';
  link.href = isSet ? 'https://brickset.com/sets/' + setNumber : 'https://www.bricklink.com/v2/catalog/catalogitem.page?M=' + code;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.setAttribute('aria-label', 'Open ' + item.name + ' in ' + (isSet ? 'Brickset' : 'BrickLink'));
  link.title = isSet ? 'Open on Brickset' : 'Open on BrickLink';
  link.append(icon(className === 'bricklink-catalogue-link' ? 'exit_to_app' : 'open_in_new'));
  return link;
}

function itemPhoto(item, expanded = false) {
  const code = encodeURIComponent(item.id);
  const setNumber = item.id.includes('-') ? code : code + '-1';
  const img = node('img');
  img.alt = expanded ? item.name : '';
  if (!expanded) img.loading = 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error', () => {
    img.src = './figure.svg';
    img.classList.add('fallback');
  }, { once: true });
  img.src = item.image?.startsWith('https://') ? item.image : item.type === 'sets'
    ? 'https://images.brickset.com/sets/images/' + setNumber + '.jpg'
    : 'https://img.bricklink.com/ItemImage/MN/0/' + code + '.png';
  return img;
}

function openDetail(item) {
  const isSet = item.type === 'sets';
  $('#detail-title').textContent = item.name;
  $('#detail-photo').replaceChildren(itemPhoto(item, true), node('span', 'detail-id', item.id));
  const fields = [
    ['Status', isSet ? statuses[item.status] : ''],
    ['Theme', item.group],
    ['Unit price', item.price === null ? '' : formatPrice(item.price)],
    ['Quantity', item.quantity]
  ];
  $('#detail-fields').replaceChildren(...fields.filter(([, value]) => value !== '').map(([label, value]) => {
    const row = node('div');
    row.append(node('dt', '', label), node('dd', '', value));
    return row;
  }));
  $('#detail-notes').hidden = !item.notes;
  $('#detail-notes').textContent = item.notes;
  const link = catalogueLink(item, 'detail-link');
  link.append(isSet ? 'Open on Brickset' : 'Open on BrickLink');
  $('#detail-catalogue').replaceChildren(link);
  $('#edit-detail').onclick = () => {
    detail.close();
    openEditor(item);
  };
  detail.showModal();
}

function minifigAction(item, state, symbol, label) {
  const button = node('button', 'card-action collection-action');
  const active = item.collectionState === state;
  button.type = 'button';
  button.dataset.state = state;
  button.title = label;
  button.setAttribute('aria-label', label + ' for ' + item.name);
  button.setAttribute('aria-pressed', String(active));
  button.append(icon(symbol));
  button.addEventListener('click', () => {
    try {
      persist(items.map(entry => entry === item ? { ...entry, collectionState: active ? 'none' : state } : entry));
    } catch {
      $('#notice').textContent = 'Your browser could not save the wishlist.';
      return;
    }
    const keyboardFocus = button.matches(':focus-visible');
    render();
    if (keyboardFocus) {
      document.querySelector('[data-minifig-id="' + CSS.escape(item.id) + '"] [data-state="' + state + '"]')?.focus();
    }
  });
  return button;
}

function card(item) {
  const result = node('article', 'card');
  const imageButton = node('button', 'image-button');
  imageButton.type = 'button';
  imageButton.setAttribute('aria-label', 'View details for ' + item.name);
  imageButton.addEventListener('click', () => openDetail(item));
  const imageWrap = node('div', 'image-wrap');
  const isMinifig = item.type === 'minifigs';
  const link = catalogueLink(item, isMinifig ? 'bricklink-catalogue-link' : 'card-action');
  if (isMinifig) {
    link.title = 'Open ' + item.id + ' on BrickLink';
    link.setAttribute('aria-label', link.title);
  }
  imageWrap.append(itemPhoto(item));
  const body = node('div', 'card-body');
  imageButton.append(imageWrap);
  if (item.type === 'sets' || item.priority) {
    const badge = node('span', 'condition-overlay', item.type === 'sets' ? statuses[item.status] : 'Priority');
    imageButton.append(badge);
  }
  const name = node('h2', '', item.name);
  name.title = item.name;
  const metadata = node('p', 'card-meta', item.group ? item.id + ' · ' + item.group : item.id);
  metadata.title = metadata.textContent;
  if (isMinifig) {
    result.dataset.minifigId = item.id;
    body.append(name, metadata);
  } else {
    body.append(metadata, name);
  }
  const foot = node('div', 'card-bottom');
  const actions = node('div', 'card-actions');
  if (isMinifig) {
    actions.append(minifigAction(item, 'owned', 'check', 'Owned'), minifigAction(item, 'wishlist', 'favorite', 'Wishlist'));
  } else {
    const edit = node('button', 'card-action');
    edit.type = 'button';
    edit.title = 'Edit item';
    edit.append(icon('edit'));
    edit.setAttribute('aria-label', 'Edit ' + item.name);
    edit.addEventListener('click', () => openEditor(item));
    actions.append(edit, link);
  }
  if (item.quantity > 1) foot.append(node('span', 'card-meta', 'Qty ' + item.quantity));
  foot.append(actions);
  body.append(foot);
  result.append(imageButton, body);
  if (isMinifig) result.append(link);
  return result;
}

function render() {
  const all = items.filter(item => item.type === section);
  renderThemes(all);
  const query = $('#search').value.trim().toLowerCase();
  const status = $('#status-filter').value;
  const priorityOnly = section === 'minifigs' && $('#priority-filter').checked;
  const visible = all.filter(item => (!selectedThemes.size || selectedThemes.has(themeKey(item.group)))
    && (!priorityOnly || item.priority)
    && (!status || item.status === status)
    && [item.id, item.name, item.group, item.notes].some(value => value.toLowerCase().includes(query)));
  const sorters = {
    id: (a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }),
    name: (a, b) => a.name.localeCompare(b.name),
    price: (a, b) => a.price - b.price
  };
  const direction = sortDirection === 'asc' ? 1 : -1;
  visible.sort((a, b) => {
    if (sortField === 'priority') {
      const priorityA = a.type === 'minifigs' ? Boolean(a.priority) : a.status === 'priority';
      const priorityB = b.type === 'minifigs' ? Boolean(b.priority) : b.status === 'priority';
      return Number(priorityB) - Number(priorityA) || direction * sorters.id(a, b);
    }
    if (sortField === 'price' && (a.price === null || b.price === null)) {
      return Number(a.price === null) - Number(b.price === null);
    }
    return direction * sorters[sortField](a, b);
  });
  const totals = visible.reduce((result, item) => {
    const wanted = item.type === 'minifigs' ? item.collectionState === 'wishlist' : ['wanted', 'priority', 'expensive'].includes(item.status);
    if (item.price !== null && wanted) {
      result.value += item.price * item.quantity;
      result.count++;
    }
    return result;
  }, { value: 0, count: 0 });
  const count = visible.length === all.length ? String(all.length) : visible.length + ' of ' + all.length;
  $('#summary').textContent = count + (all.length === 1 ? ' item' : ' items')
    + (totals.count ? ' · ' + formatPrice(totals.value) + ' still wanted' : '');
  $('#items').replaceChildren(...visible.map(card));
  $('#empty').hidden = visible.length !== 0;
  $('#empty').textContent = all.length ? 'No items match these filters.' : 'Add your first ' + (section === 'sets' ? 'set' : 'minifig') + '.';
}

function renderThemes(itemsInSection) {
  const byKey = new Map();
  for (const item of itemsInSection) {
    const key = themeKey(item.group);
    if (key && (!byKey.has(key) || item.themeInfo?.source === 'bricklink')) byKey.set(key, item.group.trim());
  }
  for (const key of selectedThemes) {
    if (!byKey.has(key)) selectedThemes.delete(key);
  }
  const themes = [...byKey].sort((a, b) => a[1].localeCompare(b[1]));
  const list = $('#theme-tags');
  const signature = JSON.stringify(themes);
  if (list.dataset.themes !== signature) {
    list.replaceChildren(...themes.map(([key, title]) => {
      const button = node('button', 'theme-tag', title);
      button.type = 'button';
      button.dataset.key = key;
      button.addEventListener('click', () => {
        if (selectedThemes.has(key)) selectedThemes.delete(key);
        else selectedThemes.add(key);
        render();
      });
      return button;
    }));
    list.dataset.themes = signature;
  }
  for (const button of list.children) {
    button.setAttribute('aria-pressed', String(selectedThemes.has(button.dataset.key)));
  }
  const showPriority = section === 'minifigs';
  $('#priority-filters').hidden = !showPriority;
  $('#theme-filters').hidden = !themes.length;
  $('#theme-sidebar').hidden = !showPriority && !themes.length;
  $('#catalogue-layout').classList.toggle('has-sidebar', showPriority || themes.length > 0);
}

function switchSection() {
  closeSortMenu();
  section = location.hash === '#sets' ? 'sets' : 'minifigs';
  $('#items').dataset.section = section;
  const addLabel = section === 'sets' ? 'Add set' : 'Add minifig';
  $('#add').setAttribute('aria-label', addLabel);
  $('#add').title = addLabel;
  $('#status-filter').parentElement.hidden = section === 'minifigs';
  $('#search').placeholder = 'Search name, ID or theme…';
  for (const link of document.querySelectorAll('[data-section]')) {
    if (link.dataset.section === section) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('#search').value = '';
  selectedThemes.clear();
  $('#priority-filter').checked = false;
  $('#status-filter').value = '';
  render();
}

function field(name) { return form.elements.namedItem(name); }

function openEditor(item = null) {
  editing = item;
  draftImage = item?.image || '';
  draftPriceInfo = item?.priceInfo;
  draftThemeInfo = item?.themeInfo;
  form.reset();
  feedback.textContent = '';
  idInput.readOnly = Boolean(item);
  const isSet = section === 'sets';
  const showImport = !item && !isSet;
  recentMinifigs.hidden = !showImport;
  editorFields.hidden = showImport;
  $('#bricklink-import').hidden = !showImport;
  setImportEntry(false);
  importCode.value = '';
  importPreview.hidden = true;
  importPreview.removeAttribute('src');
  lookupButton.hidden = !hasLocalCatalogue || showImport || (Boolean(item) && isSet);
  lookupButton.textContent = item ? 'Get BrickLink theme' : 'Get details';
  if (!item && !hasLocalCatalogue && !showImport) feedback.textContent = 'Enter the catalogue ID and name to add this item.';
  $('#remove').hidden = !item;
  $('#status-field').hidden = !isSet;
  $('#priority-field').hidden = isSet;
  $('#price-label').textContent = isSet ? 'Unit price (€)' : 'BrickLink price (€)';
  field('price').readOnly = !isSet;
  field('price').placeholder = !isSet && !hasLocalCatalogue && item ? 'Import a price from the local wishlist' : '';
  $('#refresh-price').hidden = isSet || !hasLocalCatalogue;
  $('#editor-title').textContent = (item ? 'Edit ' : 'Add ') + (isSet ? 'set' : 'minifig');
  $('#id-label').textContent = isSet ? 'LEGO set ID' : 'BrickLink ID';
  idInput.placeholder = isSet ? 'e.g. 10300' : 'e.g. sw0971';
  const values = item ?? { id: '', name: '', group: '', status: 'wanted', price: '', quantity: 1, notes: '' };
  for (const name of ['id', 'name', 'group', 'price', 'quantity', 'notes']) field(name).value = values[name] ?? '';
  field('status').value = values.status ?? 'wanted';
  field('priority').checked = Boolean(item?.priority);
  editor.showModal();
  if (showImport) showRecentMinifigs();
  (item ? field('name') : showImport ? importButton : idInput).focus();
  if (item && !isSet && hasLocalCatalogue && item.price === null) refreshPrice();
}

function updateRecentSelection() {
  const count = recentList.querySelectorAll('input:checked').length;
  const add = $('#add-recent');
  add.disabled = !count;
  add.textContent = count ? 'Add selected (' + count + ')' : 'Add selected';
}

async function showRecentMinifigs() {
  recentList.replaceChildren();
  updateRecentSelection();
  $('#recent-source').textContent = 'Loading recent minifigs…';
  try {
    recentCatalogue ||= fetch('./recent-minifigs.json', { cache: 'no-cache' })
      .then(response => {
        if (!response.ok) throw Error('Catalogue unavailable');
        return response.json();
      });
    const catalogue = await recentCatalogue;
    if (!editor.open || recentMinifigs.hidden) return;
    const existing = new Set(items.filter(item => item.type === 'minifigs').map(item => item.id));
    const sourceLink = node('a', '', 'BrickLink Newest Items');
    sourceLink.href = 'https://www.bricklink.com/catalogList.asp?catType=M&pg=1&sortAsc=D&sortBy=D&v=2';
    sourceLink.target = '_blank';
    sourceLink.rel = 'noopener noreferrer';
    $('#recent-source').replaceChildren('Checked ' + catalogue.checkedOn + ' · ', sourceLink);
    recentList.replaceChildren(...catalogue.items.map(entry => {
      const item = { ...entry, type: 'minifigs' };
      const row = node('label', 'recent-row');
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.value = item.id;
      checkbox.disabled = existing.has(item.id);
      const description = node('span', 'recent-description');
      description.append(node('strong', '', decodeBrickLinkName(item.name)),
        node('span', 'card-meta', [item.id, item.group, checkbox.disabled ? 'Already added' : ''].filter(Boolean).join(' · ')));
      row.append(checkbox, itemPhoto(item), description);
      return row;
    }));
  } catch {
    recentCatalogue = undefined;
    if (editor.open && !recentMinifigs.hidden) $('#recent-source').textContent = 'Recent catalogue unavailable. Use the import pill or enter an ID manually.';
  }
}

function decodeBrickLinkName(name) {
  const decoder = document.createElement('textarea');
  decoder.innerHTML = name;
  return decoder.value;
}

recentList.addEventListener('change', updateRecentSelection);
$('#manual-entry').addEventListener('click', () => {
  recentMinifigs.hidden = true;
  editorFields.hidden = false;
  idInput.focus();
});
$('#add-recent').addEventListener('click', async () => {
  const selected = new Set([...recentList.querySelectorAll('input:checked')].map(input => input.value));
  if (!selected.size || !recentCatalogue) return;
  const catalogue = await recentCatalogue;
  const existing = new Set(items.filter(item => item.type === 'minifigs').map(item => item.id));
  const added = catalogue.items.filter(item => selected.has(item.id) && !existing.has(item.id)).map(item => ({
    type: 'minifigs', id: item.id, name: decodeBrickLinkName(item.name), group: item.group, image: item.image,
    collectionState: 'wishlist', priority: false, quantity: 1, notes: '', price: null, addedAt: Date.now()
  }));
  try {
    persist([...added, ...items]);
    editor.close();
    render();
    $('#notice').textContent = added.length + (added.length === 1 ? ' minifig added.' : ' minifigs added.');
  } catch {
    feedback.textContent = 'Your browser could not save the wishlist.';
  }
});

function normalizedId() {
  const id = idInput.value.trim().toLowerCase();
  return section === 'sets' ? id.replace(/-1$/, '') : id;
}

function validateId() {
  if (patterns[section].test(normalizedId())) return true;
  feedback.textContent = 'Enter a valid ' + (section === 'sets' ? 'LEGO set ID.' : 'BrickLink ID.');
  idInput.focus();
  return false;
}

function setImportEntry(open) {
  importEntry.hidden = !open;
  importButton.hidden = open;
  importButton.setAttribute('aria-expanded', String(open));
}

function hostedBrickLinkLookup(code, signal) {
  const popup = window.open(collectorOrigin + '/wishlist-bricklink.html', 'wishlist-bricklink', 'popup,width=460,height=240');
  if (!popup) return Promise.reject(Error('Allow the CMCollector popup and try the import again.'));
  return new Promise((resolve, reject) => {
    function finish(error, item) {
      clearTimeout(timeout);
      clearInterval(checkClosed);
      window.removeEventListener('message', receive);
      signal.removeEventListener('abort', abort);
      popup.close();
      if (error) reject(error);
      else resolve(item);
    }
    function abort() { finish(new DOMException('Import cancelled', 'AbortError')); }
    function receive(event) {
      if (event.origin !== collectorOrigin || event.source !== popup) return;
      const item = event.data;
      if (item?.type === 'wishlist-bricklink-ready') {
        popup.postMessage({ type: 'wishlist-bricklink-lookup', code }, collectorOrigin);
      } else if (item?.type === 'wishlist-bricklink-result' && item.code === code) {
        finish(item.error ? Error(item.error) : null, item);
      }
    }
    const timeout = setTimeout(() => finish(Error('CMCollector lookup timed out. Try again.')), 40000);
    const checkClosed = setInterval(() => {
      if (popup.closed) finish(Error('The CMCollector popup was closed.'));
    }, 500);
    window.addEventListener('message', receive);
    signal.addEventListener('abort', abort, { once: true });
  });
}

async function lookupCatalogue(code, signal) {
  const query = new URLSearchParams({ type: section, id: code });
  const response = await fetch('./api/lookup?' + query, { signal });
  const item = await response.json();
  if (!response.ok) throw Error(item.error);
  return item;
}

async function lookup({ fromImport = false } = {}) {
  if (!fromImport && !validateId()) return;
  const code = fromImport ? importCode.value.trim().toLowerCase() : normalizedId();
  if (fromImport && !patterns.minifigs.test(code)) {
    feedback.textContent = 'Enter a valid BrickLink ID.';
    importCode.focus();
    return;
  }
  if (fromImport && !hasLocalCatalogue && !/^sw\d+[a-z]?$/.test(code)) {
    feedback.textContent = 'CMCollector’s hosted import accepts Star Wars IDs. Enter other themes manually or use the local app.';
    return;
  }
  const request = new AbortController();
  lookupRequest?.abort();
  lookupRequest = request;
  const button = fromImport ? importSubmit : lookupButton;
  button.disabled = true;
  feedback.textContent = 'Looking up catalogue details…';
  try {
    const item = fromImport && !hasLocalCatalogue
      ? await hostedBrickLinkLookup(code, request.signal)
      : await lookupCatalogue(code, request.signal);
    if (request.signal.aborted) return;
    if (fromImport) {
      priceRequest?.abort();
      idInput.value = code;
      field('group').value = '';
      field('price').value = '';
      draftThemeInfo = undefined;
      draftPriceInfo = undefined;
      if (typeof item.image === 'string' && item.image.startsWith('https://')) importPreview.src = item.image;
      else importPreview.removeAttribute('src');
      importPreview.hidden = !importPreview.hasAttribute('src');
      recentMinifigs.hidden = true;
      editorFields.hidden = false;
      setImportEntry(false);
      importButton.focus();
    }
    if (!editing) {
      field('name').value = section === 'minifigs' ? decodeBrickLinkName(item.name) : item.name;
    }
    if (item.group && (section === 'minifigs' || !field('group').value)) {
      field('group').value = item.group;
      if (section === 'minifigs') draftThemeInfo = { source: 'bricklink', retrievedAt: new Date().toISOString() };
    }
    if (!field('price').value && item.price != null) {
      field('price').value = Number(item.price).toFixed(2);
      if (fromImport && !hasLocalCatalogue) {
        draftPriceInfo = { condition: 'new', retrievedAt: item.retrievedAt };
      }
    }
    if (!editing) draftImage = item.image || '';
    feedback.textContent = section === 'minifigs' && !item.group
      ? 'BrickLink theme unavailable. You can enter it manually.'
      : 'Details found. Review them and save when ready.';
    if (section === 'minifigs' && !editing && hasLocalCatalogue) refreshPrice();
  } catch (error) {
    if (!request.signal.aborted) feedback.textContent = error.message || 'Lookup failed. Enter the name manually.';
  } finally {
    button.disabled = false;
  }
}

async function refreshPrice() {
  if (!validateId()) return;
  priceRequest?.abort();
  const request = new AbortController();
  priceRequest = request;
  const button = $('#refresh-price');
  button.disabled = true;
  feedback.textContent = 'Getting BrickLink price…';
  try {
    const query = new URLSearchParams({ id: normalizedId() });
    const response = await fetch('./api/minifig-price?' + query, { signal: request.signal });
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    if (request.signal.aborted) return;
    draftPriceInfo = { condition: result.priceCondition, retrievedAt: result.retrievedAt };
    field('price').value = result.averagePrice?.toFixed(2) ?? '';
    feedback.textContent = result.averagePrice === null
      ? 'No BrickLink sales price found.'
      : 'BrickLink average sold price over six months (' + result.priceCondition + ', EUR).';
  } catch (error) {
    if (!request.signal.aborted) feedback.textContent = error.message;
  } finally {
    if (priceRequest === request) button.disabled = false;
  }
}

$('#refresh-price').addEventListener('click', refreshPrice);
importButton.addEventListener('click', () => {
  setImportEntry(true);
  importCode.focus();
});
importSubmit.addEventListener('click', () => lookup({ fromImport: true }));
importCode.addEventListener('input', () => {
  lookupRequest?.abort();
  feedback.textContent = '';
});
importCode.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  if (!importSubmit.disabled) importSubmit.click();
});
importPreview.addEventListener('error', () => { importPreview.hidden = true; });
field('group').addEventListener('input', () => { draftThemeInfo = undefined; });
idInput.addEventListener('input', () => {
  lookupRequest?.abort();
  priceRequest?.abort();
  if (section === 'minifigs') {
    if (draftThemeInfo) field('group').value = '';
    draftThemeInfo = undefined;
    draftPriceInfo = undefined;
    field('price').value = '';
  }
  draftImage = '';
  importPreview.hidden = true;
  feedback.textContent = '';
});
idInput.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing && !editing && hasLocalCatalogue) {
    event.preventDefault();
    lookup();
  }
});
lookupButton.addEventListener('click', () => lookup());
$('#cancel').addEventListener('click', () => {
  if (!importEntry.hidden) {
    lookupRequest?.abort();
    setImportEntry(false);
    importButton.focus();
  } else {
    editor.close();
  }
});
$('#close-detail').addEventListener('click', () => detail.close());
editor.addEventListener('close', () => {
  lookupRequest?.abort();
  priceRequest?.abort();
  lookupButton.disabled = false;
});

form.addEventListener('submit', event => {
  event.preventDefault();
  if (editorFields.hidden) return;
  if (!validateId()) return;
  const id = normalizedId();
  const name = field('name').value.trim();
  if (!name) {
    feedback.textContent = 'Enter a name.';
    field('name').focus();
    return;
  }
  if (!editing && items.some(item => item.type === section && item.id === id)) {
    feedback.textContent = 'That ID is already on this wishlist. Edit it to change its details or quantity.';
    return;
  }
  const item = normalizeItem({
    type: section, id, name, image: draftImage, group: field('group').value.trim(),
    status: section === 'sets' ? field('status').value : undefined,
    priority: section === 'minifigs' ? field('priority').checked : undefined,
    collectionState: section === 'minifigs' ? editing?.collectionState ?? 'wishlist' : undefined,
    price: field('price').value === '' ? null : field('price').valueAsNumber,
    priceInfo: section === 'minifigs' ? draftPriceInfo : undefined,
    themeInfo: section === 'minifigs' ? draftThemeInfo : undefined,
    quantity: field('quantity').valueAsNumber, notes: field('notes').value.trim(),
    addedAt: editing ? editing.addedAt : Date.now()
  });
  try {
    persist(editing ? items.map(old => old === editing ? item : old) : [item, ...items]);
    editor.close();
    render();
    $('#notice').textContent = item.name + ' saved.';
  } catch {
    feedback.textContent = 'Your browser could not save the wishlist.';
  }
});

$('#remove').addEventListener('click', () => {
  if (!editing || !confirm('Remove ' + editing.name + ' from your wishlist?')) return;
  try {
    persist(items.filter(item => item !== editing));
    editor.close();
    render();
    $('#notice').textContent = editing.name + ' removed.';
  } catch {
    feedback.textContent = 'Your browser could not save the wishlist.';
  }
});

$('#add').addEventListener('click', () => openEditor());
$('#search').addEventListener('input', render);
$('#priority-filter').addEventListener('change', render);
$('.toolbar').addEventListener('change', render);

function updateSortMenu() {
  $('#sort-label').textContent = sortFields[sortField];
  $('#sort-toggle').setAttribute('aria-label', 'Sort items by ' + sortFields[sortField]);
  $('#reverse-sort').setAttribute('aria-label', 'Reverse sort order, currently ' + (sortDirection === 'asc' ? 'ascending' : 'descending'));
  for (const button of $('#sort-menu').querySelectorAll('button')) {
    const active = button.dataset.sortField === sortField || button.dataset.sortDirection === sortDirection;
    button.setAttribute('aria-checked', String(active));
    button.tabIndex = -1;
  }
}

function closeSortMenu() {
  $('#sort-menu').hidden = true;
  $('#sort-toggle').setAttribute('aria-expanded', 'false');
}

function applySort() {
  try { localStorage.setItem('lego-wishlist-sort', JSON.stringify([sortField, sortDirection])); } catch { /* Sorting still applies. */ }
  updateSortMenu();
  closeSortMenu();
  render();
}

function openSortMenu() {
  $('#sort-menu').hidden = false;
  $('#sort-toggle').setAttribute('aria-expanded', 'true');
  $('#sort-menu').querySelector('[data-sort-field="' + sortField + '"]').focus();
}

$('#sort-toggle').addEventListener('click', () => {
  if ($('#sort-menu').hidden) openSortMenu();
  else closeSortMenu();
});
$('#sort-toggle').addEventListener('keydown', event => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  openSortMenu();
});
$('#reverse-sort').addEventListener('click', () => {
  sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
  applySort();
});
$('#sort-menu').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  sortField = button.dataset.sortField || sortField;
  sortDirection = button.dataset.sortDirection || sortDirection;
  applySort();
  $('#sort-toggle').focus();
});
$('#sort-menu').addEventListener('keydown', event => {
  const buttons = [...event.currentTarget.querySelectorAll('button')];
  const index = buttons.indexOf(document.activeElement);
  const offsets = { ArrowDown: 1, ArrowUp: -1 };
  if (event.key === 'Escape') {
    event.preventDefault();
    closeSortMenu();
    $('#sort-toggle').focus();
  } else if (event.key === 'Home' || event.key === 'End' || Object.hasOwn(offsets, event.key)) {
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + offsets[event.key] + buttons.length) % buttons.length;
    buttons[next].focus();
  }
});
document.addEventListener('click', event => {
  if (!event.target.closest('.sort-control')) closeSortMenu();
});
$('.sort-control').addEventListener('focusout', event => {
  if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closeSortMenu();
});
$('.view-buttons').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  setView(button.dataset.view);
  try { localStorage.setItem('lego-wishlist-view', button.dataset.view); } catch { /* The view still applies. */ }
});
window.addEventListener('hashchange', () => {
  if (editor.open) editor.close();
  if (detail.open) detail.close();
  $('#notice').textContent = '';
  switchSection();
});
$('#theme').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(theme);
  try { localStorage.setItem('lego-wishlist-theme', theme); } catch { /* Theme still applies for this visit. */ }
});
options($('#status-filter'), [['', 'All statuses'], ...Object.entries(statuses)]);
options($('#edit-status'), Object.entries(statuses));

$('#export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'lego-wishlist.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
const importFile = $('#import-file');
$('#import').addEventListener('click', () => importFile.click());

function importBrickLinkPrices(prices) {
  if (!Array.isArray(prices) || !prices.every(row => row && typeof row.id === 'string'
    && patterns.minifigs.test(row.id) && Number.isFinite(row.price) && row.price >= 0
    && ['new', 'used'].includes(row.condition) && Number.isFinite(Date.parse(row.retrievedAt)))) {
    throw Error('Choose a valid BrickLink price export.');
  }
  const byId = new Map(prices.map(row => [row.id, row]));
  let updated = 0;
  const next = items.map(item => {
    const row = item.type === 'minifigs' && byId.get(item.id);
    if (!row || Date.parse(row.retrievedAt) <= (Date.parse(item.priceInfo?.retrievedAt) || 0)) return item;
    updated++;
    return { ...item, price: row.price, priceInfo: { condition: row.condition, retrievedAt: row.retrievedAt } };
  });
  if (updated) persist(next);
  return updated;
}

function importBrickLinkThemes(themes) {
  if (!Array.isArray(themes) || !themes.every(row => row && typeof row.id === 'string'
    && patterns.minifigs.test(row.id) && typeof row.theme === 'string' && row.theme.trim()
    && row.theme.length <= 100 && Number.isFinite(Date.parse(row.retrievedAt)))) {
    throw Error('Choose a valid BrickLink theme export.');
  }
  const byId = new Map(themes.map(row => [row.id, row]));
  let updated = 0;
  const next = items.map(item => {
    const row = item.type === 'minifigs' && byId.get(item.id);
    if (!row || Date.parse(row.retrievedAt) <= (Date.parse(item.themeInfo?.retrievedAt) || 0)) return item;
    updated++;
    return { ...item, group: row.theme.trim(), themeInfo: { source: 'bricklink', retrievedAt: row.retrievedAt } };
  });
  if (updated) persist(next);
  return updated;
}

importFile.addEventListener('change', async () => {
  const file = importFile.files[0];
  if (!file) return;
  importFile.value = '';
  const message = $('#data-feedback');
  try {
    if (file.size > 5_000_000) throw Error('Choose a wishlist export under 5 MB.');
    const data = JSON.parse(await file.text());
    if (data?.type === 'bricklink-prices') {
      const updated = importBrickLinkPrices(data.prices);
      render();
      message.textContent = updated + ' BrickLink prices updated.';
      return;
    }
    if (data?.type === 'bricklink-themes') {
      const updated = importBrickLinkThemes(data.themes);
      render();
      message.textContent = updated + ' BrickLink themes updated.';
      return;
    }
    if (!Array.isArray(data) || !data.every(item => item && Object.hasOwn(patterns, item.type)
      && typeof item.id === 'string' && patterns[item.type].test(item.id)
      && typeof item.name === 'string' && item.name.trim()
      && typeof item.group === 'string' && typeof item.notes === 'string'
      && (item.image == null || typeof item.image === 'string')
      && (item.type === 'sets' ? Object.hasOwn(statuses, item.status)
        : typeof item.priority === 'boolean' || Object.hasOwn(statuses, item.status))
      && Number.isInteger(item.quantity) && item.quantity > 0
      && (item.price === null || (Number.isFinite(item.price) && item.price >= 0)))) {
      throw Error('Choose a valid LEGO Wishlist export.');
    }
    const key = item => item.type + ':' + (item.type === 'sets' ? item.id.replace(/-1$/, '') : item.id);
    const merged = new Map(items.map(item => [key(item), item]));
    const before = merged.size;
    let updatedPrices = 0;
    let updatedThemes = 0;
    for (const item of data.map(normalizeItem)) {
      const current = merged.get(key(item));
      if (!current) {
        merged.set(key(item), item);
      } else if (item.type === 'minifigs') {
        const next = { ...current };
        if (item.price !== null && ['new', 'used'].includes(item.priceInfo?.condition)
          && Date.parse(item.priceInfo.retrievedAt) > (Date.parse(current.priceInfo?.retrievedAt) || 0)) {
          Object.assign(next, { price: item.price, priceInfo: item.priceInfo });
          updatedPrices++;
        }
        if (item.group && item.themeInfo?.source === 'bricklink'
          && Date.parse(item.themeInfo.retrievedAt) > (Date.parse(current.themeInfo?.retrievedAt) || 0)) {
          Object.assign(next, { group: item.group, themeInfo: item.themeInfo });
          updatedThemes++;
        }
        merged.set(key(item), next);
      }
    }
    persist([...merged.values()]);
    render();
    const count = merged.size - before;
    message.textContent = count + ' items imported. ' + updatedPrices + ' prices and ' + updatedThemes + ' themes updated.';
  } catch (error) {
    message.textContent = 'Import failed. ' + error.message;
  }
});

$('#add').disabled = true;
try {
  const [field, direction] = JSON.parse(localStorage.getItem('lego-wishlist-sort') || '[]');
  if (Object.hasOwn(sortFields, field)) sortField = field;
  if (direction === 'desc') sortDirection = direction;
} catch { /* Use default sort preferences. */ }
updateSortMenu();
try {
  setTheme(localStorage.getItem('lego-wishlist-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  setView(localStorage.getItem('lego-wishlist-view') === 'list' ? 'list' : 'grid');
  const synced = JSON.parse(localStorage.getItem(syncStorageKey) || 'null');
  const saved = localStorage.getItem(storageKey);
  if (synced && Array.isArray(synced.items) && Array.isArray(synced.pending)) {
    items = synced.items;
    syncState = { scope: synced.scope, pending: synced.pending };
  } else if (saved !== null) {
    items = JSON.parse(saved);
  } else if (hasLocalCatalogue) {
    const response = await fetch('./api/seed');
    if (!response.ok) throw Error('Could not load the wishlist.');
    persist(await response.json());
  }
  if (!Array.isArray(items)) throw Error('Invalid saved wishlist.');
  items = items.map(normalizeItem);
  $('#add').disabled = false;
  $('#export').disabled = false;
  $('#import').disabled = false;
  if (!hasLocalCatalogue) {
    if (syncState.scope) {
      items = [];
      for (const id of ['add', 'export', 'import']) $('#' + id).disabled = true;
    }
    import('./wishlist-account.js?v=2').then(module => {
      accountApi = module;
      return module.watchAccount(accountChanged, error => { syncStatus.textContent = error.message; });
    }).catch(error => { syncStatus.textContent = error.message; });
  }
} catch {
  items = [];
  $('#notice').textContent = 'The wishlist could not be loaded. Reload to try again.';
}
switchSection();
