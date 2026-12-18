/**
 * Addon build only: chat through the user's Mezzanine text connections
 * (addon API v2). The Connection carries the host connection id in
 * extra.mzId; URLs and keys never reach the addon — the host makes the call.
 * Message shapes already match the host's (LLMMessage = the SDK's), so the
 * request passes through unchanged.
 */
import type { Connection } from '../../db/schema';
import { getMz } from '../../addon/host';
import type { ChatRequest, ChatResponse, LLMProvider } from './types';

export class MezzanineLLMProvider implements LLMProvider {
  constructor(private readonly conn: Connection) {}

  private host() {
    const mz = getMz();
    if (!mz) throw new Error('The Mezzanine connection is not ready yet.');
    return mz;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const mz = this.host();
    const result = await mz.llm.chat({
      connectionId: this.conn.extra?.mzId as string | undefined,
      model: req.model,
      system: req.system,
      messages: req.messages,
      tools: req.tools,
      temperature: req.temperature,
      maxTokens: req.maxTokens,
      onDelta: req.onText,
      signal: req.signal,
    });
    return { text: result.text, toolCalls: result.toolCalls ?? [] };
  }

  async listModels(): Promise<string[]> {
    const mz = this.host();
    const models = await mz.llm.models(this.conn.extra?.mzId as string);
    return models.map((m) => m.id);
  }
}
