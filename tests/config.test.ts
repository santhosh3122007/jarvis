import { describe, expect, it } from 'vitest';
import { isSafeLocalLlmUrl, loadConfig, validateConfig } from '../server/config.js';

describe('Environment Configuration & Startup Validation', () => {
  it('supplies safe defaults when optional env vars are omitted', () => {
    const cfg = loadConfig({ NODE_ENV: 'development' });
    expect(cfg.port).toBe(3000);
    expect(cfg.llmEnabled).toBe(false);
    expect(cfg.groqModel).toBe('llama-3.3-70b-versatile');
    expect(cfg.geminiModel).toBe('gemini-helium');
    expect(cfg.allowDevUnauthenticated).toBe(false);
    expect(cfg.rateLimitRpm).toBe(60);
    expect(cfg.dailyLlmCap).toBe(100);
  });

  it('replaces placeholder model names with safe defaults', () => {
    const cfg = loadConfig({
      GROQ_MODEL: 'replace-with-your-groq-model-name',
      GEMINI_MODEL: 'replace-with-your-gemini-model-name',
    });
    expect(cfg.groqModel).toBe('llama-3.3-70b-versatile');
    expect(cfg.geminiModel).toBe('gemini-helium');
  });

  it('always disables ALLOW_DEV_UNAUTHENTICATED in production', () => {
    const cfg = loadConfig({
      NODE_ENV: 'production',
      ALLOW_DEV_UNAUTHENTICATED: 'true',
    });
    expect(cfg.allowDevUnauthenticated).toBe(false);
  });

  it('blocks unsafe cloud metadata hosts and embedded credentials in LOCAL_LLM_URL', () => {
    expect(isSafeLocalLlmUrl('http://169.254.169.254/latest/meta-data').safe).toBe(false);
    expect(isSafeLocalLlmUrl('http://metadata.google.internal/').safe).toBe(false);
    expect(isSafeLocalLlmUrl('http://user:pass@localhost:11434').safe).toBe(false);
    expect(isSafeLocalLlmUrl('ftp://localhost:11434').safe).toBe(false);
    expect(isSafeLocalLlmUrl('http://127.0.0.1:11434').safe).toBe(true);
    expect(isSafeLocalLlmUrl('https://ollama.example.com').safe).toBe(true);
  });

  it('reports invalid config errors and warnings cleanly without leaking secrets', () => {
    const cfg = loadConfig({
      NODE_ENV: 'production',
      SHARED_TOKEN: 'super-secret-token-value',
      LOCAL_LLM_URL: 'http://169.254.169.254/latest',
      CORS_ORIGINS: '*',
    });
    const res = validateConfig(cfg);
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toContain('metadata');
    expect(res.warnings.join(' ')).toContain('Wildcard');
    expect(JSON.stringify(res)).not.toContain('super-secret-token-value');
  });

  it('fails closed in production when auth credentials are missing and honors PORT/HOST/LLM_MAX_RETRIES=0', () => {
    const cfg = loadConfig({
      NODE_ENV: 'production',
      PORT: '4040',
      HOST: '127.0.0.1',
      LLM_MAX_RETRIES: '0',
    });
    expect(cfg.port).toBe(4040);
    expect(cfg.host).toBe('127.0.0.1');
    expect(cfg.llmMaxRetries).toBe(0);
    const res = validateConfig(cfg);
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toContain('SHARED_TOKEN');
  });
});
