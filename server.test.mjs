import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const live = process.env.WISHLIST_LIVE_TEST === '1' || process.argv.includes('--live');
const clientFetch = globalThis.fetch;
if (!live) {
  process.env.BRICKLINK_CONSUMER_KEY ||= 'test';
  process.env.BRICKLINK_CONSUMER_SECRET ||= 'test';
  process.env.BRICKLINK_TOKEN ||= 'test';
  process.env.BRICKLINK_TOKEN_SECRET ||= 'test';
  process.env.BRICKSET_API_KEY ||= 'test';
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'api.bricklink.com') {
      if (url.pathname.endsWith('/categories/123')) {
        return Response.json({ meta: { code: 200 }, data: { category_id: 123, category_name: 'Collectible Minifigures' } });
      }
      if (url.pathname.endsWith('/price')) {
        assert.match(url.pathname, /\/MINIFIG\/col001\/price$/);
        assert.equal(url.searchParams.get('guide_type'), 'sold');
        assert.equal(url.searchParams.get('currency_code'), 'EUR');
        const used = url.searchParams.get('new_or_used') === 'U';
        return Response.json({ meta: { code: 200 }, data: { currency_code: 'EUR', total_quantity: used ? 3 : 0, avg_price: used ? '12.34' : '0' } });
      }
      assert.match(url.pathname, /\/MINIFIG\/col001$/);
      assert.match(options.headers.Authorization, /^OAuth /);
      return Response.json({ meta: { code: 200 }, data: { name: 'Test minifig', category_id: 123, image_url: '//img.bricklink.com/example.png' } });
    }
    assert.equal(url.hostname, 'brickset.com');
    assert.equal(JSON.parse(options.body.get('params')).setNumber, '99999999-1');
    return Response.json({ status: 'success', sets: [
      { number: '99999999', numberVariant: 2, name: 'Different variant' },
      { number: '99999999', numberVariant: 1, name: 'Test set' }
    ] });
  };
}
process.env.WISHLIST_PORT = '0';
const { server } = await import('./server.mjs');
if (!server.listening) await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;

test('a restored account loads Sheets and acknowledges its pending changes', async () => {
  const source = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  const sync = source.slice(source.indexOf('async function syncWishlist()'), source.indexOf('function ownsCachedWishlist'));
  const pending = { operation: 'queued-edit' };
  const item = { id: 'sw001', type: 'minifigs' };
  const writes = [];
  const context = {
    accountUser: { uid: 'user' },
    syncState: { scope: 'user:sheet', pending: [pending] },
    syncRequest: null,
    legacyTransfer: undefined,
    syncStatus: {},
    collectorLink: {},
    ownsCachedWishlist: () => true,
    accountApi: {
      async syncAccount(user, data) {
        assert.equal(user.uid, 'user');
        assert.equal(data.pending[0], pending);
        return { items: [item], scope: 'user:sheet' };
      }
    },
    normalizeItem: value => value,
    applyPending: items => items,
    saveWishlist(items, state) {
      writes.push(items);
      context.syncState = state;
    },
    render() {}
  };
  await vm.runInNewContext(sync + '\nsyncWishlist()', context);
  assert.equal(context.syncStatus.textContent, 'Saved to Google Sheets.');
  assert.equal(writes[0][0], item);
  assert.equal(context.syncState.pending.length, 0);
});

test('wishlist pages, imported data, and both catalogue lookups', async () => {
  try {
    const page = await clientFetch(origin);
    assert.match(await page.text(), /LEGO Wishlist/);
    const seed = await clientFetch(origin + '/api/seed');
    assert.ok(Array.isArray(await seed.json()));
    assert.equal((await clientFetch(origin + '/.env.bricklink')).status, 404);
    assert.equal((await clientFetch(origin + '/api/lookup?type=sets&id=nope')).status, 400);
    const priceResponse = await clientFetch(origin + '/api/minifig-price?id=col001');
    const price = await priceResponse.json();
    assert.equal(priceResponse.status, 200, price.error);
    if (!live) {
      assert.equal(price.averagePrice, 12.34);
      assert.equal(price.priceCondition, 'used');
    }
    for (const [type, id, expected] of [['minifigs', 'col001', 'Test minifig'], ['sets', live ? '75192' : '99999999', 'Test set']]) {
      const response = await clientFetch(origin + '/api/lookup?' + new URLSearchParams({ type, id }));
      const item = await response.json();
      assert.equal(response.status, 200, `${type} ${id}: ${item.error || response.status}`);
      assert.equal(item.id, id);
      if (type === 'minifigs') assert.ok(live ? item.group : item.group === 'Collectible Minifigures');
      if (live) assert.ok(item.name);
      else assert.equal(item.name, expected);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
