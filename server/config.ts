import path from 'node:path';

export interface DeviceTokenEntry {
  deviceId: string;
  token: string;
}

export interface ServerConfig {
  appName: string;
  port: number;
  host: string;
  nodeEnv: string;
  isProduction: boolean;
  defaultCity: string;
  intentConfidence: number;
  llmEnabled: boolean;
  llmProviderOrder: string[];
  llmTimeoutMs: number;
  llmMaxRetries: number;
  groqApiKey: string;
  groqModel: string;
  geminiApiKey: string;
  geminiModel: string;
  localLlmUrl: string;
  localLlmModel: string;
  sharedToken: string;
  deviceTokens: DeviceTokenEntry[];
  corsOrigins: string[];
  rateLimitRpm: number;
  llmRateLimitRpm: number;
  dailyLlmCap: number;
  dataFile: string;
  confirmationTtlMs: number;
  idempotencyTtlMs: number;
  allowDevUnauthenticated: boolean;
}

function parseDeviceTokens(raw?: string): DeviceTokenEntry[] {
  if (!raw || !raw.trim()) return [];
  const entries: DeviceTokenEntry[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const sepIdx = trimmed.indexOf(':');
    if (sepIdx <= 0 || sepIdx === trimmed.length - 1) continue;
    const deviceId = trimmed.slice(0, sepIdx).trim();
    const token = trimmed.slice(sepIdx + 1).trim();
    if (deviceId && token) {
      entries.push({ deviceId, token });
    }
  }
  return entries;
}

function parseCsv(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parsePositiveInt(raw: string | undefined, fallback: number, min = 1, max = 1_000_000): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function parseNonNegativeInt(raw: string | undefined, fallback: number, min = 0, max = 100): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function sanitizeModelName(raw: string | undefined, fallback: string): string {
  const val = (raw || '').trim();
  if (!val || /^replace[-_ ]with/i.test(val)) return fallback;
  return val;
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
  '100.100.100.200',
]);

export function isSafeLocalLlmUrl(rawUrl: string): { safe: boolean; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { safe: true };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { safe: false, reason: 'LOCAL_LLM_URL must use http: or https: protocol.' };
    }
    if (parsed.username || parsed.password) {
      return { safe: false, reason: 'LOCAL_LLM_URL must not contain embedded credentials.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (BLOCKED_METADATA_HOSTS.has(host)) {
      return { safe: false, reason: 'LOCAL_LLM_URL cannot target cloud metadata hosts.' };
    }
    return { safe: true };
  } catch {
    return { safe: false, reason: 'LOCAL_LLM_URL is not a valid URL.' };
  }
}

export interface ConfigValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateConfig(config: ServerConfig): ConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (config.localLlmUrl) {
    const check = isSafeLocalLlmUrl(config.localLlmUrl);
    if (!check.safe && check.reason) {
      errors.push(check.reason);
    }
  }

  const hasAuth = Boolean(config.sharedToken) || config.deviceTokens.length > 0;
  if (!hasAuth) {
    if (config.isProduction) {
      errors.push('Production startup aborted: set SHARED_TOKEN or DEVICE_TOKENS (fail-closed).');
    } else if (config.allowDevUnauthenticated) {
      warnings.push('ALLOW_DEV_UNAUTHENTICATED=true is active in development mode. Disable before deploying.');
    } else {
      warnings.push('No SHARED_TOKEN or DEVICE_TOKENS configured; protected API routes will return 503.');
    }
  }

  if (config.llmEnabled && !config.groqApiKey && !config.geminiApiKey && !config.localLlmUrl) {
    warnings.push('LLM_ENABLED=true but no provider API key or LOCAL_LLM_URL is configured.');
  }

  if (config.corsOrigins.includes('*')) {
    warnings.push('Wildcard "*" in CORS_ORIGINS is ignored on authenticated API routes.');
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const confidenceRaw = Number(env.INTENT_CONFIDENCE);
  const intentConfidence =
    Number.isFinite(confidenceRaw) && confidenceRaw >= 0.1 && confidenceRaw <= 0.99
      ? confidenceRaw
      : 0.6;

  const providerOrderRaw = parseCsv(env.LLM_PROVIDER_ORDER);
  const llmProviderOrder =
    providerOrderRaw.length > 0 ? providerOrderRaw.map((p) => p.toLowerCase()) : ['groq', 'gemini'];

  const sharedToken = (env.SHARED_TOKEN || '').trim();
  const deviceTokens = parseDeviceTokens(env.DEVICE_TOKENS);

  return {
    appName: (env.APP_NAME || 'JARVIS').trim(),
    port: parsePositiveInt(env.PORT, 3000, 1, 65_535),
    host: (env.HOST || '0.0.0.0').trim() || '0.0.0.0',
    nodeEnv,
    isProduction,
    defaultCity: (env.DEFAULT_CITY || 'Chennai').trim(),
    intentConfidence,
    llmEnabled: env.LLM_ENABLED === 'true',
    llmProviderOrder,
    llmTimeoutMs: parsePositiveInt(env.LLM_TIMEOUT_MS, 25_000, 1_000, 120_000),
    llmMaxRetries: parseNonNegativeInt(env.LLM_MAX_RETRIES, 2, 0, 5),
    groqApiKey: (env.GROQ_API_KEY || '').trim(),
    groqModel: sanitizeModelName(env.GROQ_MODEL, 'llama-3.3-70b-versatile'),
    geminiApiKey: (env.GEMINI_API_KEY || '').trim(),
    geminiModel: sanitizeModelName(env.GEMINI_MODEL, 'gemini-helium'),
    localLlmUrl: (env.LOCAL_LLM_URL || '').trim(),
    localLlmModel: sanitizeModelName(env.LOCAL_LLM_MODEL, ''),
    sharedToken,
    deviceTokens,
    corsOrigins: parseCsv(env.CORS_ORIGINS),
    rateLimitRpm: parsePositiveInt(env.RATE_LIMIT_RPM, 60, 1, 10_000),
    llmRateLimitRpm: parsePositiveInt(env.LLM_RATE_LIMIT_RPM, 15, 1, 1_000),
    dailyLlmCap: parsePositiveInt(env.DAILY_LLM_CAP, 100, 1, 100_000),
    dataFile: (env.JARVIS_DATA_FILE || path.join(process.cwd(), 'data', 'jarvis-db.json')).trim(),
    confirmationTtlMs: parsePositiveInt(env.CONFIRMATION_TTL_MS, 5 * 60 * 1000, 10_000, 3_600_000),
    idempotencyTtlMs: parsePositiveInt(env.IDEMPOTENCY_TTL_MS, 10 * 60 * 1000, 10_000, 3_600_000),
    // Never allow unauthenticated bypass in production regardless of env value
    allowDevUnauthenticated: !isProduction && env.ALLOW_DEV_UNAUTHENTICATED === 'true',
  };
}
