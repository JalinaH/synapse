import { describe, expect, it } from "vitest";
import { chunkText, meanVector } from "@/lib/chunking";
import {
  buildNumberedContext,
  extractCitationNumbers,
  pickCitedBlocks,
} from "@/lib/citations";

describe("chunkText", () => {
  it("keeps short text as one chunk", () => {
    expect(chunkText("  short note  ")).toEqual(["short note"]);
  });

  it("returns nothing for blank text", () => {
    expect(chunkText(" \n ")).toEqual([]);
  });

  it("splits long text into bounded chunks that cover all of it", () => {
    const sentences = Array.from({ length: 80 }, (_, i) => `Sentence number ${i} is here.`);
    const text = sentences.join(" ");
    const chunks = chunkText(text, { maxChars: 300, overlap: 50 });

    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(300);
    for (const sentence of sentences) {
      expect(chunks.some((chunk) => chunk.includes(sentence))).toBe(true);
    }
  });

  it("prefers paragraph breaks", () => {
    const a = "A".repeat(120);
    const b = "B".repeat(120);
    expect(chunkText(`${a}\n\n${b}`, { maxChars: 200, overlap: 20 })[0]).toBe(a);
  });

  it("overlaps neighbouring chunks", () => {
    const words = Array.from({ length: 200 }, (_, i) => `w${i}`).join(" ");
    const [first, second] = chunkText(words, { maxChars: 200, overlap: 40 });
    const lastWordOfFirst = first.split(" ").at(-1)!;
    expect(second).toContain(lastWordOfFirst);
  });

  it("hard-splits text with no spaces", () => {
    const chunks = chunkText("x".repeat(1000), { maxChars: 300, overlap: 0 });
    expect(chunks.every((chunk) => chunk.length <= 300)).toBe(true);
    expect(chunks.join("").length).toBeGreaterThanOrEqual(1000);
  });
});

describe("meanVector", () => {
  it("averages directions, not magnitudes, and returns a unit vector", () => {
    const mean = meanVector([
      [10, 0],
      [0, 1],
    ]);
    expect(mean[0]).toBeCloseTo(Math.SQRT1_2);
    expect(mean[1]).toBeCloseTo(Math.SQRT1_2);
  });
});

describe("buildNumberedContext", () => {
  it("numbers blocks in order", () => {
    const { text, used } = buildNumberedContext(
      [
        { id: "a", content: "Alpha" },
        { id: "b", content: "Beta" },
      ],
      1000,
    );
    expect(text).toBe("[1] Alpha\n\n[2] Beta");
    expect(used.map((block) => block.id)).toEqual(["a", "b"]);
  });

  it("truncates an oversized first block instead of returning nothing", () => {
    const { text, used } = buildNumberedContext([{ id: "a", content: "x".repeat(500) }], 100);
    expect(used).toHaveLength(1);
    expect(text.length).toBeLessThanOrEqual(100);
    expect(text.endsWith("…")).toBe(true);
  });

  it("skips empty blocks without using up a number", () => {
    const { text } = buildNumberedContext(
      [
        { id: "a", content: "  " },
        { id: "b", content: "Beta" },
      ],
      1000,
    );
    expect(text).toBe("[1] Beta");
  });
});

describe("citations", () => {
  it("reads single, adjacent and comma-separated markers in order", () => {
    expect(extractCitationNumbers("Yes [2]. Also [1][3] and [3, 4].")).toEqual([2, 1, 3, 4]);
  });

  it("ignores markers that are not citations", () => {
    expect(extractCitationNumbers("array[i] and [0] and [abc]")).toEqual([]);
  });

  it("returns only cited blocks, once per note, ignoring unknown numbers", () => {
    const used = [
      { id: "n1", content: "first chunk" },
      { id: "n2", content: "second" },
      { id: "n1", content: "another chunk of n1" },
    ];
    expect(pickCitedBlocks("See [3] and [1] and [9].", used).map((b) => b.content)).toEqual([
      "another chunk of n1",
    ]);
  });
});
