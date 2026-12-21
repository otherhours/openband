/** Off-main-thread feed parser Web Worker so large Substack XML never stalls UI frames. */
import { parseFeedDocument } from "../feeds/parse.ts";
import type { NormalizedFeed } from "../feeds/types.ts";

export interface ParseWorkerRequest {
  id: number;
  raw: string;
  feedUrl: string;
}

export type ParseWorkerResponse =
  | { id: number; ok: true; feed: NormalizedFeed }
  | { id: number; ok: false; code: string; message: string };

self.addEventListener("message", (event: MessageEvent<ParseWorkerRequest>) => {
  const { id, raw, feedUrl } = event.data;
  try {
    const feed = parseFeedDocument(raw, feedUrl);
    const reply: ParseWorkerResponse = { id, ok: true, feed };
    self.postMessage(reply);
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err && typeof err.code === "string"
      ? err.code
      : "invalid_xml";
    const message = err instanceof Error ? err.message : "Failed to parse feed.";
    const reply: ParseWorkerResponse = { id, ok: false, code, message };
    self.postMessage(reply);
  }
});
