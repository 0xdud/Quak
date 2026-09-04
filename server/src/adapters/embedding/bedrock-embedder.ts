import type { Embedder } from '../../core/ports';

/**
 * Deliberately unimplemented. Its entire purpose is T3.1's stated goal:
 * prove `Embedder` is a real, swappable port — XenovaEmbedder -> Bedrock is
 * an `adapters/` change only, nothing in `core/` or the clustering service
 * that consumes this port would need to change. Not wired into any real
 * composition; nothing calls this class today.
 */
export class BedrockEmbedder implements Embedder {
  constructor(readonly dimensions: number) {}

  async embed(_texts: string[]): Promise<number[][]> {
    throw new Error('BedrockEmbedder is not implemented — it exists to prove the Embedder port is swappable, not for real use.');
  }
}
