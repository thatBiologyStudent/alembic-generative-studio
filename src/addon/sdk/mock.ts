/**
 * Source: copied from mezzanine-addon-template sdk/mock.ts (API v2 mock host, SDK 1.2.0).
 * The mock host: what `connect()` returns outside Mezzanine (no parent frame, or
 * no welcome within the timeout). It implements the same `Mezzanine` interface
 * with in-memory fakes so an addon can be developed in a plain browser tab.
 * Every call logs `[mock] method params` to the console.
 */
import type {
  AddonContext,
  BlobGetResult,
  BlobMeta,
  CardGetResult,
  CardImageEntry,
  CardSummary,
  CardsImagesResult,
  CardsSaveResult,
  CardsSetImageParams,
  CharacterCard,
  CurrentChat,
  FileOpenResult,
  GeneratedImage,
  ImageCapabilities,
  ImageEditResult,
  ImageGenerateResult,
  ImageInterrogateResult,
  ImageModelInfo,
  ImageUpscaleResult,
  LLMMessage,
  LlmChatResult,
  Mezzanine,
  NetFetchResult,
  PersonaSummary,
  ProviderDefaults,
  TextConnection,
  TextModel,
  Theme,
  ToastParams,
  ToolDef,
} from './mezzanine';

import { MezzanineError } from './mezzanine';

/** An NPC or location with an optional image, as the mock stores it. */
interface MockImageEntry {
  id: string;
  name: string;
  description: string;
  visualTags?: string;
  image?: string;
}

/** A mock chat on a world card, holding the entries discovered during it. */
interface MockChat {
  id: string;
  cardId: string;
  title: string;
  npcs: MockImageEntry[];
  locations: MockImageEntry[];
}

interface MockCard {
  id: string;
  kind: 'character' | 'world';
  name: string;
  card: CharacterCard;
  portrait?: string;
  tags: string[];
  updatedAt: number;
  /** World cards only: prewritten NPCs and locations. */
  npcs?: MockImageEntry[];
  locations?: MockImageEntry[];
}

/** Stable ids, so standalone URLs like ?action=cardAction&cardId=demo-mira work. */
function demoCards(): MockCard[] {
  const now = Date.now();
  return [
    {
      id: 'demo-mira',
      kind: 'character',
      name: 'Mira Vale',
      tags: ['demo', 'fantasy'],
      updatedAt: now,
      card: {
        spec: 'chara_card_v2',
        spec_version: '2.0',
        data: {
          name: 'Mira Vale',
          description: 'A lamp-lighter in the old quarter, quick with a rumour and quicker with a knife.',
          personality: 'Wry, watchful, kind under the cynicism.',
          scenario: 'Rain on the cobbles; the lamps are not lit yet.',
          first_mes: '"You are late," Mira says, not unkindly. "The good rumours are all taken."',
          mes_example: '',
        },
      },
    },
    {
      id: 'demo-harbour',
      kind: 'world',
      name: 'The Glass Harbour',
      tags: ['demo', 'world'],
      updatedAt: now,
      card: {
        spec: 'chara_card_v2',
        spec_version: '2.0',
        data: {
          name: 'The Glass Harbour',
          description: 'A port town where the lighthouse lens was blown from a single sheet of glass.',
          personality: '',
          scenario: 'Salt wind, gull cries, and a tide that comes in wrong.',
          first_mes: 'The harbour bell rings thirteen. Nobody will say why.',
          mes_example: '',
          extensions: { foliorp: { card_type: 'world' } },
        },
      },
      npcs: [
        {
          id: 'npc-wick',
          name: 'Old Wick',
          description: 'The lamplighter, who knows which lamps stay dark on purpose.',
          visualTags: 'stooped, brass lighter, oil-stained coat',
        },
        {
          id: 'npc-sela',
          name: 'Sela',
          description: 'A tide-singer who reads the wrong tide like a score.',
          visualTags: 'wet braids, shell necklace',
          image: svgPortrait('Sela'),
        },
      ],
      locations: [
        {
          id: 'loc-lighthouse',
          name: 'The Glass Lighthouse',
          description: 'Its lens is one blown sheet of glass; the light bends strangely.',
          visualTags: 'green glass, spiral stairs',
        },
        {
          id: 'loc-wharf',
          name: 'Salt Wharf',
          description: 'Rotten planks and crates that are always one tide early.',
          image: svgPortrait('Wharf'),
        },
      ],
    },
  ];
}

