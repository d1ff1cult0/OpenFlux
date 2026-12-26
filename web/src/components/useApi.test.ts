import { expect, it } from "vitest";
import { answerOf } from "./useApi";

it("gives the data, or the reason of the server", async () => {
  expect(await answerOf(new Response('{"frames":{}}'))).toEqual({ frames: {} });
  await expect(answerOf(new Response('{"error":"no source"}', { status: 503 }))).rejects.toThrow("no source");
  await expect(answerOf(new Response("<html>", { status: 502 }))).rejects.toThrow("HTTP 502");
});

it("does not take an answer that was cut off for data", async () => {
  const gone = new DOMException("The operation was aborted", "AbortError");
  const body = new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{"fra')), pull: (c) => c.error(gone) });
  await expect(answerOf(new Response(body))).rejects.toMatchObject({ name: "AbortError" });
});
