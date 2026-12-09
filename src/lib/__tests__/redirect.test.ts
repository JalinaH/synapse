import { describe, expect, it } from "vitest";
import { getSafeRedirectPath } from "@/lib/redirect";

describe("getSafeRedirectPath", () => {
  it("falls back to /dashboard when next is missing", () => {
    expect(getSafeRedirectPath(null)).toBe("/dashboard");
    expect(getSafeRedirectPath(undefined)).toBe("/dashboard");
    expect(getSafeRedirectPath("")).toBe("/dashboard");
  });

  it("allows same-origin relative paths", () => {
    expect(getSafeRedirectPath("/dashboard/notes")).toBe("/dashboard/notes");
    expect(getSafeRedirectPath("/dashboard/notes?tag=work#top")).toBe(
      "/dashboard/notes?tag=work#top",
    );
  });

  it.each([
    "@evil.com",
    "evil.com",
    "https://evil.com",
    "//evil.com",
    "///evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "javascript:alert(1)",
  ])("rejects %j", (value) => {
    expect(getSafeRedirectPath(value)).toBe("/dashboard");
  });

  it("uses a custom fallback", () => {
    expect(getSafeRedirectPath("//evil.com", "/")).toBe("/");
  });
});
