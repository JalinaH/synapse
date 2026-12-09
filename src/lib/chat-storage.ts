// Chat threads are stored in the browser. Keys are scoped per user so that
// one account never sees another account's threads on a shared browser.

const CHAT_STORAGE_PREFIX = "synapse-chat-";

// Unscoped keys used before threads were stored per user.
const LEGACY_CHAT_STORAGE_KEYS = [
  "synapse-chat-threads-v1",
  "synapse-chat-active-thread-v1",
];

export function getChatStorageKeys(userId: string) {
  return {
    threads: `${CHAT_STORAGE_PREFIX}threads-v2:${userId}`,
    activeThread: `${CHAT_STORAGE_PREFIX}active-thread-v2:${userId}`,
  };
}

export function removeLegacyChatStorage() {
  try {
    for (const key of LEGACY_CHAT_STORAGE_KEYS) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // localStorage may be unavailable (private browsing, storage disabled)
  }
}

/** Removes every chat key for every user. Called on sign-out. */
export function clearAllChatStorage() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(CHAT_STORAGE_PREFIX)) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    // localStorage may be unavailable (private browsing, storage disabled)
  }
}
