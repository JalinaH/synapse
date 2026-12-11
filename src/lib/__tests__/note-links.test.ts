import { describe, expect, it } from "vitest";
import { extractLinkedIds, stripNoteLinks } from "@/lib/note-links";

const A = "6f1c2a5e-8b7d-4c3a-9e21-7d4e5f6a8b90";
const B = "0b4c9d2e-1a3f-4e5d-8c7b-9a0f1e2d3c4b";

describe("extractLinkedIds", () => {
  it("returns distinct ids in first-seen order", () => {
    expect(extractLinkedIds(`See [[${A}]] and [[${B}]], again [[${A}]].`)).toEqual([A, B]);
  });

  it("accepts labelled links and surrounding spaces", () => {
    expect(extractLinkedIds(`[[ ${A} | Rust notes ]]`)).toEqual([A]);
  });

  it("normalizes case so it matches database ids", () => {
    expect(extractLinkedIds(`[[${A.toUpperCase()}]]`)).toEqual([A]);
  });

  it("ignores brackets that do not hold a note id", () => {
    expect(extractLinkedIds("[[todo]] and [[ ]] and [single]")).toEqual([]);
  });
});

describe("stripNoteLinks", () => {
  it("drops bare id links", () => {
    expect(stripNoteLinks(`Borrowing, see [[${A}]] for more.`)).toBe("Borrowing, see for more.");
  });

  it("keeps the label of labelled links", () => {
    expect(stripNoteLinks(`Read [[${A}|Ownership]] first.`)).toBe("Read Ownership first.");
  });

  it("leaves other brackets alone", () => {
    expect(stripNoteLinks("Array [[1, 2], [3]] stays")).toBe("Array [[1, 2], [3]] stays");
  });
});
