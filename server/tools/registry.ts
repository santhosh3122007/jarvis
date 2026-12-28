import { formatZodError } from '../validation/schemas.js';
import type {
  PublicToolMetadata,
  ToolDefinition,
  ToolExecutionContext,
  ToolResult,
} from './types.js';

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition<any>>();

  public register<TSchema extends import('zod').ZodTypeAny>(tool: ToolDefinition<TSchema>): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool "${tool.name}" is already registered.`);
    }
    this.tools.set(tool.name, tool);
  }

  public get(name: string): ToolDefinition<any> | undefined {
    return this.tools.get(name);
  }

  public has(name: string): boolean {
    return this.tools.has(name);
  }

  public listMetadata(): PublicToolMetadata[] {
    return Array.from(this.tools.values()).map((tool) => ({
      id: tool.id || `tool_${tool.name}`,
      name: tool.name,
      description: tool.description,
      target: tool.target,
      permissionLevel: tool.permissionLevel,
      requiresConfirmation: tool.requiresConfirmation,
      timeoutMs: tool.timeoutMs,
      requiredCapability: tool.requiredCapability,
      requiredAndroidPermissions: tool.requiredAndroidPermissions,
      inputSchema: tool.jsonSchema,
    }));
  }

  public validateArgs(
    name: string,
    rawArgs: Record<string, unknown>
  ): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
    const tool = this.tools.get(name);
    if (!tool) {
      return { ok: false, error: `Unknown tool "${name}".` };
    }
    const parsed = tool.inputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return { ok: false, error: formatZodError(parsed.error).message };
    }
    return { ok: true, args: parsed.data as Record<string, unknown> };
  }

  public async execute(
    name: string,
    rawArgs: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        ok: false,
        status: 'failed',
        summary: `Tool "${name}" is not allowed or not registered.`,
        error: 'UNKNOWN_TOOL',
        retryable: false,
      };
    }

    const parsed = tool.inputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      const formatted = formatZodError(parsed.error);
      return {
        ok: false,
        status: 'failed',
        summary: `Invalid arguments for "${name}": ${formatted.message}`,
        error: 'VALIDATION_ERROR',
        retryable: false,
      };
    }

    const validArgs = parsed.data;

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const execPromise = tool.execute(validArgs, ctx);
      const timeoutPromise = new Promise<ToolResult>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`TOOL_TIMEOUT:${tool.timeoutMs}`));
        }, tool.timeoutMs);
      });

      const result = await Promise.race([execPromise, timeoutPromise]);

      if (tool.verify && result.status === 'executed' && result.ok) {
        try {
          result.verification = await tool.verify(validArgs, result, ctx);
          if (!result.verification.verified) {
            result.ok = false;
            result.status = 'failed';
            result.error = 'VERIFICATION_FAILED';
            result.summary = `${result.summary} (Verification failed: ${result.verification.detail})`;
          }
        } catch {
          result.verification = {
            verified: false,
            detail: 'Verification check threw an unexpected error.',
          };
        }
      }

      return result;
    } catch (err) {
      const isTimeout = err instanceof Error && err.message.startsWith('TOOL_TIMEOUT:');
      return {
        ok: false,
        status: 'failed',
        summary: isTimeout
          ? `Tool "${name}" timed out after ${tool.timeoutMs}ms.`
          : `Tool "${name}" encountered an execution error.`,
        error: isTimeout ? 'TIMEOUT' : 'EXECUTION_ERROR',
        retryable: isTimeout,
      };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
}
