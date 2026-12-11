"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { useTheme } from "@/components/theme-provider";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type ModalProps = {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Extra classes for the title, e.g. a status color. */
  titleClassName?: string;
  /** Wider panel for previews. */
  size?: "sm" | "lg";
  /**
   * "alertdialog" for confirmations and errors that need a response; screen
   * readers announce the whole dialog when it opens.
   */
  role?: "dialog" | "alertdialog";
};

/**
 * Accessible modal: labelled by its title, traps Tab focus inside, closes on
 * Escape or a backdrop click, and returns focus to the element that opened
 * it. Render it only while open: `{open && <Modal …/>}`.
 *
 * Initial focus goes to the first element marked `data-autofocus`, else the
 * first focusable element.
 */
export function Modal({
  title,
  onClose,
  children,
  titleClassName = "",
  size = "sm",
  role = "dialog",
}: ModalProps) {
  const isDark = useTheme().theme === "dark";
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const opener = document.activeElement as HTMLElement | null;

    const focusables = () =>
      Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
    const initial =
      panel.querySelector<HTMLElement>("[data-autofocus]") ?? focusables()[0] ?? panel;
    initial.focus();

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panel!.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panel!.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-6">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative z-10 w-full ${size === "lg" ? "max-w-lg" : "max-w-sm"} rounded-2xl border p-6 shadow-2xl outline-none ${
          isDark
            ? "bg-neutral-900/95 border-neutral-800 text-gray-100"
            : "bg-white/95 border-gray-200 text-gray-900"
        }`}
      >
        <h2 id={titleId} className={`mb-3 text-sm font-semibold ${titleClassName}`}>
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}

/** Button styles shared by dialog actions. */
export function dialogButtonClass(
  variant: "primary" | "secondary" | "danger",
  isDark: boolean,
): string {
  const base =
    "flex-1 rounded-xl px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
  if (variant === "danger") {
    return `${base} ${isDark ? "bg-red-500 text-white hover:bg-red-400" : "bg-red-600 text-white hover:bg-red-500"}`;
  }
  if (variant === "primary") {
    return `${base} ${isDark ? "bg-white text-black hover:bg-gray-100" : "bg-black text-white hover:bg-gray-900"}`;
  }
  return `${base} ${isDark ? "text-gray-200 hover:bg-neutral-800" : "text-gray-700 hover:bg-gray-100"}`;
}
