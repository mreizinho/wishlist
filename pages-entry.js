const collector = 'https://cmcollector.com';
const destination = collector + '/wishlist/' + location.hash;
const open = document.getElementById('open');
const move = document.getElementById('move');
const status = document.getElementById('status');
open.href = destination;

const state = JSON.parse(localStorage.getItem('lego-wishlist-sheets-v1') || 'null');
const scope = state?.scope || '';
const pending = state?.pending || [];
const items = scope ? [] : state?.items ?? JSON.parse(localStorage.getItem('lego-wishlist-v1') || '[]');
const snapshot = JSON.stringify({ scope, pending, items });
const receipt = 'lego-wishlist-moved-to-collector';

if (!(pending.length || items.length) || localStorage.getItem(receipt) === snapshot) {
  location.replace(destination);
} else {
  let transferWindow;
  move.hidden = false;
  move.onclick = () => {
    transferWindow = window.open(collector + '/wishlist/?legacy=1' + location.hash);
    status.textContent = transferWindow ? 'Waiting for Collector…' : 'Allow the Collector tab to open, then try again.';
  };
  window.addEventListener('message', event => {
    if (event.origin !== collector || event.source !== transferWindow) return;
    if (event.data?.type === 'wishlist-legacy-ready') {
      transferWindow.postMessage({ type: 'wishlist-legacy-edits', scope, pending, items }, collector);
    } else if (event.data?.type === 'wishlist-legacy-saved') {
      localStorage.setItem(receipt, snapshot);
      transferWindow.close();
      location.replace(destination);
    } else if (event.data?.type === 'wishlist-legacy-error') {
      status.textContent = event.data.error;
    }
  });
}
