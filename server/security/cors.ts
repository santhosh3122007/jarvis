import type { NextFunction, Request, Response } from 'express';
import type { ServerConfig } from '../config.js';

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '').toLowerCase();
}

export function createCorsMiddleware(config: ServerConfig) {
  const allowlist = new Set(
    config.corsOrigins
      .filter((o) => o !== '*')
      .map(normalizeOrigin)
  );

  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.header('origin');
    const host = req.header('x-forwarded-host') || req.header('host') || '';

    // Native mobile clients (Android OkHttp) do not send an Origin header.
    if (!origin) {
      next();
      return;
    }

    const normalized = normalizeOrigin(origin);
    let sameOrigin = false;
    if (host) {
      try {
        const parsed = new URL(origin);
        sameOrigin = parsed.host.toLowerCase() === host.toLowerCase();
      } catch {
        sameOrigin = false;
      }
    }

    const allowed = sameOrigin || allowlist.has(normalized);

    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Jarvis-Token, X-Request-Id, Idempotency-Key, X-Client-Platform, X-Client-Version'
      );
      res.setHeader('Access-Control-Max-Age', '600');
    }

    if (req.method === 'OPTIONS') {
      if (!allowed) {
        res.status(403).json({
          error: 'Origin not allowed by CORS policy.',
          code: 'CORS_FORBIDDEN',
          requestId: req.requestId,
        });
        return;
      }
      res.status(204).end();
      return;
    }

    if (!allowed && req.path.startsWith('/api/')) {
      res.status(403).json({
        error: 'Origin not allowed by CORS policy.',
        code: 'CORS_FORBIDDEN',
        requestId: req.requestId,
      });
      return;
    }

    next();
  };
}
