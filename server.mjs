import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { authorization } from './bricklink-auth.mjs';
import { lookupMinifigurePrice } from './bricklink-price.mjs';

for (const name of ['bricklink', 'brickset']) {
  for (const prefix of ['./', '../']) {
    try { process.loadEnvFile(new URL(prefix + '.env.' + name, import.meta.url)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

const seed = await readFile(new URL('wishlist-seed.json', import.meta.url), 'utf8')
  .then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
const catalog = await readFile(new URL('brickset-catalog.jsonl', import.meta.url), 'utf8')
  .then(contents => new Map(contents.trim().split('\n').filter(Boolean).map(line => {
    const [id, name, group, imageFile, price] = JSON.parse(line);
    const file = imageFile && (/\.[a-z0-9]+$/i.test(imageFile) ? imageFile : imageFile + '.jpg');
    const image = file ? 'https://images.brickset.com/sets/images/' + encodeURIComponent(file) : '';
    return [id, { id, name, group, image, price }];
  }))).catch(error => {
    if (error.code === 'ENOENT') return new Map();
    throw error;
  });
const files = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/recent-minifigs.json': ['recent-minifigs.json', 'application/json'],
  '/figure.svg': ['figure.svg', 'image/svg+xml']
};
const credentials = {
  consumerKey: process.env.BRICKLINK_CONSUMER_KEY,
  consumerSecret: process.env.BRICKLINK_CONSUMER_SECRET,
  token: process.env.BRICKLINK_TOKEN,
  tokenSecret: process.env.BRICKLINK_TOKEN_SECRET
};
const prices = new Map();
const themes = new Map();

async function findMinifigTheme(categoryId) {
  if (!Number.isInteger(categoryId) || categoryId <= 0) return '';
  if (themes.has(categoryId)) return themes.get(categoryId);
  const url = 'https://api.bricklink.com/api/store/v1/categories/' + categoryId;
  const response = await fetch(url, {
    headers: { Authorization: authorization(url, credentials) },
    signal: AbortSignal.timeout(12000)
  });
  const { meta, data } = await response.json();
  if (!response.ok || Number(meta?.code) !== 200 || typeof data?.category_name !== 'string') {
    throw Error('BrickLink theme lookup is unavailable.');
  }
  const theme = data.category_name.trim();
  themes.set(categoryId, theme);
  return theme;
}

async function findMinifigPrice(id) {
  const cached = prices.get(id);
  if (cached?.expires > Date.now()) return cached.result;
  const result = await lookupMinifigurePrice(id, credentials);
  prices.set(id, { result, expires: Date.now() + 86400000 });
  return result;
}

async function findMinifig(id) {
  if (!Object.values(credentials).every(Boolean)) throw Error('BrickLink credentials are required.');
  const url = 'https://api.bricklink.com/api/store/v1/items/MINIFIG/' + encodeURIComponent(id);
  const response = await fetch(url, {
    headers: { Authorization: authorization(url, credentials) },
    signal: AbortSignal.timeout(12000)
  });
  const { meta, data } = await response.json();
  if (Number(meta?.code) === 404 || response.status === 404) return null;
  if (!response.ok || Number(meta?.code) !== 200 || !data?.name) throw Error('BrickLink lookup is unavailable.');
  const group = await findMinifigTheme(data.category_id).catch(() => '');
  return { id, name: data.name, group, image: data.image_url ? new URL(data.image_url, 'https://www.bricklink.com').href.replace(/^http:/, 'https:') : '' };
}

async function findSet(id) {
  const apiKey = process.env.BRICKSET_API_KEY;
  if (!apiKey) throw Error('Brickset credentials are required.');
  const number = id.includes('-') ? id : id + '-1';
  const response = await fetch('https://brickset.com/api/v3.asmx/getSets', {
    method: 'POST',
    body: new URLSearchParams({ apiKey, userHash: process.env.BRICKSET_USER_HASH || '', params: JSON.stringify({ setNumber: number }) }),
    signal: AbortSignal.timeout(12000)
  });
  const result = await response.json();
  if (!response.ok || result.status !== 'success') throw Error('Brickset lookup is unavailable.');
  const item = result.sets?.find(set => `${set.number}-${set.numberVariant}` === number);
  if (!item) return null;
  return { id: number.replace(/-1$/, ''), name: item.name, group: item.theme, image: item.image?.imageURL || '', price: item.LEGOCom?.DE?.retailPrice ?? null };
}

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

export const server = createServer(async (request, response) => {
  const activePort = server.address().port;
  const allowedHosts = new Set([`localhost:${activePort}`, `127.0.0.1:${activePort}`]);
  if (!allowedHosts.has(request.headers.host) || request.method !== 'GET') return json(response, 403, { error: 'Forbidden' });
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/api/seed') return json(response, 200, seed);
  if (url.pathname === '/api/minifig-price') {
    const id = (url.searchParams.get('id') || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id)) return json(response, 400, { error: 'Enter a valid BrickLink ID.' });
    if (!Object.values(credentials).every(Boolean)) return json(response, 503, { error: 'BrickLink credentials are required.' });
    try { return json(response, 200, await findMinifigPrice(id)); }
    catch (error) {
      return json(response, error.rateLimited ? 429 : 502, {
        error: error.rateLimited ? 'BrickLink rate limit reached. Try again later.' : 'BrickLink prices are temporarily unavailable.'
      });
    }
  }
  if (url.pathname === '/api/lookup') {
    const type = url.searchParams.get('type');
    let id = (url.searchParams.get('id') || '').trim().toLowerCase();
    const isSet = type === 'sets';
    const pattern = isSet ? /^\d{1,8}(?:-\d{1,3})?$/ : /^[a-z0-9][a-z0-9_-]{0,39}$/;
    if (!['sets', 'minifigs'].includes(type) || !pattern.test(id)) return json(response, 400, { error: 'Enter a valid catalogue ID.' });
    if (isSet) id = id.replace(/-1$/, '');
    if (isSet && catalog.has(id)) return json(response, 200, catalog.get(id));
    const saved = isSet && seed.find(item => item.type === type && item.id === id);
    if (saved) return json(response, 200, { id, name: saved.name, image: saved.image, group: saved.group });
    try {
      const item = await (isSet ? findSet(id) : findMinifig(id));
      return item ? json(response, 200, item) : json(response, 404, { error: 'That ID was not found. Check the ID or enter the name manually.' });
    } catch (error) {
      const message = error.message.endsWith('credentials are required.') ? error.message : 'The catalogue could not be reached.';
      return json(response, 502, { error: message + ' You can enter the name manually.' });
    }
  }
  const file = Object.hasOwn(files, url.pathname) && files[url.pathname];
  if (!file) return json(response, 404, { error: 'Not found' });
  try {
    const content = await readFile(new URL(file[0], import.meta.url));
    response.writeHead(200, { 'Content-Type': file[1] + '; charset=utf-8' });
    response.end(content);
  } catch {
    json(response, 500, { error: 'File unavailable' });
  }
});
const port = Number(process.env.WISHLIST_PORT || 4177);
server.listen(port, '127.0.0.1', () => console.log(`LEGO Wishlist · http://127.0.0.1:${server.address().port}/`));
