import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearAllChatStorage,
  getChatStorageKeys,
  removeLegacyChatStorage,
} from "@/lib/chat-storage";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => Array.from(store.keys())[index] ?? null,
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, String(value));
    },
  };
}

describe("chat storage", () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.stubGlobal("window", { localStorage: storage });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("scopes keys to the user", () => {
    const a = getChatStorageKeys("user-a");
    const b = getChatStorageKeys("user-b");
    expect(a.threads).not.toBe(b.threads);
    expect(a.activeThread).not.toBe(b.activeThread);
    expect(a.threads).toContain("user-a");
  });

  it("removes the legacy unscoped keys only", () => {
    storage.setItem("synapse-chat-threads-v1", "[]");
    storage.setItem("synapse-chat-active-thread-v1", "x");
    storage.setItem(getChatStorageKeys("user-a").threads, "[]");

    removeLegacyChatStorage();

    expect(storage.getItem("synapse-chat-threads-v1")).toBeNull();
    expect(storage.getItem("synapse-chat-active-thread-v1")).toBeNull();
    expect(storage.getItem(getChatStorageKeys("user-a").threads)).toBe("[]");
  });

  it("clears every chat key and keeps unrelated keys", () => {
    storage.setItem(getChatStorageKeys("user-a").threads, "[]");
    storage.setItem(getChatStorageKeys("user-b").activeThread, "x");
    storage.setItem("synapse-chat-threads-v1", "[]");
    storage.setItem("synapse-theme", "dark");

    clearAllChatStorage();

    expect(storage.length).toBe(1);
    expect(storage.getItem("synapse-theme")).toBe("dark");
  });

  it("does not throw when localStorage is unavailable", () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("SecurityError");
      },
    });
    expect(() => clearAllChatStorage()).not.toThrow();
    expect(() => removeLegacyChatStorage()).not.toThrow();
  });
});