/** Chats on the mock world card, with the entries discovered during them. */
function demoChats(): MockChat[] {
  return [
    {
      id: 'demo-chat-harbour',
      cardId: 'demo-harbour',
      title: 'The Thirteenth Bell',
      npcs: [
        {
          id: 'chat-npc-stranger',
          name: 'The Stranger',
          description: 'Someone who came in with the wrong tide and has not left.',
        },
      ],
      locations: [
        {
          id: 'chat-loc-belltower',
          name: 'The Bell Tower',
          description: 'Thirteen ropes for twelve bells.',
        },
      ],
    },
  ];
}

function log(method: string, params: unknown): void {
  // eslint-disable-next-line no-console
  console.log(`[mock] ${method}`, params ?? '');
}

function summary(card: MockCard): CardSummary {
  return {
    id: card.id,
    name: card.name,
    kind: card.kind,
    tags: card.tags,
    updatedAt: card.updatedAt,
    hasPortrait: card.portrait !== undefined,
  };
}

/** A small generated SVG portrait, as a data URL. */
function svgPortrait(name: string): string {
  const initial = (name.trim()[0] ?? '?').toUpperCase();
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128">` +
    `<rect width="128" height="128" rx="16" fill="#17171D"/>` +
    `<circle cx="64" cy="64" r="44" fill="#D99B3E"/>` +
    `<text x="64" y="82" font-family="Georgia, serif" font-size="52" fill="#0B0B0D" ` +
    `text-anchor="middle">${initial}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

const MOCK_THEME: Theme = {
  mode: 'dark',
  tokens: {
    'color-obsidian-950': '#0B0B0D',
    'color-obsidian-900': '#111115',
    'color-obsidian-850': '#16161B',
    'color-obsidian-800': '#1C1C22',
    'color-ink-100': '#ECEAE4',
    'color-ink-200': '#CFCBC0',
    'color-ink-300': '#9C988D',
    'color-ink-400': '#706D64',
    'color-amber-accent': '#D99B3E',
    'color-amber-accent-hover': '#E5AB52',
  },
};

function showToast(params: ToastParams): void {
  const el = document.createElement('div');
  el.textContent = params.description ? `${params.title} — ${params.description}` : params.title;
  el.style.cssText =
    'position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:9999;' +
    'background:#1C1C22;color:#ECEAE4;border:1px solid #2A2A34;border-radius:8px;' +
    'padding:8px 14px;font:13px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.5)';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

/**
 * The launch context, read from the URL query in standalone mode so card
 * actions and new-card flows can be tested without the app:
 *   ?action=cardAction&cardId=demo-mira&contributionId=rename
 *   ?action=newCard&contributionId=generate
 */
function mockContext(): AddonContext | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const action = params.get('action');
  if (action === 'cardAction') {
    const cardId = params.get('cardId');
    if (!cardId) return null;
    return {
      action: 'cardAction',
      cardId,
      contributionId: params.get('contributionId') ?? 'default',
    };
  }
  if (action === 'newCard') {
    return { action: 'newCard', contributionId: params.get('contributionId') ?? 'default' };
  }
  return null;
}

// ---------------------------------------------------------------------------
// API v2 mock data
// ---------------------------------------------------------------------------

const MOCK_CAPABILITIES: ImageCapabilities = {
  img2img: true,
  inpaint: true,
  upscale: true,
  interrogate: true,
  negative: true,
  steps: true,
  samplers: true,
  seed: true,
  denoise: true,
  promptStyle: 'natural',
  pose: true,
};

const MOCK_TEXT_CONNECTIONS: TextConnection[] = [
  {
    id: 'mock-main',
    name: 'Mock main connection',
    preset: 'custom',
    isDefault: true,
    models: [
      { id: 'mock-model-1', label: 'Mock Model 1' },
      { id: 'mock-model-2', label: 'Mock Model 2' },
    ],
    defaultModel: 'mock-model-1',
  },
  { id: 'mock-second', name: 'Mock second connection', preset: 'openrouter', isDefault: false, models: [] },
];

const MOCK_IMAGE_CONNECTIONS = [
  {
    id: 'mock-images',
    name: 'Mock image backend',
    backend: 'mock',
    capabilities: MOCK_CAPABILITIES,
    isDefault: true,
    models: [{ id: 'mock-model-1', label: 'Mock Model 1' }],
    defaultModel: 'mock-model-1',
  },
];

/** The text of a message's content, whether it is a string or v2 parts. */
function messageText(message: LLMMessage | { role: string; content: string }): string {
  if (message.role === 'tool') {
    return (message as { results: { content: string }[] }).results.map((r) => r.content).join(' ');
  }
  const content = (message as { content: string | { type: string; text?: string }[] }).content;
  if (typeof content === 'string') return content;
  return content.map((p) => (p.type === 'text' ? p.text ?? '' : '[image]')).join(' ');
}

/** Fill a tool's arguments from its schema's required properties (mock tool call). */
function mockToolArgs(tool: ToolDef): Record<string, unknown> {
  const params = tool.parameters ?? {};
  const props = (params.properties ?? {}) as Record<string, { type?: string }>;
  const required = Array.isArray(params.required) ? (params.required as string[]) : Object.keys(props);
  const args: Record<string, unknown> = {};
  for (const name of required) {
    const type = props[name]?.type;
    args[name] = type === 'number' || type === 'integer' ? 1 : type === 'boolean' ? true : 'demo';
  }
  return args;
}

/**
 * A generated canvas image: a coloured gradient with the prompt drawn on it.
 * Returns a png data URL. Canvas is unavailable outside a browser; fall back
 * to the SVG portrait there.
 */
function canvasImage(prompt: string, width = 512, height = 512, hue = 28): string {
  if (typeof document === 'undefined') return svgPortrait(prompt);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return svgPortrait(prompt);
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, `hsl(${hue}, 60%, 24%)`);
  gradient.addColorStop(1, `hsl(${(hue + 40) % 360}, 70%, 52%)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(11, 11, 13, 0.72)';
  ctx.fillRect(0, height - 96, width, 96);
  ctx.fillStyle = '#ECEAE4';
  ctx.font = '16px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const label = prompt.length > 60 ? `${prompt.slice(0, 57)}…` : prompt;
  ctx.fillText(label, 16, height - 48, width - 32);
  return canvas.toDataURL('image/png');
}

