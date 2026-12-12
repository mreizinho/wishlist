import { auth } from '/collector-auth.js?v=2';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js';

export async function watchAccount(onChange, onError) {
  await auth.authStateReady();
  return onAuthStateChanged(auth, onChange, onError);
}

export async function syncAccount(user, data) {
  const token = await user.getIdToken();
  const response = await fetch('https://cmcollector-reminders.mreizinho.workers.dev/wishlist/sync', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(60000)
  });
  const saved = await response.json();
  if (!response.ok) throw Object.assign(Error(saved.error || 'Google Sheets sync failed.'), { code: saved.code });
  return saved;
}
