const $ = selector => document.querySelector(selector);
const statuses = {
  wanted: 'Wanted', priority: 'Priority', expensive: 'Too expensive',
  acquired: 'Got it', scrapped: 'Scrapped'
};
const currency = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
const storageKey = 'lego-wishlist-v1';
const hasLocalCatalogue = ['127.0.0.1', 'localhost'].includes(location.hostname);
const patterns = {
  minifigs: /^[a-z0-9][a-z0-9_-]{0,39}$/,
  sets: /^\d{1,8}(?:-\d{1,3})?$/
};
const form = $('#form');
const editor = $('#editor');
const detail = $('#detail');
const idInput = $('#catalogue-id');
const lookupButton = $('#lookup');
const feedback = $('#feedback');
let section = 'minifigs';
let items = [];
let editing = null;
let draftImage = '';
let lookupRequest;
let priceRequest;
let draftPriceInfo;

function normalizeItem(item) {
  if (item.type !== 'minifigs') return item;
  const { status, ...minifig } = item;
  let group = minifig.group;
  if (/^priorit(?:y|ário)$/i.test(group)) group = '';
  if (!group && /^sw\d/i.test(item.id)) group = 'Star Wars';
  return { ...minifig, group, priority: minifig.priority ?? status === 'priority' };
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

function persist(next) {
  localStorage.setItem(storageKey, JSON.stringify(next));
  items = next;
}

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
  link.append(icon('open_in_new'));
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
    ['Unit price', item.price === null ? '' : currency.format(item.price)],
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

function card(item) {
  const result = node('article', 'card');
  const imageButton = node('button', 'image-button');
  imageButton.type = 'button';
  imageButton.setAttribute('aria-label', 'View details for ' + item.name);
  imageButton.addEventListener('click', () => openDetail(item));
  const imageWrap = node('div', 'image-wrap');
  const link = catalogueLink(item, 'card-action');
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
  body.append(metadata, name);
  const foot = node('div', 'card-bottom');
  const amount = item.price === null
    ? (item.quantity > 1 ? 'Qty ' + item.quantity : '')
    : item.quantity > 1 ? currency.format(item.price) + ' × ' + item.quantity + ' = ' + currency.format(item.price * item.quantity)
      : currency.format(item.price);
  const edit = node('button', 'card-action');
  edit.type = 'button';
  edit.title = 'Edit item';
  edit.append(icon('edit'));
  edit.setAttribute('aria-label', 'Edit ' + item.name);
  edit.addEventListener('click', () => openEditor(item));
  const actions = node('div', 'card-actions');
  actions.append(edit, link);
  foot.append(node('span', 'amount', amount), actions);
  body.append(foot);
  result.append(imageButton, body);
  return result;
}

function render() {
  const all = items.filter(item => item.type === section);
  const groupFilter = $('#group-filter');
  const group = groupFilter.value;
  const groups = [...new Set(all.map(item => item.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  options(groupFilter, [['', 'All themes'], ...groups.map(name => [name, name])]);
  groupFilter.value = groups.includes(group) ? group : '';
  const query = $('#search').value.trim().toLowerCase();
  const status = $('#status-filter').value;
  const visible = all.filter(item => (!groupFilter.value || item.group === groupFilter.value)
    && (!status || item.status === status)
    && [item.id, item.name, item.group, item.notes].some(value => value.toLowerCase().includes(query)));
  const sorters = {
    name: (a, b) => a.name.localeCompare(b.name),
    price: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity),
    recent: (a, b) => (b.addedAt || 0) - (a.addedAt || 0)
  };
  const sorter = sorters[$('#sort').value];
  if (sorter) visible.sort(sorter);
  const totals = visible.reduce((result, item) => {
    if (item.price !== null && (item.type === 'minifigs' || ['wanted', 'priority', 'expensive'].includes(item.status))) {
      result.value += item.price * item.quantity;
      result.count++;
    }
    return result;
  }, { value: 0, count: 0 });
  const count = visible.length === all.length ? String(all.length) : visible.length + ' of ' + all.length;
  $('#summary').textContent = count + (all.length === 1 ? ' item' : ' items')
    + (totals.count ? ' · ' + currency.format(totals.value) + ' still wanted' : '');
  $('#items').replaceChildren(...visible.map(card));
  $('#empty').hidden = visible.length !== 0;
  $('#empty').textContent = all.length ? 'No items match these filters.' : 'Add your first ' + (section === 'sets' ? 'set' : 'minifig') + '.';
}

function switchSection() {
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
  $('#group-filter').value = '';
  $('#status-filter').value = '';
  render();
}

function field(name) { return form.elements.namedItem(name); }

function openEditor(item = null) {
  editing = item;
  draftImage = item?.image || '';
  draftPriceInfo = item?.priceInfo;
  form.reset();
  feedback.textContent = '';
  idInput.readOnly = Boolean(item);
  lookupButton.hidden = Boolean(item) || !hasLocalCatalogue;
  if (!item && !hasLocalCatalogue) feedback.textContent = 'Enter the catalogue ID and name to add this item.';
  $('#remove').hidden = !item;
  const isSet = section === 'sets';
  $('#status-field').hidden = !isSet;
  $('#priority-field').hidden = isSet;
  $('#price-label').textContent = isSet ? 'Unit price (€)' : 'BrickLink price (€)';
  field('price').readOnly = !isSet;
  field('price').placeholder = !isSet && !hasLocalCatalogue ? 'Import a price from the local wishlist' : '';
  $('#refresh-price').hidden = isSet || !hasLocalCatalogue;
  $('#editor-title').textContent = (item ? 'Edit ' : 'Add ') + (isSet ? 'set' : 'minifig');
  $('#id-label').textContent = isSet ? 'LEGO set ID' : 'BrickLink ID';
  idInput.placeholder = isSet ? 'e.g. 10300' : 'e.g. sw0971';
  const values = item ?? { id: '', name: '', group: '', status: 'wanted', price: '', quantity: 1, notes: '' };
  for (const name of ['id', 'name', 'group', 'price', 'quantity', 'notes']) field(name).value = values[name] ?? '';
  field('status').value = values.status ?? 'wanted';
  field('priority').checked = Boolean(item?.priority);
  editor.showModal();
  (item ? field('name') : idInput).focus();
  if (item && !isSet && hasLocalCatalogue && item.price === null) refreshPrice();
}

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

async function lookup() {
  if (!validateId()) return;
  const request = new AbortController();
  lookupRequest?.abort();
  lookupRequest = request;
  lookupButton.disabled = true;
  feedback.textContent = 'Looking up catalogue details…';
  try {
    const query = new URLSearchParams({ type: section, id: normalizedId() });
    const response = await fetch('./api/lookup?' + query, { signal: request.signal });
    const item = await response.json();
    if (!response.ok) throw Error(item.error);
    if (request.signal.aborted) return;
    field('name').value = item.name;
    if (!field('group').value && item.group) field('group').value = item.group;
    if (!field('price').value && item.price != null) field('price').value = item.price;
    draftImage = item.image || '';
    feedback.textContent = 'Details found. Review them and save when ready.';
    if (section === 'minifigs') refreshPrice();
  } catch (error) {
    if (!request.signal.aborted) feedback.textContent = error.message || 'Lookup failed. Enter the name manually.';
  } finally {
    if (lookupRequest === request) lookupButton.disabled = false;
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
idInput.addEventListener('input', () => {
  lookupRequest?.abort();
  priceRequest?.abort();
  if (section === 'minifigs') {
    draftPriceInfo = undefined;
    field('price').value = '';
  }
  draftImage = '';
  feedback.textContent = '';
});
idInput.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing && !editing && hasLocalCatalogue) {
    event.preventDefault();
    lookup();
  }
});
lookupButton.addEventListener('click', lookup);
$('#cancel').addEventListener('click', () => editor.close());
$('#close-detail').addEventListener('click', () => detail.close());
editor.addEventListener('close', () => {
  lookupRequest?.abort();
  priceRequest?.abort();
  lookupButton.disabled = false;
});

form.addEventListener('submit', event => {
  event.preventDefault();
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
    price: field('price').value === '' ? null : field('price').valueAsNumber,
    priceInfo: section === 'minifigs' ? draftPriceInfo : undefined,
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
$('.toolbar').addEventListener('change', render);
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
importFile.addEventListener('change', async () => {
  const file = importFile.files[0];
  if (!file) return;
  importFile.value = '';
  const message = $('#data-feedback');
  try {
    if (file.size > 5_000_000) throw Error('Choose a wishlist export under 5 MB.');
    const data = JSON.parse(await file.text());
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
    for (const item of data.map(normalizeItem)) {
      const current = merged.get(key(item));
      if (!current) {
        merged.set(key(item), item);
      } else if (item.type === 'minifigs' && item.price !== null
        && ['new', 'used'].includes(item.priceInfo?.condition)
        && Date.parse(item.priceInfo.retrievedAt) > (Date.parse(current.priceInfo?.retrievedAt) || 0)) {
        merged.set(key(item), { ...current, price: item.price, priceInfo: item.priceInfo });
        updatedPrices++;
      }
    }
    persist([...merged.values()]);
    render();
    const count = merged.size - before;
    message.textContent = count + ' items imported. ' + updatedPrices + ' BrickLink prices updated.';
  } catch (error) {
    message.textContent = 'Import failed. ' + error.message;
  }
});

$('#add').disabled = true;
try {
  setTheme(localStorage.getItem('lego-wishlist-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const saved = localStorage.getItem(storageKey);
  if (saved !== null) {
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
} catch {
  items = [];
  $('#notice').textContent = 'The wishlist could not be loaded. Reload to try again.';
}
switchSection();
