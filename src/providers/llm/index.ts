import type { Connection } from '../../db/schema';
import { AcpProvider } from './acp';
import { AnthropicProvider } from './anthropic';
import { DemoProvider } from './demo';
import { MezzanineLLMProvider } from './mezzanine';
import { OpenAICompatProvider } from './openaiCompat';
import type { LLMProvider } from './types';

export function getLLM(conn: Connection): LLMProvider {
  switch (conn.chatApi) {
    case 'anthropic':
      return new AnthropicProvider(conn);
    case 'acp':
      return new AcpProvider(conn);
    case 'demo':
      return new DemoProvider();
    case 'mezzanine':
      return new MezzanineLLMProvider(conn);
    case 'openai':
      return new OpenAICompatProvider(conn);
    default:
      throw new Error(`${conn.name} is not set up for chat`);
  }
}

export type { LLMProvider } from './types';