/** Fake progress ticks, like a real backend reports them (~4/s at most). */
async function fakeProgress(
  onProgress: ((fraction: number, preview?: string) => void) | undefined,
  signal: AbortSignal | undefined,
  preview: string
): Promise<void> {
  if (!onProgress) return;
  for (const fraction of [0.25, 0.5, 0.75]) {
    if (signal?.aborted) throw new MezzanineError('cancelled', 'The call was cancelled.');
    await new Promise((r) => setTimeout(r, 120));
    onProgress(fraction, fraction === 0.5 ? preview : undefined);
  }
  onProgress(1);
}

export function createMockHost(): Mezzanine {
  const cards = demoCards();
  const chats = demoChats();
  const storagePrefix = 'mezzanine-mock:';
  const blobPrefix = 'mezzanine-mock-blob:';
  /** localStorage is small; bigger blobs stay in memory only. */
  const MAX_PERSISTED_BLOB = 2 * 1024 * 1024;
  const blobs = new Map<string, BlobGetResult>();
  let seq = 0;

  const storageKey = (key: string) => storagePrefix + key;

  // Load blobs persisted by an earlier session (small ones only).
  if (typeof localStorage !== 'undefined') {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(blobPrefix)) continue;
      try {
        const entry = JSON.parse(localStorage.getItem(k) ?? 'null') as BlobGetResult | null;
        if (entry && typeof entry.dataUrl === 'string') blobs.set(k.slice(blobPrefix.length), entry);
      } catch {
        // ignore corrupt entries
      }
    }
  }

  const mz: Mezzanine = {
    addonId: 'com.example.namegen',
    permissions: ['llm.chat', 'images.generate', 'cards.read', 'cards.write', 'personas.read', 'chat.read'],
    network: [],
    apiVersion: 2,
    isStandalone: true,

    supports: (version) => 2 >= version,

    context: async () => {
      const ctx = mockContext();
      log('context.get', ctx);
      return ctx;
    },
    done: async (result?: unknown) => {
      log('addon.done', result);
      showToast({ title: 'addon.done', description: JSON.stringify(result) });
    },

    cards: {
      list: async (params) => {
        log('cards.list', params);
        return cards
          .filter((c) => !params?.kind || c.kind === params.kind)
          .map(summary);
      },
      get: async (id): Promise<CardGetResult> => {
        log('cards.get', { id });
        const found = cards.find((c) => c.id === id);
        if (!found) throw new MezzanineError('failed', 'Card not found.');
        return {
          id: found.id,
          kind: found.kind,
          card: found.card,
          ...(found.portrait ? { portrait: found.portrait } : {}),
        };
      },
      save: async (params): Promise<CardsSaveResult> => {
        log('cards.save', { id: params.id, card: params.card });
        const name = params.card.data?.name || 'Untitled';
        if (params.id) {
          const existing = cards.find((c) => c.id === params.id);
          if (!existing) throw new MezzanineError('failed', 'Card not found.');
          existing.card = params.card;
          existing.name = name;
          existing.updatedAt = Date.now();
          if (params.portrait) existing.portrait = params.portrait;
          return { id: existing.id, created: false };
        }
        // Keep the kind when the card declares one, the same way the app's
        // importer reads it (extensions.foliorp.card_type); otherwise character.
        const foliorp = params.card.data?.extensions?.foliorp as
          | { card_type?: unknown }
          | undefined;
        const kind = foliorp?.card_type === 'world' ? 'world' : 'character';
        const card: MockCard = {
          id: `demo-card-${++seq}`,
          kind,
          name,
          card: params.card,
          portrait: params.portrait,
          tags: [],
          updatedAt: Date.now(),
        };
        cards.push(card);
        return { id: card.id, created: true };
      },
      setPortrait: async (id, image) => {
        log('cards.setPortrait', { id, image: `${image.slice(0, 40)}…` });
        const found = cards.find((c) => c.id === id);
        if (!found) throw new MezzanineError('failed', 'Card not found.');
        found.portrait = image;
        return { ok: true };
      },
      images: async (id): Promise<CardsImagesResult> => {
        log('cards.images', { id });
        const found = cards.find((c) => c.id === id);
        if (!found) throw new MezzanineError('failed', 'Card not found.');
        const toEntry = (e: MockImageEntry, source: 'card' | 'chat', chat?: MockChat): CardImageEntry => ({
          id: e.id,
          name: e.name,
          description: e.description,
          ...(e.visualTags ? { visualTags: e.visualTags } : {}),
          ...(e.image ? { image: e.image } : {}),
          source,
          ...(chat ? { chatId: chat.id, chatTitle: chat.title } : {}),
        });
        // The mock holds chat.read, so chat-discovered entries are included.
        const own = chats.filter((c) => c.cardId === id);
        return {
          ...(found.portrait ? { portrait: found.portrait } : {}),
          npcs: [
            ...(found.npcs ?? []).map((e) => toEntry(e, 'card')),
            ...own.flatMap((c) => c.npcs.map((e) => toEntry(e, 'chat', c))),
          ],
          locations: [
            ...(found.locations ?? []).map((e) => toEntry(e, 'card')),
            ...own.flatMap((c) => c.locations.map((e) => toEntry(e, 'chat', c))),
          ],
        };
      },
      setImage: async (params: CardsSetImageParams): Promise<{ ok: true }> => {
        log('cards.setImage', { ...params, image: `${params.image.slice(0, 40)}…` });
        const found = cards.find((c) => c.id === params.id);
        if (!found) throw new MezzanineError('failed', 'Card not found.');
        if (params.target === 'portrait') {
          found.portrait = params.image;
          return { ok: true };
        }
        if (!params.targetId) {
          throw new MezzanineError('bad_request', 'targetId is required for "npc" and "location".');
        }
        const key = params.target === 'npc' ? 'npcs' : 'locations';
        if (params.chatId) {
          const chat = chats.find((c) => c.id === params.chatId);
          if (!chat) throw new MezzanineError('failed', 'Chat not found.');
          if (chat.cardId !== params.id) {
            throw new MezzanineError('failed', `Chat "${chat.title}" does not belong to card "${found.name}".`);
          }
          const target = chat[key].find((e) => e.id === params.targetId);
          if (!target) throw new MezzanineError('failed', `No such ${params.target} in chat "${chat.title}".`);
          target.image = params.image;
          return { ok: true };
        }
        const list = (found[key] ??= []);
        const target = list.find((e) => e.id === params.targetId);
        if (!target) throw new MezzanineError('failed', `No such ${params.target} on card "${found.name}".`);
        target.image = params.image;
        found.updatedAt = Date.now();
        return { ok: true };
      },
    },

    personas: {
      list: async (): Promise<PersonaSummary[]> => {
        log('personas.list', {});
        return [{ id: 'mock-persona', name: 'You', description: 'The default mock persona.' }];
      },
    },

    chat: {
      current: async (): Promise<CurrentChat | null> => {
        log('chat.current', {});
        return null;
      },
    },

    llm: {
      chat: async (params): Promise<LlmChatResult> => {
        const { messages, stream, onDelta, signal, tools } = params;
        log('llm.chat', { messages, stream, tools: tools?.map((t) => t.name) });
        if (signal?.aborted) throw new MezzanineError('cancelled', 'The call was cancelled.');

        // Tool loop: with tools declared and no tool result yet, ask for one
        // call to the first tool; after a tool result, answer in plain text.
        const hasToolResult = messages.some((m) => m.role === 'tool');
        if (tools && tools.length > 0 && !hasToolResult) {
          const tool = tools[0];
          return {
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [{ id: `mock-call-${++seq}`, name: tool.name, args: mockToolArgs(tool) }],
          };
        }

        const lastUser = [...messages].reverse().find((m) => m.role === 'user');
        const lastTool = [...messages].reverse().find((m) => m.role === 'tool');
        const text = lastTool
          ? `Mock reply after the tool result: "${messageText(lastTool).slice(0, 60)}". Run inside Mezzanine for a real model.`
          : `Mock reply${lastUser ? ` to: "${messageText(lastUser).slice(0, 60)}"` : ''}. ` +
            'Run inside Mezzanine for a real model.';
        if (stream && onDelta) {
          for (const word of text.split(' ')) {
            if (signal?.aborted) throw new MezzanineError('cancelled', 'The call was cancelled.');
            await new Promise((r) => setTimeout(r, 40));
            onDelta(word + ' ');
          }
        }
        return { text, finishReason: 'stop', toolCalls: [] };
      },
      connections: async (): Promise<TextConnection[]> => {
        log('llm.connections', {});
        return MOCK_TEXT_CONNECTIONS;
      },
      models: async (connectionId): Promise<TextModel[]> => {
        log('llm.models', { connectionId });
        if (!MOCK_TEXT_CONNECTIONS.some((c) => c.id === connectionId)) {
          throw new MezzanineError('failed', `Unknown text connection "${connectionId}".`);
        }
        return [
          { id: 'mock-model-1', name: 'Mock Model 1', contextLength: 128000 },
          { id: 'mock-model-2', name: 'Mock Model 2', contextLength: 32000 },
        ];
      },
    },

    images: {
      generate: async ({ prompt, signal, onProgress, count }): Promise<ImageGenerateResult> => {
        log('images.generate', { prompt: prompt.slice(0, 80), count });
        if (signal?.aborted) throw new MezzanineError('cancelled', 'The call was cancelled.');
        const dataUrl = canvasImage(prompt);
        await fakeProgress(onProgress, signal, dataUrl);
        const n = Math.min(8, Math.max(1, count ?? 1));
        const images: GeneratedImage[] = Array.from({ length: n }, (_, i) => ({
          dataUrl: i === 0 ? dataUrl : canvasImage(prompt, 512, 512, 28 + i * 40),
          mime: 'image/png',
          seed: 1000 + i,
        }));
        return { dataUrl: images[0].dataUrl, mime: 'image/png', images };
      },
      connections: async () => {
        log('images.connections', {});
        return MOCK_IMAGE_CONNECTIONS;
      },
      models: async (params): Promise<string[] | ImageModelInfo[]> => {
        log('images.models', params);
        const ids = ['mock-model-1', 'mock-model-2'];
        if (params?.detailed) {
          return ids.map((id) => ({ id, name: id === 'mock-model-1' ? 'Mock Model 1' : 'Mock Model 2' }));
        }
        return ids;
      },
      samplers: async (connectionId) => {
        log('images.samplers', { connectionId });
        return ['euler', 'dpm++ 2M', 'ddim'];
      },
      upscalers: async (connectionId) => {
        log('images.upscalers', { connectionId });
        return ['4x-MockSharp', '2x-MockSoft'];
      },
      modelDefaults: async (model, connectionId): Promise<ProviderDefaults | null> => {
        log('images.modelDefaults', { model, connectionId });
        return { steps: 20, cfg: 7, sampler: 'euler' };
      },
      edit: async ({ prompt, image, signal, onProgress }): Promise<ImageEditResult> => {
        log('images.edit', { prompt: prompt.slice(0, 80), image: `${image.slice(0, 40)}…` });
        if (signal?.aborted) throw new MezzanineError('cancelled', 'The call was cancelled.');
        const dataUrl = canvasImage(`edited: ${prompt}`, 512, 512, 200);
        await fakeProgress(onProgress, signal, dataUrl);
        return { images: [{ dataUrl, mime: 'image/png', seed: 2000 }] };
      },
      upscale: async ({ image, scale, signal, onProgress }): Promise<ImageUpscaleResult> => {
        log('images.upscale', { scale, image: `${image.slice(0, 40)}…` });
        if (signal?.aborted) throw new MezzanineError('cancelled', 'The call was cancelled.');
        const dataUrl = canvasImage(`upscaled x${scale}`, 512, 512, 120);
        await fakeProgress(onProgress, signal, dataUrl);
        return { dataUrl, mime: 'image/png', seed: 3000 };
      },
      interrogate: async ({ image }): Promise<ImageInterrogateResult> => {
        log('images.interrogate', { image: `${image.slice(0, 40)}…` });
        return { text: 'A mock caption: a coloured gradient with a line of text on it.' };
      },
    },

    blobs: {
      put: async (key, dataUrl) => {
        log('blobs.put', { key, dataUrl: `${dataUrl.slice(0, 40)}…` });
        const m = /^data:([^;,]+)?;base64,(.*)$/s.exec(dataUrl);
        if (!m) throw new MezzanineError('bad_request', 'dataUrl must be a valid base64 data URL.');
        if (!key || key.length > 200) throw new MezzanineError('bad_request', 'key must be 1–200 characters.');
        const size = Math.floor((m[2].length * 3) / 4);
        if (size > 50 * 1024 * 1024) {
          throw new MezzanineError('failed', 'That file is too large (max 50 MB per blob).');
        }
        const entry: BlobGetResult = {
          key,
          dataUrl,
          mime: (m[1] || 'application/octet-stream').toLowerCase(),
          size,
          updatedAt: Date.now(),
        };
        blobs.set(key, entry);
        if (size <= MAX_PERSISTED_BLOB && typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(blobPrefix + key, JSON.stringify(entry));
          } catch {
            // localStorage quota reached: the blob stays in memory for this session.
          }
        }
        return { size };
      },
      get: async (key): Promise<BlobGetResult | null> => {
        log('blobs.get', { key });
        return blobs.get(key) ?? null;
      },
      remove: async (key) => {
        log('blobs.remove', { key });
        blobs.delete(key);
        if (typeof localStorage !== 'undefined') localStorage.removeItem(blobPrefix + key);
      },
      list: async (prefix): Promise<BlobMeta[]> => {
        log('blobs.list', { prefix });
        return [...blobs.values()]
          .filter((b) => !prefix || b.key.startsWith(prefix))
          .map(({ key, size, mime, updatedAt }) => ({ key, size, mime, updatedAt }));
      },
      usage: async () => {
        log('blobs.usage', {});
        const used = [...blobs.values()].reduce((sum, b) => sum + b.size, 0);
        return { used, quota: 2 * 1024 * 1024 * 1024 };
      },
    },

    storage: {
      get: async (key) => {
        log('storage.get', { key });
        const raw = localStorage.getItem(storageKey(key));
        return raw === null ? null : JSON.parse(raw);
      },
      set: async (key, value) => {
        log('storage.set', { key, value });
        localStorage.setItem(storageKey(key), JSON.stringify(value));
      },
      remove: async (key) => {
        log('storage.remove', { key });
        localStorage.removeItem(storageKey(key));
      },
      keys: async () => {
        log('storage.keys', {});
        return Object.keys(localStorage)
          .filter((k) => k.startsWith(storagePrefix))
          .map((k) => k.slice(storagePrefix.length));
      },
    },

    ui: {
      toast: async (params) => {
        log('ui.toast', params);
        showToast(params);
      },
      theme: async () => {
        log('ui.theme', {});
        return MOCK_THEME;
      },
      setTitle: async (title) => {
        log('ui.setTitle', { title });
        document.title = title;
      },
    },

    files: {
      open: async (params): Promise<FileOpenResult | null> => {
        log('files.open', params);
        return new Promise((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          if (params?.accept) input.accept = params.accept.join(',');
          input.onchange = () => {
            const file = input.files?.[0];
            if (!file) {
              resolve(null);
              return;
            }
            const reader = new FileReader();
            reader.onload = () => {
              if (params?.as === 'dataUrl') {
                resolve({ name: file.name, dataUrl: String(reader.result) });
              } else {
                resolve({ name: file.name, text: String(reader.result) });
              }
            };
            if (params?.as === 'dataUrl') reader.readAsDataURL(file);
            else reader.readAsText(file);
          };
          // Cancel: the picker closes without onchange in most browsers; also
          // resolve on window focus returning with no file selected.
          window.addEventListener('focus', () => setTimeout(() => resolve(null), 500), { once: true });
          input.click();
        });
      },
      save: async (params) => {
        log('files.save', { name: params.name });
        const blob = params.dataUrl
          ? await (await fetch(params.dataUrl)).blob()
          : new Blob([params.text ?? ''], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = params.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return { saved: true };
      },
    },

    net: {
      fetch: async (params): Promise<NetFetchResult> => {
        log('net.fetch', { url: params.url, method: params.method ?? 'GET' });
        const res = await fetch(params.url, {
          method: params.method ?? 'GET',
          headers: params.headers,
          body: params.body,
        });
        const headers: Record<string, string> = {};
        res.headers.forEach((value, key) => {
          headers[key] = value;
        });
        const body =
          params.as === 'base64'
            ? btoa(String.fromCharCode(...new Uint8Array(await res.arrayBuffer())))
            : await res.text();
        return { status: res.status, headers, body };
      },
    },
  };

  return mz;
}
