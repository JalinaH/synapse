"use client";

import { useState, type RefObject, type SyntheticEvent } from "react";
import { getActiveMention } from "@/components/notes/link-autocomplete";
import { getCaretPosition } from "@/components/notes/textarea-caret";

const PANEL_WIDTH = 320;

/**
 * Tracks a `[[` note-link mention in a textarea and positions the
 * autocomplete panel under the caret.
 *
 * Pass the textarea and its positioned parent as refs, and attach
 * `trackSelection` to the textarea's onChange, onClick and onKeyUp.
 */
export function useLinkMention({
  value,
  setValue,
  textareaRef,
  wrapperRef,
  enabled = true,
}: {
  value: string;
  setValue: (next: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  wrapperRef: RefObject<HTMLDivElement | null>;
  enabled?: boolean;
}) {
  const [cursor, setCursor] = useState(0);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const activeMention = enabled ? getActiveMention(value, cursor) : null;

  function updatePosition(text: string, selection: number) {
    const textarea = textareaRef.current;
    const wrapper = wrapperRef.current;
    if (!getActiveMention(text, selection) || !textarea || !wrapper) {
      setPosition(null);
      return;
    }

    const caret = getCaretPosition(textarea, selection, text);
    if (!caret) return;

    const textareaRect = textarea.getBoundingClientRect();
    const wrapperRect = wrapper.getBoundingClientRect();
    const offsetTop = textareaRect.top - wrapperRect.top;
    const offsetLeft = textareaRect.left - wrapperRect.left;
    const maxLeft = wrapper.clientWidth - PANEL_WIDTH - 16;

    setPosition({
      top: offsetTop + caret.top + caret.lineHeight + 8,
      left: Math.max(8, Math.min(offsetLeft + caret.left, maxLeft)),
    });
  }

  function trackSelection(event: SyntheticEvent<HTMLTextAreaElement>) {
    const { value: text, selectionStart } = event.currentTarget;
    setCursor(selectionStart);
    updatePosition(text, selectionStart);
  }

  /** Replaces the `[[query` being typed with a full `[[noteId]]` link. */
  function insertLink(noteId: string) {
    if (!activeMention) return;
    const before = value.slice(0, activeMention.start);
    const after = value.slice(cursor);
    const next = `${before}[[${noteId}]]${after}`;
    const nextCursor = before.length + noteId.length + 4;
    setValue(next);
    setCursor(nextCursor);
    updatePosition(next, nextCursor);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  }

  /** Hides the panel, e.g. after the form is reset. */
  function reset() {
    setCursor(0);
    setPosition(null);
  }

  return {
    trackSelection,
    insertLink,
    reset,
    /** Query for LinkAutocomplete; null hides the panel. */
    query: activeMention && position ? activeMention.query : null,
    panelStyle: position ? { top: position.top, left: position.left } : undefined,
  };
}
