/**
 * A tiny MCP-style JSON-RPC server that sets tool access by the caller's verification level.
 *
 * Identity: this demo reads the caller's `client_id` from the `x-demo-client-id` header. A real MCP
 * server must take it from the validated OAuth access token (the `client_id` claim issued by your
 * authorization server) — never trust a client-supplied header in production.
 */
import {
  agentVerification,
  type AgentVerificationVariables,
} from '@agent-registry/middleware/hono';
import {
  denyRevokedOrSuspended,
  requireLevel,
  requireVerified,
  type Policy,
} from '@agent-registry/middleware';
import type { CheckResult, Verifier } from '@agent-registry/verifier';
import { Hono, type Context } from 'hono';

interface Tool {
  readonly name: string;
  readonly description: string;
  /** Who may call it. */
  readonly policy: Policy;
  readonly requirement: string;
  run(args: Record<string, unknown>, caller: CheckResult): unknown;
}

function textArg(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  return typeof value === 'string' ? value.slice(0, 500) : '';
}

export const TOOLS: readonly Tool[] = [
  {
    name: 'echo',
    description: 'Echo a message back. Open to every client.',
    policy: () => true,
    requirement: 'any client',
    run: (args) => ({ echoed: textArg(args, 'message') }),
  },
  {
    name: 'search_docs',
    description: 'Search public product documentation.',
    policy: requireVerified,
    requirement: 'a registered agent (L0+)',
    run: (args) => ({ results: [`Doc hit for "${textArg(args, 'query')}"`] }),
  },
  {
    name: 'export_customer_data',
    description: 'Export customer records. Sensitive.',
    policy: requireLevel('L1'),
    requirement: 'a verified company (L1)',
    run: (_args, caller) => ({ exported: 3, to: caller.org?.displayName ?? 'unknown' }),
  },
];

interface AppEnv {
  Variables: AgentVerificationVariables;
}

interface JsonRpcRequest {
  readonly jsonrpc: '2.0';
  readonly id: string | number | null;
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

function isJsonRpcRequest(value: unknown): value is JsonRpcRequest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return candidate['jsonrpc'] === '2.0' && typeof candidate['method'] === 'string';
}

function rpcResult(c: Context<AppEnv>, id: JsonRpcRequest['id'], result: unknown) {
  return c.json({ jsonrpc: '2.0', id, result });
}

function rpcError(
  c: Context<AppEnv>,
  id: JsonRpcRequest['id'],
  code: number,
  message: string,
  data?: unknown,
) {
  return c.json({
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data === undefined ? {} : { data }) },
  });
}

async function allowed(tool: Tool, caller: CheckResult): Promise<boolean> {
  return tool.policy(caller, undefined);
}

export function createMcpApp(verifier: Verifier): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  // Block clients the registry reports as revoked or suspended; everyone else gets through, with
  // per-tool checks below. Unknown clients and feed outages fail open to the public tools only.
  app.use(
    '/mcp',
    agentVerification<AppEnv>({
      verifier,
      clientId: (c) => c.req.header('x-demo-client-id'),
      policy: denyRevokedOrSuspended,
    }),
  );

  app.post('/mcp', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    if (!isJsonRpcRequest(body)) {
      return rpcError(c, null, -32600, 'Invalid Request');
    }
    const caller = c.get('agentVerification');
    switch (body.method) {
      case 'initialize':
        return rpcResult(c, body.id, {
          protocolVersion: '2026-07-28',
          serverInfo: { name: 'agent-registry-demo', version: '0.1.0' },
          capabilities: { tools: {} },
          _meta: { agentVerification: caller },
        });
      case 'tools/list': {
        const visible = [];
        for (const tool of TOOLS) {
          if (await allowed(tool, caller))
            visible.push({ name: tool.name, description: tool.description });
        }
        return rpcResult(c, body.id, { tools: visible, _meta: { agentVerification: caller } });
      }
      case 'tools/call': {
        const name = body.params?.['name'];
        const tool = TOOLS.find((candidate) => candidate.name === name);
        if (tool === undefined) {
          return rpcError(c, body.id, -32602, `Unknown tool: ${String(name)}`);
        }
        if (!(await allowed(tool, caller))) {
          return rpcError(c, body.id, -32001, `Tool "${tool.name}" requires ${tool.requirement}`, {
            reason: caller.reason,
            level: caller.level ?? null,
          });
        }
        const args = (body.params?.['arguments'] ?? {}) as Record<string, unknown>;
        return rpcResult(c, body.id, {
          content: [{ type: 'text', text: JSON.stringify(tool.run(args, caller)) }],
        });
      }
      default:
        return rpcError(c, body.id, -32601, `Method not found: ${body.method}`);
    }
  });

  app.get('/health', (c) => c.json({ ok: true, feed: verifier.state() }));
  return app;
}
