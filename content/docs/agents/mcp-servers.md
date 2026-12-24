---
title: "MCP Servers"
description: "Configuring Model Context Protocol servers"
order: 2
---

## What is MCP

The Model Context Protocol (MCP) is an open standard for connecting AI agents to external tools and data sources. MCP servers expose capabilities (tools, resources, prompts) over a standardized JSON-RPC transport. Agents that support MCP can discover and invoke these capabilities at runtime.

In Nanosandbox, nanosb generates MCP server configuration host-side and writes it into the sandbox. It generates the correct config format for each agent type so servers work consistently across Claude, Codex, Goose, Cursor, OpenCode, Gemini, and Crush.

A server is either **local** (`type: stdio`, the default): a command the agent starts inside the microVM, or **remote** (`type: http` or `type: sse`): a URL the agent connects to over the network.

## Declarative configuration

> MCP configuration is **declarative**: define servers in `sandbox.yml` and run
> `nanosb apply` (or restart the sandbox). The TUI only lists the configured
> servers (`/mcp`, `/mcp list`); there are no `/mcp add` or `/mcp remove`
> commands.

## Configuring MCP Servers

MCP servers are configured in the `mcp` section of `sandbox.yml`. Each entry is a named server: a command and arguments for a local server, or a URL for a remote one.

```yaml
# sandbox.yml
sandboxes:
  claude:
    image: claude
    type: claude
    env:
      ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY}
    mcp:
      memory:
        command: npx
        args: ["-y", "@modelcontextprotocol/server-memory"]
      filesystem:
        command: npx
        args: ["-y", "@modelcontextprotocol/server-filesystem", "/home/developer"]
      github:
        command: npx
        args: ["-y", "@modelcontextprotocol/server-github"]
        env:
          GITHUB_TOKEN: "${GITHUB_TOKEN}"
      linear:
        type: http
        url: https://mcp.linear.app/mcp
        headers:
          Authorization: "Bearer ${LINEAR_API_KEY}"
```

### Configuration Fields

Each named MCP server entry supports:

| Field | Type | Applies to | Description |
|---|---|---|---|
| `type` | `string` | all | `stdio` (default, local), `http` (remote, Streamable HTTP), or `sse` (remote, older HTTP + Server-Sent Events) |
| `command` | `string` | `stdio` (required) | The executable to run (`npx`, `uvx`, or a binary) |
| `args` | `string[]` | `stdio` | Arguments passed to the command (default: none) |
| `env` | `map` | `stdio` | Additional environment variables for this server |
| `url` | `string` | `http`, `sse` (required) | The server's endpoint; must start with `https://` or `http://` |
| `headers` | `map` | `http`, `sse` | HTTP headers sent with every request, e.g. `Authorization` |
| `enabled` | `boolean` | all | Whether this server is enabled (default: `true`). A disabled server is left out of every agent's config. |

`sandbox.yml` is rejected when the fields don't fit the type: a `stdio` server needs `command` and takes no `url` or `headers`; an `http` or `sse` server needs `url` and takes no `command`, `args`, or `env`. An unknown or misspelled field in a server entry is rejected too.

### Remote Servers

Remote servers run outside the sandbox, so nothing is installed in the microVM. The sandbox needs network access to reach them.

```yaml
mcp:
  linear:
    type: http
    url: https://mcp.linear.app/mcp
    headers:
      Authorization: "Bearer ${LINEAR_API_KEY}"
  legacy-search:
    type: sse
    url: https://search.example.com/sse
```

Prefer `type: http`. Codex, Goose, and OpenCode have no SSE transport: an `sse` server is left out of their config, with a warning in the nanosb log.

### Default MCP Servers

MCP servers can be defined in the `defaults` section and inherited by all sandboxes:

```yaml
defaults:
  cpus: 2
  memory: 4096
  mcp:
    memory:
      command: npx
      args: ["-y", "@modelcontextprotocol/server-memory"]

sandboxes:
  claude:
    image: claude
    mcp:
      github:
        command: npx
        args: ["-y", "@modelcontextprotocol/server-github"]
```

In this example, the `claude` sandbox gets both the `memory` server (from defaults) and the `github` server (from its own config). If both define a server with the same name, the sandbox version takes precedence.

### Variable Substitution

Host environment variables can be filled in with `${VAR_NAME}` in `env`, `headers`, and `url`:

```yaml
mcp:
  github:
    command: npx
    args: ["-y", "@modelcontextprotocol/server-github"]
    env:
      GITHUB_TOKEN: "${GITHUB_TOKEN}"
```

Variables from the `env_file` (in `defaults` or the sandbox) count as set. The `url` must start with `https://` or `http://` as written (it is checked before substitution), so `${VAR}` can fill in a part after the scheme, such as a path or query value, but not the whole URL. If a variable is **not** set on the host, the reference is left as written (`${GITHUB_TOKEN}`), so an agent that expands variables itself can still fill it in from the sandbox's environment.

> A filled-in value is written into the agent's config file inside the sandbox in plain text. nanosb logs a warning when an MCP value looks like a secret.

## Common MCP Servers

### GitHub Server

Provides tools for interacting with GitHub repositories, issues, and pull requests.

```yaml
mcp:
  github:
    command: npx
    args: ["-y", "@modelcontextprotocol/server-github"]
    env:
      GITHUB_TOKEN: "${GITHUB_TOKEN}"
```

**Exposed tools**: `create_issue`, `list_issues`, `create_pull_request`, `get_file_contents`, `search_repositories`, `create_branch`, and more.

### Memory Server

A persistent key-value store that agents use to save and retrieve context across invocations. Useful for multi-agent workflows where one agent needs to pass information to another.

