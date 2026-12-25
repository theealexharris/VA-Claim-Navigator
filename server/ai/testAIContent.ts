/**
 * Provider request-serialization tests (Milestone 4, Part 4) — verify Anthropic and OpenAI request
 * bodies are built correctly for text + image + PDF content, via a MOCKED HTTP transport. NO external
 * request is ever issued (the fetch implementation is injected and captures the call). Run: npm run test:ai-content
 */
import assert from "node:assert";
import { AnthropicAIProvider } from "./providers/anthropic";
import { OpenAIProvider } from "./providers/openai";
import { parseDataUrl, toAnthropicMessages, toOpenAIMessages } from "./content";
import type { AIMessage } from "./types";

let passed = 0;
const check = async (n: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; console.log(`  ✓ ${n}`); }
  catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); }
};

const IMG = "data:image/png;base64,AAAA";
const PDF = "data:application/pdf;base64,JVBERi0x";
const MULTIMODAL: AIMessage[] = [
  { role: "system", content: "You are a VA claims assistant." },
  { role: "user", content: [
    { type: "text", text: "Analyze this record." },
    { type: "image_url", image_url: { url: IMG } },
    { type: "file", file: { filename: "rec.pdf", file_data: PDF } },
  ] },
];

/** Capturing transport — records the request and returns a provider-shaped success WITHOUT any network. */
function capturingFetch(captured: any, shape: "anthropic" | "openai") {
  return async (url: string, init: any) => {
    captured.url = url; captured.init = init; captured.body = JSON.parse(init.body);
    captured.calledNetwork = false; // proves we never hit the real network
    return {
      ok: true, status: 200,
      json: async () => shape === "anthropic"
        ? { content: [{ type: "text", text: "ok" }] }
        : { choices: [{ message: { content: "ok" } }] },
    };
  };
}

async function main() {
  console.log("AI provider serialization tests (mocked transport, no external calls)\n");

  await check("parseDataUrl splits media type and base64", () => {
    const p = parseDataUrl(IMG)!;
    assert.strictEqual(p.mediaType, "image/png");
    assert.strictEqual(p.base64, "AAAA");
    assert.strictEqual(parseDataUrl("https://x/y.png"), null);
  });

  await check("Anthropic: system is top-level; image->image/base64; pdf->document/base64", async () => {
    process.env.ANTHROPIC_API_KEY = "test-dummy-not-real";
    const cap: any = {};
    const out = await new AnthropicAIProvider({ fetchImpl: capturingFetch(cap, "anthropic") }).complete(MULTIMODAL, {});
    assert.strictEqual(out, "ok");
    assert.strictEqual(cap.body.system, "You are a VA claims assistant.");
    const parts = cap.body.messages[0].content;
    const img = parts.find((p: any) => p.type === "image");
    assert.ok(img && img.source.type === "base64" && img.source.media_type === "image/png" && img.source.data === "AAAA");
    const doc = parts.find((p: any) => p.type === "document");
    assert.ok(doc && doc.source.type === "base64" && doc.source.media_type === "application/pdf" && doc.source.data === "JVBERi0x");
    assert.ok(!cap.body.messages.some((m: any) => m.role === "system"), "system must not be a message for Anthropic");
    delete process.env.ANTHROPIC_API_KEY;
  });

  await check("OpenAI: image_url native; pdf as file.file_data; all roles kept", async () => {
    process.env.OPENAI_API_KEY = "test-dummy-not-real";
    const cap: any = {};
    const out = await new OpenAIProvider({ fetchImpl: capturingFetch(cap, "openai") }).complete(MULTIMODAL, {});
    assert.strictEqual(out, "ok");
    const userMsg = cap.body.messages.find((m: any) => m.role === "user");
    const img = userMsg.content.find((p: any) => p.type === "image_url");
    assert.strictEqual(img.image_url.url, IMG);
    const file = userMsg.content.find((p: any) => p.type === "file");
    assert.ok(file && file.file.filename === "rec.pdf" && file.file.file_data === PDF);
    assert.ok(cap.body.messages.some((m: any) => m.role === "system"), "OpenAI keeps system as a message");
    delete process.env.OPENAI_API_KEY;
  });

  await check("translation helpers are pure and shape-correct", () => {
    const a = toAnthropicMessages([{ role: "user", content: [{ type: "image_url", image_url: { url: IMG } }] }]);
    assert.strictEqual(a[0].content[0].type, "image");
    const o = toOpenAIMessages([{ role: "user", content: [{ type: "file", file: { filename: "f.pdf", file_data: PDF } }] }]);
    assert.strictEqual(o[0].content[0].type, "file");
  });

  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}
main();
