// Explicit personal-device opt-in. Protects against reading browser storage
// alone, not someone who can use this browser profile or run same-origin code.
export const syncEpochKey = 'review-test-app:github-revocation:v1';
const database = 'review-test-app:sync-vault:v1';
const store = 'connection';
const recordId = 'device';
let db;
const text = new TextEncoder();

export const syncEpoch = () => localStorage.getItem(syncEpochKey) ?? '';
export function revokeSyncEpoch() {
  const epoch = crypto.randomUUID();
  localStorage.setItem(syncEpochKey, epoch);
  return epoch;
}

function open() {
  if (!db) db = new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); db = null; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { db = null; throw error; });
  return db;
}

async function transact(mode, body) {
  const conn = await open();
  return new Promise((resolve, reject) => {
    const tx = conn.transaction(store, mode);
    const result = body(tx.objectStore(store));
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

export async function rememberSyncConnection(settings, epoch) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: text.encode(epoch) },
    key, text.encode(JSON.stringify({ token: settings.token, recoveryKey: settings.recoveryKey })));
  await transact('readwrite', obj => {
    if (epoch !== syncEpoch()) throw new Error('Connection revoked');
    return obj.put({ epoch, key, nonce, ciphertext }, recordId);
  });
}

export async function restoreSyncConnection() {
  const record = await transact('readonly', obj => obj.get(recordId));
  if (!record || record.epoch !== syncEpoch()) return null;
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.nonce,
    additionalData: text.encode(record.epoch) }, record.key, record.ciphertext);
  if (record.epoch !== syncEpoch()) return null;
  const settings = JSON.parse(new TextDecoder().decode(plain));
  if (typeof settings.token !== 'string' || typeof settings.recoveryKey !== 'string') return null;
  return { settings, epoch: record.epoch };
}

export async function forgetSyncConnection() {
  await transact('readwrite', obj => {
    const request = obj.get(recordId);
    request.onsuccess = () => {
      if (request.result && request.result.epoch !== syncEpoch()) obj.delete(recordId);
    };
  });
}
