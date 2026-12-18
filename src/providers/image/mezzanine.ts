/**
 * Addon build only: the full image engine through the user's Mezzanine image
 * connections (addon API v2). The Connection carries the host connection id
 * and the host-reported capabilities in extra (see addon/connections.ts);
 * URLs and keys never reach the addon — the host makes the calls.
 * Blobs cross as base64 data URLs (addon/blobUrl.ts).
 */
import type { Connection } from '../../db/schema';
import { getMz } from '../../addon/host';
import { blobToDataUrl, dataUrlToBlob } from '../../addon/blobUrl';
import type {
  BackendCapabilities,
  GenContext,
  GenImage,
  GenParams,
  ImageBackend,
  ImageModelInfo,
  Img2ImgParams,
  UpscaleOptions,
} from './types';
import type { ProviderDefaults } from '../../lib/recommended';

const FALLBACK_CAPABILITIES: BackendCapabilities = {
  img2img: false,
  inpaint: false,
  upscale: false,
  interrogate: false,
  negative: false,
  steps: false,
  samplers: false,
  seed: false,
  denoise: false,
  promptStyle: 'natural',
};

/**
 * The host validates width/height 256–2048 for images.generate/edit. Fit the
 * requested size into that range, keeping the aspect ratio: scale up when a
 * side is under 256, down when over 2048, round to a multiple of 8, and clamp
 * each side into 256..2048 when the aspect ratio cannot fit (e.g. 128×4096).
 * The source image itself is sent as is — the backends resize.
 */
function fitHostSize(width: number, height: number): { width: number; height: number } {
  let factor = 1;
  const mn = Math.min(width, height);
  const mx = Math.max(width, height);
  if (mn < 256) factor = 256 / mn;
  if (mx * factor > 2048) factor = 2048 / mx;
  const round8 = (n: number) => Math.round(n / 8) * 8;
  const clamp = (n: number) => Math.min(2048, Math.max(256, n));
  return { width: clamp(round8(width * factor)), height: clamp(round8(height * factor)) };
}

export class MezzanineImageBackend implements ImageBackend {
  readonly capabilities: BackendCapabilities;

  constructor(private readonly conn: Connection) {
    const host = (conn.extra?.capabilities ?? {}) as Partial<BackendCapabilities>;
    this.capabilities = { ...FALLBACK_CAPABILITIES, ...host };
  }

  private host() {
    const mz = getMz();
    if (!mz) throw new Error('The Mezzanine connection is not ready yet.');
    return mz;
  }

  private get connectionId(): string | undefined {
    return this.conn.extra?.mzId as string | undefined;
  }

  async txt2img(p: GenParams, ctx?: GenContext): Promise<GenImage[]> {
    const mz = this.host();
    const size = fitHostSize(p.width, p.height);
    const result = await mz.images.generate({
      connectionId: this.connectionId,
      model: p.model,
      prompt: p.prompt,
      negativePrompt: p.negative,
      width: size.width,
      height: size.height,
      steps: p.steps,
      cfg: p.cfg,
      sampler: p.sampler,
      seed: p.seed,
      count: p.count,
      pose: p.pose ? await blobToDataUrl(p.pose) : undefined,
      signal: ctx?.signal,
      onProgress: ctx?.onProgress,
    });
    return result.images.map((img) => ({ blob: dataUrlToBlob(img.dataUrl), seed: img.seed }));
  }

  async img2img(p: Img2ImgParams, ctx?: GenContext): Promise<GenImage[]> {
    const mz = this.host();
    const size = fitHostSize(p.width, p.height);
    const result = await mz.images.edit({
      connectionId: this.connectionId,
      model: p.model,
      image: await blobToDataUrl(p.image),
      denoise: p.denoise,
      mask: p.mask ? await blobToDataUrl(p.mask) : undefined,
      reference: p.reference,
      references: p.references ? await Promise.all(p.references.map((r) => blobToDataUrl(r))) : undefined,
      prompt: p.prompt,
      negativePrompt: p.negative,
      width: size.width,
      height: size.height,
      steps: p.steps,
      cfg: p.cfg,
      sampler: p.sampler,
      seed: p.seed,
      count: p.count,
      signal: ctx?.signal,
      onProgress: ctx?.onProgress,
    });
    return result.images.map((img) => ({ blob: dataUrlToBlob(img.dataUrl), seed: img.seed }));
  }

  async upscale(image: Blob, scale: number, ctx?: GenContext, opts?: UpscaleOptions): Promise<GenImage> {
    const mz = this.host();
    const result = await mz.images.upscale({
      connectionId: this.connectionId,
      model: opts?.model,
      image: await blobToDataUrl(image),
      scale,
      signal: ctx?.signal,
      onProgress: ctx?.onProgress,
    });
    return { blob: dataUrlToBlob(result.dataUrl), seed: result.seed };
  }

  async interrogate(image: Blob): Promise<string> {
    const mz = this.host();
    const result = await mz.images.interrogate({
      connectionId: this.connectionId,
      image: await blobToDataUrl(image),
    });
    return result.text;
  }

  async listModels(): Promise<string[]> {
    const mz = this.host();
    const models = await mz.images.models({ connectionId: this.connectionId });
    return models.map((m) => (typeof m === 'string' ? m : m.id));
  }

  async listModelsDetailed(): Promise<ImageModelInfo[]> {
    const mz = this.host();
    const models = await mz.images.models({ connectionId: this.connectionId, detailed: true });
    // The host falls back to {id} objects when the backend has no detailed list.
    return models.map((m) => (typeof m === 'string' ? { id: m } : m));
  }

  async listSamplers(): Promise<string[]> {
    const mz = this.host();
    return mz.images.samplers(this.connectionId);
  }

  async listUpscalers(): Promise<string[]> {
    const mz = this.host();
    return mz.images.upscalers(this.connectionId);
  }

  async modelDefaults(model: string): Promise<ProviderDefaults | undefined> {
    const mz = this.host();
    const defaults = await mz.images.modelDefaults(model, this.connectionId);
    return defaults ?? undefined;
  }
}
