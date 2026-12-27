import type { BrainReply, PendingSlot } from '../../src/shared/types.js';
import type { ToolResult } from '../tools/types.js';

export type TaskStatus =
  | 'pending'
  | 'running'
  | 'awaiting_confirmation'
  | 'awaiting_device'
  | 'awaiting_clarification'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type StepStatus =
  | 'pending'
  | 'running'
  | 'awaiting_confirmation'
  | 'awaiting_device'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface PlannedStepInput {
  toolName: string;
  args: Record<string, unknown>;
  reason: string;
}

export interface TaskStep {
  id: string;
  index: number;
  toolName: string;
  args: Record<string, unknown>;
  reason: string;
  status: StepStatus;
  requiresConfirmation: boolean;
  confirmationId?: string;
  attempts: number;
  result?: ToolResult;
  error?: string;
  updatedAt: string;
}

export interface ConfirmationRecord {
  id: string;
  taskId: string;
  stepId: string;
  principalId: string;
  toolName: string;
  args: Record<string, unknown>;
  prompt: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  expiresAt: string;
  createdAt: string;
  resolvedAt?: string;
  reason?: string;
}

export interface AgentTask {
  id: string;
  principalId: string;
  conversationId: string;
  deviceId?: string;
  inputMessage: string;
  status: TaskStatus;
  intent: string;
  confidence?: number;
  source: 'rule' | 'classifier' | 'llm' | 'fallback';
  provider?: string;
  reply: string;
  steps: TaskStep[];
  pendingSlot?: PendingSlot;
  legacyAction?: BrainReply['action'];
  legacyActionData?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}
