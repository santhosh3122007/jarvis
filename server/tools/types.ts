import type { z } from 'zod';
import type { DeviceRegistry } from '../devices/registry.js';
import type { MemoryService } from '../memory/memoryService.js';

export type ToolPermissionLevel =
  | 'read'
  | 'write_local'
  | 'external_read'
  | 'sensitive_device'
  | 'high_risk_action';

export type ToolExecutionTarget = 'server' | 'android_contract';

export interface ToolExecutionContext {
  principalId: string;
  conversationId: string;
  defaultCity: string;
  deviceId?: string;
  memory: MemoryService;
  devices: DeviceRegistry;
  requestId?: string;
}

export interface VerificationOutcome {
  verified: boolean;
  detail: string;
}

export interface ToolResult<T = Record<string, unknown>> {
  ok: boolean;
  status: 'executed' | 'awaiting_device' | 'failed';
  summary: string;
  data?: T;
  error?: string;
  retryable?: boolean;
  verification?: VerificationOutcome;
  requiresDeviceAction?: {
    toolName: string;
    capability: string;
    requiredPermissions: string[];
    args: Record<string, unknown>;
    deviceReady: boolean;
    missingPermissions: string[];
    reason?: string;
  };
}

export interface ToolDefinition<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  id?: string;
  name: string;
  description: string;
  target: ToolExecutionTarget;
  permissionLevel: ToolPermissionLevel;
  requiresConfirmation: boolean;
  timeoutMs: number;
  requiredCapability?: string;
  requiredAndroidPermissions?: string[];
  inputSchema: TSchema;
  jsonSchema: Record<string, unknown>;
  execute: (args: z.infer<TSchema>, ctx: ToolExecutionContext) => Promise<ToolResult>;
  verify?: (
    args: z.infer<TSchema>,
    result: ToolResult,
    ctx: ToolExecutionContext
  ) => Promise<VerificationOutcome>;
}

export interface PublicToolMetadata {
  id: string;
  name: string;
  description: string;
  target: ToolExecutionTarget;
  permissionLevel: ToolPermissionLevel;
  requiresConfirmation: boolean;
  timeoutMs: number;
  requiredCapability?: string;
  requiredAndroidPermissions?: string[];
  inputSchema: Record<string, unknown>;
}
