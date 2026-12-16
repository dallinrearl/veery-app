import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';

// Face ID unlock goes through a Keychain item that iOS protects with
// biometryCurrentSet (expo-secure-store's requireAuthentication). Reading it
// prompts for Face ID, and iOS invalidates it when a face or fingerprint is
// added or removed, so someone who knows the device passcode can't enroll
// their own face and get past the Veery PIN.
const GATE_KEY = 'crm-faceid-gate-v1';

const GATE_OPTS = {
  requireAuthentication: true,
  keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
};

function randomHex(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
  return s;
}

// Creates the gate item, then reads it back with a Face ID prompt so the
// device owner confirms. Returns 'ok', 'cancelled' or 'unavailable'.
// Throws if the item can't be written (e.g. no NSFaceIDUsageDescription).
export async function enable(promptMessage) {
  const token = randomHex(await Crypto.getRandomBytesAsync(16));
  await SecureStore.setItemAsync(GATE_KEY, token, GATE_OPTS);
  const result = await read(promptMessage);
  if (result !== 'ok') await disable();
  return result === 'invalidated' ? 'unavailable' : result;
}

// Prompts for Face ID by reading the gate item. Returns:
//   'ok'           the current enrolled biometrics matched
//   'cancelled'    the user cancelled or the scan failed; fall back to PIN
//   'invalidated'  the item is gone: enrollment changed since Face ID was
//                  turned on (or it was never set up on this account)
export async function unlock(promptMessage) {
  return read(promptMessage);
}

async function read(promptMessage) {
  let value;
  try {
    value = await SecureStore.getItemAsync(GATE_KEY, {
      ...GATE_OPTS,
      authenticationPrompt: promptMessage,
    });
  } catch (_) {
    return 'cancelled';
  }
  return value ? 'ok' : 'invalidated';
}

export async function disable() {
  try { await SecureStore.deleteItemAsync(GATE_KEY, GATE_OPTS); } catch (_) {}
}
