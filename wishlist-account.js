import { auth, completeGoogleSignInWithMfa } from 'https://cmcollector.com/collector-auth.js?v=2';
import {
  browserLocalPersistence, GoogleAuthProvider, onAuthStateChanged,
  setPersistence, signInWithPopup, signOut
} from 'https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js';

const provider = new GoogleAuthProvider();
const ready = setPersistence(auth, browserLocalPersistence);

export async function watchAccount(onChange, onError) {
  await ready;
  return onAuthStateChanged(auth, onChange, onError);
}

export async function changeAccount() {
  if (auth.currentUser) {
    await signOut(auth);
    return;
  }
  try { await signInWithPopup(auth, provider); }
  catch (error) {
    if (error.code !== 'auth/multi-factor-auth-required') throw error;
    await completeGoogleSignInWithMfa(error);
  }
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
