# Example: MCP server with access by verification level

A tiny MCP-style JSON-RPC server (`initialize`, `tools/list`, `tools/call`) that uses the verifier and the Hono
middleware to decide which tools a caller may use:

| Tool                   | Who                                                          |
| ---------------------- | ------------------------------------------------------------ |
| `echo`                 | any client (unknown clients and registry outages still work) |
| `search_docs`          | registered agents (L0+)                                      |
| `export_customer_data` | verified companies (L1)                                      |
| —                      | revoked or suspended clients are blocked entirely (403)      |

## Run it against the local registry

```sh
pnpm keys dev:setup                       # once: dev keys in apps/registry-api/.dev.vars
pnpm --filter @agent-registry/registry-api dev   # registry on :8787 (register an agent via the web app or API)
grep ROOT_PUBLIC_JWK apps/registry-api/.dev.vars | sed "s/^ROOT_PUBLIC_JWK='//; s/'$//" > /tmp/root.json
ROOT_PUBLIC_JWK_FILE=/tmp/root.json node examples/mcp-server-hono/src/server.ts   # demo on :8788

curl -s -X POST http://127.0.0.1:8788/mcp -H 'content-type: application/json' \
  -H 'x-demo-client-id: https://ai.acme.example/oauth/client.json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

> **Demo shortcut:** the caller's `client_id` comes from the `x-demo-client-id` header. A real MCP server takes it
> from the validated OAuth access token issued by its authorization server.
