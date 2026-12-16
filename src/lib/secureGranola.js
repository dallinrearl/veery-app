import * as SecureStore from 'expo-secure-store';
import { SECURE_GRANOLA_KEY, GRANOLA_KEYCHAIN_OPTS } from './secureMigration';

// The user's Granola personal API key lives in the Keychain, not
// AsyncStorage. Legacy plaintext copies are moved here by secureMigration v3.

export async function getKey() {
  try {
    return (await SecureStore.getItemAsync(SECURE_GRANOLA_KEY)) || '';
  } catch (_) {
    return '';
  }
}

export async function setKey(key) {
  await SecureStore.setItemAsync(SECURE_GRANOLA_KEY, key, GRANOLA_KEYCHAIN_OPTS);
}

export async function clearKey() {
  try { await SecureStore.deleteItemAsync(SECURE_GRANOLA_KEY); } catch (_) {}
}

// Per-user snapshot/restore, mirroring securePin, so a user switch on the
// same device keeps each account's Granola connection.
export async function backupForUser(userId) {
  if (!userId) return;
  const v = await SecureStore.getItemAsync(SECURE_GRANOLA_KEY);
  const bk = `backup-${userId}-${SECURE_GRANOLA_KEY}`;
  if (v != null) {
    await SecureStore.setItemAsync(bk, v, GRANOLA_KEYCHAIN_OPTS);
  } else {
    try { await SecureStore.deleteItemAsync(bk); } catch (_) {}
  }
}

export async function deleteBackupForUser(userId) {
  if (!userId) return;
  try { await SecureStore.deleteItemAsync(`backup-${userId}-${SECURE_GRANOLA_KEY}`); } catch (_) {}
}

export async function restoreForUser(userId) {
  if (!userId) return;
  const v = await SecureStore.getItemAsync(`backup-${userId}-${SECURE_GRANOLA_KEY}`);
  if (v != null) {
    await SecureStore.setItemAsync(SECURE_GRANOLA_KEY, v, GRANOLA_KEYCHAIN_OPTS);
  }
}
