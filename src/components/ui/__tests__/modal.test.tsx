// @vitest-environment jsdom
import "@/test/dom-polyfills";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@/components/theme-provider";
import { Modal } from "@/components/ui/modal";

afterEach(cleanup);

function Harness({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const close = () => {
    onClose?.();
    setOpen(false);
  };
  return (
    <ThemeProvider>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <Modal title="Delete note" role="alertdialog" onClose={close}>
          <p>Are you sure?</p>
          <button type="button" data-autofocus onClick={close}>
            Cancel
          </button>
          <button type="button">Delete</button>
        </Modal>
      )}
    </ThemeProvider>
  );
}

async function openModal(onClose?: () => void) {
  const user = userEvent.setup();
  render(<Harness onClose={onClose} />);
  await user.click(screen.getByRole("button", { name: "Open" }));
  return user;
}

describe("Modal", () => {
  it("is a labelled modal dialog", async () => {
    await openModal();
    const dialog = screen.getByRole("alertdialog", { name: "Delete note" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("focuses the data-autofocus element first", async () => {
    await openModal();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  });

  it("keeps Tab and Shift+Tab inside the dialog", async () => {
    const user = await openModal();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete" }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete" }));
  });

  it("closes on Escape and returns focus to the opener", async () => {
    const onClose = vi.fn();
    const user = await openModal(onClose);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open" }));
  });

  it("locks page scroll while open", async () => {
    const user = await openModal();
    expect(document.body.style.overflow).toBe("hidden");
    await user.keyboard("{Escape}");
    expect(document.body.style.overflow).toBe("");
  });
});
