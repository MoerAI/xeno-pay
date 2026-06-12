const REDACT_KEYS = /pan|cvv|cvc|number|secret|private|token|key/i;

function redact(obj: unknown): unknown {
  if (typeof obj !== 'object' || obj === null) return obj;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    result[key] = REDACT_KEYS.test(key) ? '[REDACTED]' : redact(value);
  }
  return result;
}

function redactedFields(data?: unknown): Record<string, unknown> {
  const redacted = redact(data);
  return typeof redacted === 'object' && redacted !== null && !Array.isArray(redacted) ? (redacted as Record<string, unknown>) : {};
}

export const logger = {
  info: (msg: string, data?: unknown) => console.log(JSON.stringify({ level: 'info', msg, ...redactedFields(data), ts: Date.now() })),
  warn: (msg: string, data?: unknown) => console.warn(JSON.stringify({ level: 'warn', msg, ...redactedFields(data), ts: Date.now() })),
  error: (msg: string, data?: unknown) => console.error(JSON.stringify({ level: 'error', msg, ...redactedFields(data), ts: Date.now() })),
};
