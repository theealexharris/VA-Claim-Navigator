/**
 * Content translation (Milestone 4, req. 3). The application builds multimodal message parts in the
 * InsForge/OpenAI-style shape: text, `{type:"image_url", image_url:{url:dataURL}}`, and
 * `{type:"file", file:{filename, file_data:dataURL}}` (PDF, base64 data URL). Anthropic and OpenAI
 * expect DIFFERENT shapes, so we translate explicitly rather than assuming interchangeability.
 */
export interface ParsedDataUrl { mediaType: string; base64: string; }

/** Parse a `data:<mime>;base64,<data>` URL. Returns null for non-data URLs (e.g. https links). */
export function parseDataUrl(url: string): ParsedDataUrl | null {
  const m = /^data:([^;,]+);base64,([\s\S]*)$/.exec(url || "");
  if (!m) return null;
  return { mediaType: m[1], base64: m[2] };
}

function partToAnthropic(part: any): any {
  if (!part || typeof part !== "object") return { type: "text", text: String(part ?? "") };
  if (part.type === "text") return { type: "text", text: part.text };
  if (part.type === "image_url") {
    const url = part.image_url?.url || "";
    const p = parseDataUrl(url);
    if (p) return { type: "image", source: { type: "base64", media_type: p.mediaType, data: p.base64 } };
    return { type: "image", source: { type: "url", url } }; // remote image
  }
  if (part.type === "file") {
    const p = parseDataUrl(part.file?.file_data || "");
    if (p) return { type: "document", source: { type: "base64", media_type: p.mediaType || "application/pdf", data: p.base64 } };
    return { type: "text", text: `[document: ${part.file?.filename || "attachment"}]` };
  }
  return part;
}

function partToOpenAI(part: any): any {
  if (!part || typeof part !== "object") return { type: "text", text: String(part ?? "") };
  if (part.type === "text") return { type: "text", text: part.text };
  if (part.type === "image_url") return { type: "image_url", image_url: { url: part.image_url?.url } }; // native
  if (part.type === "file") return { type: "file", file: { filename: part.file?.filename, file_data: part.file?.file_data } };
  return part;
}

function translateContent(content: any, fn: (p: any) => any): any {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(fn);
  return content;
}

export function toAnthropicMessages(messages: Array<{ role: string; content: any }>) {
  // system is extracted by the caller; here map user/assistant content parts.
  return messages.map((m) => ({ role: m.role, content: translateContent(m.content, partToAnthropic) }));
}
export function toOpenAIMessages(messages: Array<{ role: string; content: any }>) {
  return messages.map((m) => ({ role: m.role, content: translateContent(m.content, partToOpenAI) }));
}
