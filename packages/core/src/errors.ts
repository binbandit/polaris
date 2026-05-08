/**
 * Polaris error hierarchy. Every thrown error from the engine inherits from
 * `PolarisError` so the host can render structured diagnostics rather than
 * a stringified Error.
 */
export class PolarisError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  override readonly cause?: unknown;
  readonly fields: Readonly<Record<string, unknown>>;

  constructor(
    code: string,
    message: string,
    opts: { retryable?: boolean; cause?: unknown; fields?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.retryable = opts.retryable ?? false;
    if (opts.cause !== undefined) this.cause = opts.cause;
    this.fields = Object.freeze({ ...(opts.fields ?? {}) });
  }
}

export class ProviderError extends PolarisError {
  constructor(
    code: string,
    message: string,
    opts: ConstructorParameters<typeof PolarisError>[2] & { provider: string; status?: number } = {
      provider: 'unknown',
    },
  ) {
    super(code, message, {
      ...opts,
      fields: { provider: opts.provider, status: opts.status, ...opts.fields },
    });
  }
}

export class ToolError extends PolarisError {
  constructor(
    code: string,
    message: string,
    opts: ConstructorParameters<typeof PolarisError>[2] & { tool: string } = { tool: 'unknown' },
  ) {
    super(code, message, { ...opts, fields: { tool: opts.tool, ...opts.fields } });
  }
}

export class PermissionDenied extends PolarisError {
  constructor(
    message: string,
    opts: { tool: string; capabilities: readonly string[]; rule?: unknown },
  ) {
    super('PERMISSION_DENIED', message, { fields: { ...opts } });
  }
}

export class ValidationError extends PolarisError {
  constructor(message: string, opts: { schema?: unknown; input?: unknown; path?: string } = {}) {
    super('VALIDATION_ERROR', message, { fields: opts });
  }
}

export class CompactionConflict extends PolarisError {
  constructor() {
    super('COMPACTION_IN_PROGRESS', 'Another compaction is already running for this session.', {
      retryable: true,
    });
  }
}

export class CancelledError extends PolarisError {
  constructor(reason = 'cancelled') {
    super('CANCELLED', reason);
  }
}

export class StreamProtocolError extends PolarisError {
  constructor(message: string, opts: { provider: string; raw?: unknown }) {
    super('STREAM_PROTOCOL', message, { fields: opts });
  }
}
