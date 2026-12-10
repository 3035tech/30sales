function safeCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Z0-9_]{1,80}$/.test(value) ? value : undefined;
}

function safeName(value: unknown): string {
  return value instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,79}$/.test(value.name) ? value.name : 'UnknownError';
}

/** Returns bounded error metadata without logging messages, payloads, or secrets. */
export function safeErrorDiagnostics(error: unknown): {
  readonly errorType: string;
  readonly errorCode?: string;
  readonly causeType?: string;
  readonly causeCode?: string;
} {
  const root = typeof error === 'object' && error !== null ? error : null;
  const cause = root && 'cause' in root ? root.cause : undefined;
  const causeFields = typeof cause === 'object' && cause !== null ? cause : null;
  const errorCode = root && 'code' in root ? safeCode(root.code) : undefined;
  const causeCode = causeFields && 'code' in causeFields ? safeCode(causeFields.code) : undefined;
  return {
    errorType: safeName(error),
    ...(errorCode ? { errorCode } : {}),
    ...(causeFields ? { causeType: safeName(cause) } : {}),
    ...(causeCode ? { causeCode } : {}),
  };
}
