import { afterEach, describe, expect, it, vi } from "vitest";
import { UserFacingError, isUserFacingError, toUserMessage } from "@/lib/errors";
import { getSiteUrl } from "@/lib/site-url";

describe("toUserMessage", () => {
  afterEach(() => vi.restoreAllMocks());

  it("passes through user-facing errors", () => {
    expect(toUserMessage(new UserFacingError("Storage full!"), "fallback")).toBe(
      "Storage full!",
    );
  });

  it("passes through credit-limit errors raised by the database", () => {
    const err = new Error("Monthly AI credit limit (1000) reached. Upgrade plan.");
    expect(isUserFacingError(err)).toBe(true);
    expect(toUserMessage(err, "fallback")).toBe(err.message);
  });

  it("hides and logs internal errors", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const internal = new Error('duplicate key value violates unique constraint "notes_pkey"');
    expect(toUserMessage(internal, "Could not save.", "addNote")).toBe("Could not save.");
    expect(log).toHaveBeenCalledWith("addNote:", internal);
  });

  it("hides non-Error values such as PostgREST error objects", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(toUserMessage({ message: "relation notes does not exist" }, "fallback")).toBe(
      "fallback",
    );
  });
});

describe("getSiteUrl", () => {
  afterEach(() => vi.restoreAllMocks());

  it("uses NEXT_PUBLIC_SITE_URL without a trailing slash", () => {
    expect(getSiteUrl({ NEXT_PUBLIC_SITE_URL: "https://synapse.app/" })).toBe(
      "https://synapse.app",
    );
  });

  it("adds https:// when the scheme is missing", () => {
    expect(getSiteUrl({ NEXT_PUBLIC_SITE_URL: "synapse.app" })).toBe("https://synapse.app");
  });

  it("falls back to VERCEL_URL, then localhost", () => {
    expect(getSiteUrl({ VERCEL_URL: "synapse-git-dev.vercel.app" })).toBe(
      "https://synapse-git-dev.vercel.app",
    );
    expect(getSiteUrl({})).toBe("http://localhost:3000");
  });

  it("warns in production when unset", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getSiteUrl({ NODE_ENV: "production" })).toBe("http://localhost:3000");
    expect(warn).toHaveBeenCalled();
  });
});
