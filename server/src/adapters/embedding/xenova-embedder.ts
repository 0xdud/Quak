import type { FeatureExtractionPipeline } from '@xenova/transformers';
import type { Embedder } from '../../core/ports';

const MODEL_ID = 'Xenova/multilingual-e5-small';

/** Confirmed by actually running the model, not assumed from its name — e5-small is 384, not the 1024 an earlier migration guessed before this class existed. */
const DIMENSIONS = 384;

/**
 * In-process, free, multilingual (handles Romanian) sentence embeddings via
 * transformers.js — no external embedding API, no per-call cost. ~1GB RAM
 * once loaded (size the VPS accordingly, per the plan); the model loads
 * lazily on first `embed()` call, so importing this class doesn't pay that
 * cost by itself.
 *
 * `@xenova/transformers` ships ESM-only; this codebase compiles to
 * CommonJS, so a top-level `import` would `require()` it at runtime and
 * crash with `ERR_REQUIRE_ESM` — confirmed by hitting exactly that before
 * switching to a dynamic `import()` inside the method that needs it.
 */
export class XenovaEmbedder implements Embedder {
  readonly dimensions = DIMENSIONS;
  private pipelinePromise: Promise<FeatureExtractionPipeline> | null = null;

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    const extractor = await this.getExtractor();
    // e5's own training convention — the model expects a "query: " prefix,
    // and dropping it measurably hurts similarity quality.
    const prefixed = texts.map((text) => `query: ${text}`);
    const output = await extractor(prefixed, { pooling: 'mean', normalize: true });
    return output.tolist() as number[][];
  }

  private getExtractor(): Promise<FeatureExtractionPipeline> {
    if (!this.pipelinePromise) {
      this.pipelinePromise = import('@xenova/transformers').then(({ pipeline }) =>
        pipeline('feature-extraction', MODEL_ID),
      );
    }
    return this.pipelinePromise;
  }
}
