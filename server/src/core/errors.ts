/**
 * Error taxonomy for the ingestion and classification pipeline.
 *
 * The only distinction that matters to a retry queue is `TransientError` vs
 * `PermanentError` — T1.6's BullMQ jobs check `instanceof TransientError` and
 * retry only those; a `PermanentError` retrying just burns the job's retry
 * budget on something that will never succeed (a 404, a selector that no
 * longer matches, a malformed API key).
 *
 * `FetchError` and `ParseError` are the two failure sites in the T1.2
 * `fetchRaw() -> parse() -> normalize()` pipeline, and each defaults to the
 * retryability that's true most of the time: a fetch failure is usually the
 * network's fault (timeout, connection reset, a transient 5xx) and worth
 * retrying, while a parse failure means the page or feed structure didn't
 * match what the adapter expected — retrying won't fix a broken selector.
 *
 * That default isn't absolute: a fetch that came back 404 or 410 is not
 * going to succeed on retry either. A source adapter that can tell the
 * difference should throw `PermanentError` directly instead of `FetchError`
 * in that case, rather than stretching `FetchError` to cover both.
 */
export abstract class PipelineError extends Error {
  /**
   * Declared explicitly rather than relying on the built-in `Error` cause
   * option — that needs the ES2022 lib, and this project targets ES2020.
   */
  readonly cause?: unknown;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = new.target.name;
    this.cause = options?.cause;
  }
}

/** Retry-worthy: network blip, timeout, 429/503. */
export class TransientError extends PipelineError {}

/** Never retry: 404/410, invalid selector, auth failure, malformed config. */
export class PermanentError extends PipelineError {}

/** A source could not be fetched — undici error, DNS failure, timeout, unexpected 5xx. */
export class FetchError extends TransientError {
  constructor(
    message: string,
    readonly sourceId: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/** A source responded, but its content didn't parse as expected — malformed XML, a selector that found nothing. */
export class ParseError extends PermanentError {
  constructor(
    message: string,
    readonly sourceId: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}