```yaml
mcp:
  memory:
    command: npx
    args: ["-y", "@modelcontextprotocol/server-memory"]
```

**Exposed tools**: `store`, `retrieve`, `list_keys`, `delete`.

### Filesystem Server

Provides safe, scoped file access. The agent can read and write files only within the specified directory.

```yaml
mcp:
  filesystem:
    command: npx
    args: ["-y", "@modelcontextprotocol/server-filesystem", "/home/developer"]
```

**Exposed tools**: `read_file`, `write_file`, `list_directory`, `search_files`, `get_file_info`.

### Brave Search Server

Gives agents the ability to search the web.

```yaml
mcp:
  brave-search:
    command: npx
    args: ["-y", "@modelcontextprotocol/server-brave-search"]
    env:
      BRAVE_API_KEY: "${BRAVE_API_KEY}"
```

**Exposed tools**: `brave_web_search`, `brave_local_search`.

### PostgreSQL Server

Read-only access to a PostgreSQL database for data analysis tasks.

```yaml
mcp:
  postgres:
    command: npx
    args: ["-y", "@modelcontextprotocol/server-postgres", "${DATABASE_URL}"]
```

**Exposed tools**: `query` (read-only SQL execution).

## How MCP Config Is Generated

Nanosb generates the correct MCP config format for each agent type. Each agent reads MCP config from a different location and in a different format:

| Agent | Config Format | Config Location | Remote server written as | SSE |
|---|---|---|---|---|
| Claude Code | JSON (`mcpServers`) | `~/.claude/.claude.json` | `type`, `url`, `headers` | Yes |
| Codex | TOML (`[mcp_servers.<name>]`) | `~/.codex/config.toml` | `url`, `http_headers` | No |
| Goose | YAML (`extensions:`) | `~/.config/goose/config.yaml` | `type: streamable_http`, `uri`, `headers` | No |
| Cursor | JSON (`mcpServers`) | `~/.cursor/mcp.json` | `url`, `headers` | Yes |
| OpenCode | JSON (`mcp`) | `~/.config/opencode/opencode.json` | `type: remote`, `url`, `headers` | No |
| Gemini CLI | JSON (`mcpServers`) | `~/.gemini/settings.json` | `type`, `url`, `headers` | Yes |
| Crush | JSON (`mcp`) | `~/.config/crush/crush.json` | `type`, `url`, `headers` | Yes |
| Aider | none (no MCP support) | — | — | — |
| Oh My OpenAgent | none (deferred) | — | — | — |
| Oh My Codex | none (deferred) | — | — | — |
| Oh My Claude | none (deferred) | — | — | — |

> The three `oh-my-*` agents do not receive generated MCP config in this release —
> MCP delivery for them is deferred. `mcp` entries on those sandboxes are
> accepted but not materialized.

### Cross-Agent Compatibility

You define a server once and every agent that supports MCP gets it in its own format. A local server's `command` and `args` are passed to every agent unchanged, so the command must be available inside the agent's image.

## Managing MCP in the TUI

```text
/mcp        Toggle the MCP sidebar
/mcp list   List servers configured in sandbox.yml
```

`/mcp list` shows each server's command, or its URL and type for a remote server, and whether it is enabled.

To change servers, edit `sandbox.yml`, run `nanosb apply`, then `/reconnect` so
the agent reloads its config. MCP config is generated host-side on every launch,
so it survives sandbox restarts and redeploys.

## MCP Servers in the Desktop App

[Nanosandbox Desktop](../desktop/index.md) adds an **MCP servers** store on top of `sandbox.yml`: you add servers once (from the official MCP registry, by hand, or imported from an existing `.mcp.json`, `claude_desktop_config.json`, Cursor `mcp.json` or Codex `config.toml`), make some of them defaults, and pick them per sandbox. **Apply** changes only the MCP part of the agent's config file, and a running sandbox is offered a restart so the agent loads the change. Servers set by `sandbox.yml` show read-only beside the store's. The same agent limits apply: Aider and the `oh-my-*` agents get no MCP servers, and Codex, Goose and OpenCode skip SSE servers.

Remote servers that sign in with OAuth (Linear, Sentry, Notion, …) are signed in **once, in the app**: **Connect** opens the server's sign-in page in your browser, and every sandbox's agent then reaches the server through the app's local proxy, so no token is stored in a sandbox. This works only while the app is open and for sandboxes that use `gvproxy` networking; a server that does not let apps register themselves needs your own OAuth app or a token header. See [MCP servers](../desktop/usage.md#mcp-servers) and [Signing in to MCP servers](../desktop/usage.md#signing-in-to-mcp-servers) in the desktop guide.

## Troubleshooting

### MCP server fails to start

Check that the server package is available. The `npx -y` flag auto-installs if needed, but requires network access.

```bash
# Test inside a sandbox
nanosb exec my-sandbox "npx -y @modelcontextprotocol/server-memory"
```

### Agent does not see MCP tools

Verify the agent supports MCP. Check that the MCP servers are listed as enabled:

```text
# In the TUI
/mcp list
```

### Environment variable not set

If a `${VAR}` reference in an MCP `env`, `headers`, or `url` is not set on the host, it reaches the agent's config as the literal text `${VAR}`. A remote server then typically answers `401 Unauthorized`. Export the variable (or add it to the sandbox's `env_file`) and run `nanosb apply`.

### Remote server missing for one agent

Codex, Goose, and OpenCode skip `type: sse` servers, and Aider and the `oh-my-*` agents get no MCP config. Check the nanosb log for `MCP server left out`, and use `type: http` where the server supports it.
