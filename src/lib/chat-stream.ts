import type { CitationSource } from "@/lib/helpers";

/**
 * /api/chat streams newline-delimited JSON, one event per line:
 *   {"type":"delta","text":"…"}          answer text as it arrives
 *   {"type":"done","sources":[…], …}     final answer metadata
 *   {"type":"error","error":"…"}         the request failed; show as an error
 */
export type ChatStreamEvent =
  | { type: "delta"; text: string }
  | {
      type: "done";
      sources: CitationSource[];
      messageId: string | null;
      threadTitle: string;
    }
  | { type: "error"; error: string };

export function encodeEvent(event: ChatStreamEvent): string {
  return `${JSON.stringify(event)}\n`;
}

/** Reads events from a fetch() response body as they arrive. */
export async function* readChatStream(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) yield JSON.parse(line) as ChatStreamEvent;
    }
    if (done) break;
  }
  if (buffer.trim()) yield JSON.parse(buffer) as ChatStreamEvent;
}
