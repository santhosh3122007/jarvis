import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { ServerConfig } from '../config.js';
import type { Logger } from '../logger.js';

export interface AuthPrincipal {
  id: string;
  kind: 'shared' | 'device' | 'dev_anonymous';
  deviceId: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      principal?: AuthPrincipal;
      requestId?: string;
    }
  }
}

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf-8').digest();
}

function constantTimeEquals(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function extractPresentedToken(req: Request): string {
  const authHeader = req.header('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const legacyHeader = req.header('x-jarvis-token') || '';
  return legacyHeader.trim();
}

export function isAuthConfigured(config: ServerConfig): boolean {
  return Boolean(config.sharedToken) || config.deviceTokens.length > 0;
}

export function verifyToken(token: string, config: ServerConfig): AuthPrincipal | null {
  if (!token) return null;

  if (config.sharedToken && constantTimeEquals(token, config.sharedToken)) {
    return { id: 'shared:primary', kind: 'shared', deviceId: null };
  }

  for (const entry of config.deviceTokens) {
    if (constantTimeEquals(token, entry.token)) {
      return {
        id: `device:${entry.deviceId}`,
        kind: 'device',
        deviceId: entry.deviceId,
      };
    }
  }

  return null;
}

export function createRequestIdMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const incoming = req.header('x-request-id')?.trim();
    const validIncoming =
      incoming && /^[A-Za-z0-9\-_.]{8,64}$/.test(incoming) ? incoming : null;
    const requestId = validIncoming || crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  };
}

export function createAuthMiddleware(config: ServerConfig, log: Logger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const configured = isAuthConfigured(config);

    if (!configured) {
      if (config.isProduction || !config.allowDevUnauthenticated) {
        log.warn('auth.unconfigured_reject', {
          requestId: req.requestId,
          path: req.path,
          method: req.method,
        });
        res.status(503).json({
          error: 'Authentication is not configured on the server. Set SHARED_TOKEN or DEVICE_TOKENS.',
          code: 'AUTH_NOT_CONFIGURED',
          requestId: req.requestId,
        });
        return;
      }

      req.principal = { id: 'dev:anonymous', kind: 'dev_anonymous', deviceId: null };
      next();
      return;
    }

    const presented = extractPresentedToken(req);
    if (!presented) {
      res.status(401).json({
        error: 'Authentication token required. Provide Authorization: Bearer <token> or x-jarvis-token.',
        detail: 'Invalid JARVIS token',
        code: 'AUTH_REQUIRED',
        requestId: req.requestId,
      });
      return;
    }

    const principal = verifyToken(presented, config);
    if (!principal) {
      log.warn('auth.invalid_token', {
        requestId: req.requestId,
        path: req.path,
        method: req.method,
      });
      res.status(401).json({
        error: 'Invalid JARVIS token.',
        detail: 'Invalid JARVIS token',
        code: 'AUTH_INVALID',
        requestId: req.requestId,
      });
      return;
    }

    req.principal = principal;
    next();
  };
}
