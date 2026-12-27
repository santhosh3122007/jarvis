type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const SENSITIVE_KEY_PATTERN = /(token|secret|key|password|authorization|cookie|credential)/i;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;

function redactValue(key: string, value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (SENSITIVE_KEY_PATTERN.test(key)) {
    return '[REDACTED]';
  }
  if (typeof value === 'string') {
    const redacted = value.replace(BEARER_PATTERN, 'Bearer [REDACTED]');
    return redacted.length > 500 ? `${redacted.slice(0, 500)}...[truncated]` : redacted;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item, idx) => redactValue(String(idx), item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactValue(k, v, depth + 1);
    }
    return out;
  }
  return value;
}

export interface Logger {
  debug(event: string, meta?: Record<string, unknown>): void;
  info(event: string, meta?: Record<string, unknown>): void;
  warn(event: string, meta?: Record<string, unknown>): void;
  error(event: string, meta?: Record<string, unknown>): void;
}

export function createLogger(scope = 'jarvis', silent = process.env.NODE_ENV === 'test'): Logger {
  function write(level: LogLevel, event: string, meta?: Record<string, unknown>): void {
    if (silent && level !== 'error') return;
    const entry = {
      ts: new Date().toISOString(),
      level,
      scope,
      event,
      ...(meta ? (redactValue('root', meta) as Record<string, unknown>) : {}),
    };
    const line = JSON.stringify(entry);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  return {
    debug: (event, meta) => write('debug', event, meta),
    info: (event, meta) => write('info', event, meta),
    warn: (event, meta) => write('warn', event, meta),
    error: (event, meta) => write('error', event, meta),
  };
}

export const logger = createLogger('jarvis');
