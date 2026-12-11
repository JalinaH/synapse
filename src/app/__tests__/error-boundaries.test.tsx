// @vitest-environment jsdom
import "@/test/dom-polyfills";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import AppError from "@/app/error";
import DashboardError from "@/app/dashboard/error";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe.each([
  ["app", AppError],
  ["dashboard", DashboardError],
])("%s error boundary (B13)", (boundary, Boundary) => {
  it("logs the error with its digest and shows the reference", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = Object.assign(new Error("boom"), { digest: "abc123" });

    render(<Boundary error={error} reset={() => {}} />);

    expect(log).toHaveBeenCalledWith(`[${boundary}]`, "digest=abc123", error);
    expect(screen.getByText(/Error reference: abc123/)).toBeTruthy();
  });

  it("omits the reference when there is no digest", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<Boundary error={new Error("boom")} reset={() => {}} />);
    expect(screen.queryByText(/Error reference/)).toBeNull();
  });
});
