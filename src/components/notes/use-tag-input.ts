"use client";

import { useState, type KeyboardEvent } from "react";
import { normalizeTagValue } from "@/lib/tags";

/**
 * State for a tag chip input: Enter or comma adds the typed tag, Backspace on
 * an empty input removes the last one.
 */
export function useTagInput(initialTags: string[] = []) {
  const [tags, setTags] = useState<string[]>(initialTags);
  const [tagInput, setTagInput] = useState("");

  function addTag(value: string) {
    const normalized = normalizeTagValue(value);
    if (!normalized) return;
    setTags((current) => (current.includes(normalized) ? current : [...current, normalized]));
    setTagInput("");
  }

  function removeTag(tag: string) {
    setTags((current) => current.filter((item) => item !== tag));
  }

  function handleTagKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addTag(tagInput);
    }
    if (event.key === "Backspace" && tagInput.length === 0 && tags.length) {
      event.preventDefault();
      setTags((current) => current.slice(0, -1));
    }
  }

  return { tags, setTags, tagInput, setTagInput, addTag, removeTag, handleTagKeyDown };
}
