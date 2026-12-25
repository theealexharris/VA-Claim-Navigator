/**
 * Mock AI provider — deterministic, offline, ZERO external calls. Used for development and the test
 * suite so every existing AI route can be exercised through the provider abstraction without a key or
 * network. Behaviour is controlled explicitly (constructor) or via the AI_MOCK_MODE env var.
 */
import type { AIProvider, AIMessage, AICallOptions, ModelKind } from "../types";
import { AIUnavailableError, AIValidationError, AIConfigError } from "../types";

export type MockMode = "ok" | "malformed" | "timeout" | "unavailable" | "unauthorized" | "echo";

export class MockAIProvider implements AIProvider {
  readonly name = "mock";
  readonly available = true;
  private mode: MockMode;
  private cannedResponse?: string;

  constructor(opts?: { mode?: MockMode; response?: string }) {
    this.mode = opts?.mode ?? ((process.env.AI_MOCK_MODE as MockMode) || "ok");
    this.cannedResponse = opts?.response;
  }

  listModels(kind: ModelKind): string[] {
    return kind === "smart" ? ["mock/smart-1"] : ["mock/fast-1"];
  }

  async complete(messages: AIMessage[], opts: AICallOptions): Promise<string> {
    switch (this.mode) {
      case "unauthorized":
        throw new AIConfigError("mock: unauthorized");
      case "unavailable":
        throw new AIUnavailableError("mock: service unavailable");
      case "timeout":
        // Exceed any reasonable timeout so the caller's timeout wrapper triggers.
        await new Promise((r) => setTimeout(r, (opts.timeoutMs ?? 30000) + 5000));
        return "(should have timed out)";
      case "malformed":
        // Deliberately not valid JSON — exercises output validation on JSON-expecting callers.
        return "<<not-json malformed response>>";
      case "echo":
        return JSON.stringify({ echoedMessages: messages.length, lastRole: messages[messages.length - 1]?.role });
      case "ok":
      default:
        if (this.cannedResponse !== undefined) return this.cannedResponse;
        // A generic, safe, non-fabricated acknowledgement. Never invents regulatory citations.
        return "MOCK_AI_RESPONSE: deterministic offline response for testing. No external call was made.";
    }
  }
}
