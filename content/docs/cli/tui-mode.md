---
title: "TUI Mode"
description: "Interactive terminal UI for managing sandboxes"
order: 4
---

Running `nanosb` with no subcommand launches the interactive terminal UI.

```bash
nanosb
```

The TUI auto-detects `sandbox.yml` in the current directory and starts all configured sandboxes as agent tabs.

## Launching

```bash
# Auto-detect sandbox.yml and start all sandboxes
nanosb

# Resume the latest saved session for this project
nanosb -r

# Resume a specific saved session id
nanosb --session 20260509121030-ab12cd34

# Use a specific config file
nanosb --config my-config.yml

# Start only one sandbox in TUI mode
nanosb --sandbox claude
```

## Start-up checks

Before it opens, the TUI runs the same checks as
[`nanosb doctor`](../troubleshooting/doctor-command.md): the platform and its
virtualization (Hypervisor.framework, or a `/dev/kvm` you can read and write),
libkrunfw, gvproxy, the guest exec agent and the hypervisor entitlement. It
prints one line per check, `[v]` passed, `[!]` warning, `[x]` failed, with the
fix and the exact command under any check that did not pass:

```text
Checking runtime prerequisites...

  [v] Platform: Linux x86_64
  [x] KVM Device: You cannot read and write /dev/kvm, so sandboxes cannot start.
      Fix: Add yourself to the kvm group with this command, then log out and back in.
      sudo usermod -aG kvm $USER
  [v] libkrunfw Kernel Firmware: found (libkrunfw.so.5)
  [v] gvproxy: available (full outbound networking)
  [v] Guest agent: found (/home/you/.nanosandbox/guest-bin/exec-agent)

Cannot start the TUI: fix the failed checks above.
Run 'nanosb doctor' for full details.
```

A failed check stops the TUI before it opens. Warnings (for example a missing
gvproxy) are shown and the TUI still starts (`Ready. Starting TUI...`).

## Start-up progress

While a new panel's sandbox starts, the panel's loading line names the boot
phase it is in, so a slow start (a large image pull, a cold root filesystem)
shows where the time goes instead of a fixed "Booting microVM...". The line
reads `Booting microVM: <phase>` or `Booting microVM: <phase> (<detail>)` and
moves through the phases in order:

| Loading line | What is happening |
|---|---|
| `Booting microVM: Checking resources...` | The host checks it has room for the sandbox (CPU / memory admission) and starts its supervisor |
| `Booting microVM: Image (cached)...` | The agent image is already in the local image cache |
| `Booting microVM: Image (pulling <ref> 45/120 MB)...` | The image is being pulled; the megabytes update a few times a second |
| `Booting microVM: Root filesystem...` | The sandbox's root filesystem is prepared from the image |
| `Booting microVM: Network...` | The VM configuration, mounts and network sidecar are set up |
| `Booting microVM: Starting microVM...` | The VM process starts and the guest kernel boots |
| `Booting microVM: Guest boot...` | Waiting for the agent inside the guest to answer |

When the guest answers, the panel switches to the agent's terminal as before.
If the sandbox fails to start, the panel shows the error in place of the
loading line, as soon as it happens: when the VM exits during boot (for
example because it cannot load `libkrunfw`), the supervisor stops waiting for
the guest at once and records why in `state.json` (`failure`: the phase and
the VM's last log lines), and the panel shows that reason instead of waiting
out the guest's limit (90 seconds; set `NANOSB_GUEST_WAIT_SECS` to change
it). A VM that runs but whose guest agent never answers fails after that
limit with "the guest agent did not answer within 90 s" and the VM's last
lines, instead of showing as running. While a sandbox
starts, `nanosb stop` already works: the start ends at once (or as
soon as the image pull or boot step under way returns) and the sandbox is
stopped. Phases that finish instantly may not appear; a sandbox started
by an older runtime shows `Booting microVM: Checking resources...` until it is
running.

The phase comes from the sandbox's `state.json` (`boot`: the phase id, its
detail and, while pulling, the bytes), which the supervisor writes while the
sandbox is `starting`; the Nanosandbox desktop app shows the same phases in its
start-up checklist. No command, flag, `sandbox.yml` field or environment
variable changed.

## Agent Tabs

Each sandbox is shown as an **agent tab**. A horizontal tab strip runs across the top of the main area — one tab per sandbox, labelled with a status dot and the agent name — and the active tab's panel fills the area below it. The sandbox sidebar stays docked on the right.

Switch to the next/previous tab with `Tab` / `Shift+Tab`, jump to a specific tab with `/focus <index>`, or click a tab directly. Use `/zoom` to expand the active tab to the full main area.

### Panel Modes

Each open tab's panel operates in one of three modes:

| Mode | Description |
|---|---|
| **Loading** | Sandbox is starting up. Displays pull progress and initialization status. |
| **Terminal** | Interactive terminal session attached to the sandbox. Keyboard input is forwarded directly. |
| **Headless** | Sandbox is running but no interactive terminal is attached. Output is streamed read-only. |

### Sandbox sidebar & resource usage

The **sandbox sidebar** is open by default (toggle with `/sandboxes` or `/sb`) and
shows, for every panel, a live resource line and a host-capacity header:

```text
┌ Sandboxes ───────────────────────┐
│ host 8cpu · 16G ram · 120G free  │
│ [0] ● claude *                   │
│  cpu 12% mem 1.4G/4.0G disk 820M │
│/sb to toggle                     │
└──────────────────────────────────┘
```

- `host …` — detected host CPU count, total RAM, and free disk.
- `req …` — total memory requested by all panels, flagged `tight` or `OVER RAM`
  when it exceeds available or total host memory.
- per-sandbox line — live CPU%, memory used/configured-limit, and sandbox-dir disk
  usage, sampled every ~2s from the sandbox supervisor.
- `cpu N mem -/LIMIT disk -` — configured limits for a sandbox whose live metrics
  are not yet available.

Resource numbers are host-side: `mem` is the sandbox supervisor process RSS and
`disk` is the sandbox state directory size (shared image blobs are excluded).

### Admission control

Sandbox creation is guarded against host overcommit. Before a supervisor starts,
`nanosb` checks the requested CPU/memory against the host budget and refuses to
start a sandbox that would exceed it (also enforcing a minimum free-disk floor).
Budgets are auto-derived from the host and can be tuned via environment:

| Variable | Meaning |
|---|---|
| `NANOSB_MAX_VMS` | Maximum concurrent sandboxes |
| `NANOSB_MEMORY_BUDGET_MB` | Total memory budget (MiB) |
| `NANOSB_CPU_BUDGET` | Total vCPU budget |
| `NANOSB_DISK_BUDGET_MB` | Minimum free disk (MiB) required to start a sandbox |
| `NANOSB_SANDBOX_DISK_MB` | Per-sandbox disk cap (MiB); the supervisor stops a sandbox whose state dir exceeds it |
| `NANOSB_ADMISSION` | Set to `off` to disable admission control |

The same budget is enforced for the TUI, `nanosb run`, `nanosb apply`, and the
headless supervisor. Run `nanosb capacity` to inspect host capacity, the resolved
budget, and current usage. See
[Resource Management](../architecture/resource-management.md) for the full model
(per-sandbox requests, budgets, reservations, and failure modes).

## Slash Commands

Type a slash command in any active panel to control the TUI.

### Panel Management

| Command | Description |
|---|---|
| `/add <agent> [options]` | Add a new agent panel (`claude`, `codex`, `goose`, `cursor`, `opencode`, `aider`, `gemini`, `crush`, `oh-my-openagent`/`omo`, `oh-my-codex`/`omx`, `oh-my-claude`/`omc`) or start from a custom image |
| `/focus <index>` | Switch to the agent tab at the given index |
| `/close [target]` | Close (hide) a panel — sandbox keeps running in the background |
| `/open [target]` | Show a previously hidden panel |
| `/stop [target]` | Stop a sandbox and keep its panel |
| `/restart [target]` | Re-boot a sandbox in place |
| `/pause [target]` | Freeze a running sandbox |
| `/resume [target]` | Thaw a paused sandbox |
| `/kill [panel]` | Kill (destroy) a sandbox and remove its panel; waits for the sandbox to stop before its clone is saved (`--keep-clone` leaves the clone) |
| `/zoom` | Toggle zoom (maximize/minimize) for the focused panel |
| `/reconnect` | Reconnect the focused panel's terminal; if the sandbox stopped, redeploy it from its saved config first |
| `/copy` | Copy focused panel content to system clipboard |
| `/sandboxes` | Toggle the sandbox sidebar (alias `/sb`) |

`/add` syntax:

```bash
/add <agent> [--tag <version>] [--model <model>] [--auto-mode -p <prompt>] [--image <image>] [--project <path>] [--branch <name>] [--name <name>] [--timeout <secs>] [--permissions <default|accept-edits|allow-all>] [--env-file <path>] [--use-env <KEY>]... [--run-as-root]
```

`/add` options:

| Option | Description |
|---|---|
| `--image <image>` | Use a custom image instead of the built-in agent shortcut. |
| `--tag <version>` | Override tag for shortcut agents (for example `claude:0.3.0`). Ignored when `--image` is set. |
| `--model <model>` | Set the model id for the new panel. |
| `--project <path>` | Mount a specific project directory for this panel. |
| `--branch <name>` | Set project clone branch name for this panel. |
| `--name <name>` | Set a custom sandbox name. |
| `--timeout <secs>` | Set the sandbox timeout for this panel. |
| `--env-file <path>` | Load `KEY=VALUE` pairs from a file for this panel only. |
| `--auto-mode` | Start in headless autonomous mode. |
| `-p`, `--prompt <prompt>` | Prompt text for autonomous mode. Required with `--auto-mode`; it consumes the rest of the command line. |
| `--headless` | Alias for `--auto-mode` (runs the agent non-interactively). |
| `--permissions <level>` | Per-panel permission level: `default`, `accept-edits`, or `allow-all`. `--headless` forces `allow-all`. |
| `--use-env <KEY>` | Import one startup runtime env key into this panel. Repeat for multiple keys. |
| `--run-as-root` | Run agent commands as root inside the guest VM. |

Examples:

```bash
/add claude                                      # Add with default settings
/add claude --tag 0.3.0                         # Use a non-latest agent tag
/add claude --model claude-sonnet-4-5-20250929   # Specify model
/add claude --project ~/myapp --branch feat/auth # Mount project + custom branch
/add claude --name my-sandbox                    # Custom sandbox name
/add claude --env-file .env.local                # Per-panel env file
/add codex --auto-mode -p "Fix tests and open a PR"  # Headless autonomous mode
/add claude --use-env OPENAI_API_KEY --use-env GITHUB_TOKEN # Import startup env keys
/add claude --run-as-root                        # Run as root inside guest VM
/add claude --permissions allow-all               # Run unattended (no human approval)
/add myagent --image ghcr.io/myorg/agent:v1      # Start from custom image
/add oh-my-openagent --model openrouter/deepseek/deepseek-v4.1-flash-1017  # OmO with an OpenRouter model
/add oh-my-codex --permissions allow-all         # OMX, auto-approve everything
/add oh-my-claude --permissions accept-edits     # OMC
```

Behavior notes:

- `--auto-mode` requires `-p` or `--prompt`.
- `-p` / `--prompt` consumes the rest of the command line, so place it last.
- `--tag` applies to all agent shortcuts (`claude`, `codex`, `goose`, `cursor`, `opencode`, `aider`, `gemini`, `crush`, `oh-my-openagent`, `oh-my-codex`, `oh-my-claude`); with `--image`, the provided image reference is used as-is.
- `--project` must point to an existing directory.
- `--use-env` imports keys from startup runtime env (for example values passed with `nanosb --env` or `--env-file`).
- `--permissions` accepts `default`, `accept-edits`, or `allow-all` (mirrors the global `--permissions` flag); `--auto-mode` always runs with `allow-all`.
- Agents added with `/add` **auto-accept the workspace-trust prompt** (Cursor `--trust`, Gemini `--skip-trust`, Codex `trust_level`, Claude `hasTrustDialogAccepted`), because the mounted workspace is a disposable per-sandbox clone.
- On failure the panel **keeps the agent's last output** (frozen terminal) and shows the exit reason (e.g. `agent exited with code 1`) as a banner, so you can read the actual error. Credentials are checked by `/add` before the sandbox starts (see [Prerequisite validation](#prerequisite-validation)); the panel never opens a credential popup.
- Env precedence for `/add` is documented in [Global Flags](/docs/cli/global-flags#env-precedence).

### Prerequisite validation

Two checks run before an agent gets a panel. The host and runtime-file checks
run once, before the TUI opens (see [Start-up checks](#start-up-checks)): a
failed one stops the TUI. Then, for each agent, `/add` validates that the agent has the credentials it needs **before** it
creates the sandbox. This avoids the common failure mode where the agent boots
and immediately exits with code 1 — for example Goose prints
`No provider configured. Run 'goose configure' first.` and exits 1, which the
TUI surfaces as `agent exited with code 1`.

Validation has **two severities**, because most modern coding agents support
**interactive browser sign-in** (OAuth / device flow):

| Severity | Behaviour |
|---|---|
| **Advisory** | The agent supports browser sign-in. The TUI shows the missing variable as a hint but **lets the agent start**. The agent's sign-in flow opens the provider's authorization URL in your host browser automatically. |
| **Blocking** | The agent has no interactive sign-in path. Missing credentials would leave a dead panel whose only symptom is an opaque exit code, so `/add` is **rejected** before the sandbox starts. |

A missing key is **advisory** (a hint; the panel still starts) for the agents
that can sign in or set up keys inside the agent: `claude`, `codex`, `cursor`,
`goose`, `opencode`, `crush`, `aider` (browser sign-in, the TUI opens the
sign-in URL) and `oh-my-openagent` (OpenCode-based: set a key per provider in
its own UI). It is **blocking** for `oh-my-codex` and `oh-my-claude`, which
cannot start without their API key, and for `gemini`: Google ended Gemini CLI
sign-in for personal Google accounts on 2026-06-18, so it needs
`GEMINI_API_KEY` (Gemini API), or `GOOGLE_API_KEY` with `GOOGLE_CLOUD_PROJECT`
or `GOOGLE_GENAI_USE_VERTEXAI=true` (Vertex AI). Then the sandbox's
`~/.gemini/settings.json` gets `security.auth.selectedType` (`vertex-ai` for
that Vertex setup, else `gemini-api-key`; a `GOOGLE_API_KEY` alone selects
nothing), so Gemini CLI starts without its auth menu. A type the user picked
is kept; one of these two follows the keys when they change. A headless start
always needs a key. An interactive `goose` panel with no provider set
(`GOOSE_PROVIDER`) or saved in the sandbox's goose config opens
`goose configure` first, then the session; headless Goose never runs
`goose configure`. Custom images (`--image`) are not validated — they may have
their own credential requirements.

The browser sign-in flow auto-opens URLs for these providers:

| Agent | Sign-in host(s) |
|---|---|
| `claude` | `claude.ai`, `claude.com`, `platform.claude.com`, `auth.anthropic.com`, `console.anthropic.com` |
| `codex` | `auth.openai.com`, `login.live.com`, `login.microsoftonline.com` |
| `gemini` | `accounts.google.com`, `oauth2.googleapis.com` (Workspace / Code Assist sign-in only; the TUI still requires a Gemini key) |
| `cursor` | `cursor.com`, `www.cursor.com`, `authenticator.cursor.sh`, `cursor.sh` |
| `goose` | `block.github.io`, `goose.ai` |
| `opencode` | `opencode.ai`, `auth.opencode.ai` |
| `crush` | `charm.sh`, `crush.ai` |
| `aider` | `aider.chat` |

URLs on other hosts are not auto-opened, so an agent cannot flood your browser
with arbitrary tabs.

#### What each agent needs

| Agent | Required environment | Severity |
|---|---|---|
| `claude` | `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` | advisory |
| `codex` | `OPENAI_API_KEY` or `CODEX_API_KEY` | advisory |
| `goose` | `GOOSE_PROVIDER` + `GOOSE_MODEL` + one provider key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_API_KEY`, or `OPENROUTER_API_KEY`) | advisory |
| `gemini` | `GEMINI_API_KEY`, or `GOOGLE_API_KEY` with `GOOGLE_CLOUD_PROJECT` or `GOOGLE_GENAI_USE_VERTEXAI=true` | blocking |
| `cursor` | `CURSOR_API_KEY` | advisory |
| `opencode` | one of `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_API_KEY`, `OPENROUTER_API_KEY` | advisory |
| `aider` | one of `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY` | advisory |
| `crush` | one of `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_API_KEY`, `OPENROUTER_API_KEY` | advisory |
| `oh-my-openagent` | `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `OPENROUTER_API_KEY` (or a key set in its own UI) | advisory |
| `oh-my-codex` | `OPENAI_API_KEY` or `CODEX_API_KEY` | blocking |
| `oh-my-claude` | `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` | blocking |

To satisfy a requirement without the browser flow, export the variable in the
host environment before launching the TUI, or use one of the per-panel options:

```bash
# Export in the host environment before launching the TUI
export ANTHROPIC_API_KEY=sk-ant-...
nanosb

# Or load a per-panel env file
/add claude --env-file .env

# Or set it at runtime in the TUI
/env ANTHROPIC_API_KEY=sk-ant-...
```

For Goose, the TUI infers `GOOSE_PROVIDER` and `GOOSE_MODEL` from an available
provider key (`anthropic` → `claude-sonnet-4-5-20250929`, `openai` → `gpt-4o`).
Set both explicitly to use a different model.

> The `--run-as-root` flag is the same one available on `nanosb run`. By default the agent runs as a non-root user (some agents refuse to start as root). Pass `--run-as-root` only when a workflow needs root in the guest.

### Agent & Environment

| Command | Description |
|---|---|
| `/agent` | Show the current agent definition |
| `/agent list` | List available agents |
| `/agent show <name>` | Show an agent's details |
| `/env` | Set or list environment variables for the focused panel |

### MCP Servers

| Command | Description |
|---|---|
| `/mcp` | Toggle the MCP sidebar |
| `/mcp list` | List MCP servers configured in `sandbox.yml` |

> MCP configuration is **declarative**: edit `sandbox.yml` and run `nanosb apply`.
> The TUI only lists it; there are no `/mcp add` or `/mcp remove` commands.

### Skills

| Command | Description |
|---|---|
| `/skills` or `/skills list` | List skills configured in `sandbox.yml` |
| `/skills show <name>` | Show a skill's details |

> Skill configuration is **declarative**: edit `sandbox.yml` and run `nanosb apply`.
> The TUI only lists it; there are no `/skills add` or `/skills remove` commands.

### Git & Files

| Command | Description |
|---|---|
| `/sync [--dry-run] [on\|off\|now]` | Sync agent changes to `refs/nanosb/<id>` (alias: `/gitsync`) |
| `/diff [--stat]` | Show agent changes vs the base commit |
| `/status` | Show the clone branch, dirty files, and sync state |
| `/discard` | Reset the clone to its base commit |
| `/apply [--force]` | Fast-forward-merge agent commits into your branch |
| `/branches` | List git branches created by nanosb sandboxes |

> Paste a clipboard image or file path with `Ctrl+V` (or `Cmd+V`) in a panel;
> there are no `/upload` or `/paste-image` slash commands.

### Sandbox & Files

| Command | Description |
|---|---|
| `/exec <command>` | Run a command in the sandbox via the exec channel |
| `/logs [n]` | Show the sandbox console log tail |
| `/mounts` | Show the focused panel's mounts |
| `/disk` | Show nanosb state disk usage |
| `/gc [--dry-run]` | Reclaim disk (dead dirs, orphan clones). A sandbox dir is removed only when its supervisor is proven gone (stopped; crashed and unchanged for 10 minutes; or never started), never while its `control.sock` answers; see [`nanosb gc`](./commands.md#nanosb-gc) |

### Session & UI

| Command | Description |
|---|---|
| `/sandboxes` | Toggle the sandbox sidebar (alias `/sb`) |
| `/project [n\|path]` | Switch the active project (or list projects) |
| `/projects` | List registered projects |
| `/projects forget <path>` | Remove a project from the registry |
| `/theme [name]` | Switch or list TUI colour themes |
| `/clearhistory` | Clear the command history |
| `/help` | Show help text |
| `/quit` (or `/q`) | Suspend the session and exit: stops its sandboxes (waiting for each to stop before its clone is saved) and saves the session, so `nanosb -r` redeploys it |
| `/destroy` | Destroy all sandboxes, remove session state, and exit (waits for each sandbox to stop before its clone is saved) |

### Available Themes

```text
/theme nanosandbox
/theme nanosandbox-light
/theme dracula
/theme catppuccin
/theme tokyo-night
/theme nord
```

## Project clones

`/add <agent> --project <path>` gives the sandbox its own clone of the
project (`git clone --local`, on a `nanosb/<id>` branch), and that clone is
what the sandbox mounts at `/home/developer`. The agent's edits stay in the
clone: your folder changes only when you bring them over with `/sync` (fetches
the agent's commits to `refs/nanosb/<id>`) or `/apply`. `/diff`, `/status`
and `/discard` work on the clone. A folder that is not a git repository is
mounted directly instead (`/add` says "Not a git repository — the agent works
in the folder directly."), so nothing the agent does there is lost at `/kill`.
A panel from `sandbox.yml` whose `project:` is such a folder says the same; one
with `workspace.mode: shared` says "Shared workspace — the agent works in the
folder directly.". Note that `nanosb apply` (and the desktop's Import
sandbox.yml) is different: it mounts a `project:` folder directly, with no
clone, whatever `workspace.mode` says.
For a folder holding several repositories, the top-level files are copied into
the clone: changes to them are not carried back. A symlink, a file over 50 MB,
one that is not a regular file, or one past 200 MB of top-level files in all is
left out; a line names each with the reason ("Not copied into the sandbox:
big.bin (over 50 MB), link.txt (a symlink)"). `/restart` of a sandbox whose
clone was removed says "This sandbox's project clone was removed; recreate the
sandbox." 

At teardown (`/kill`, `/destroy`, a sandbox that ended) each clone is
auto-committed and its branch fetched back to `refs/nanosb/<id>`. If the agent
left a clone on another branch or a detached HEAD with commits the branch
lacks, that HEAD is saved too, under a new `refs/nanosb/<id>-moved-<n>` (never
an existing ref), and the kill message says so. So is the HEAD of a clone whose
branch the agent renamed or deleted, and every other branch and stash with
commits of its own. A clone whose work could not be saved is kept with its
panel (the message names its path and why) while the other repositories of a
multi-repo project are still saved and removed. `/kill` tries again;
`/kill --keep-clone` removes the panel and leaves the clone, which nothing but
`nanosb cleanup` removes then (`nanosb cleanup --clone <path>` for that one,
also after the project was moved: run it in the project folder or add
`--project`; `--no-limits` also saves one that is too large for a normal save,
or takes too long). While a `/kill` waits for its sandbox, Ctrl+C quits. The
save runs in the background: while it does, Esc stops it, and the panel goes
with its clone kept as it is (what was saved stays saved). `/diff` and
`/status` also run in the background. `/branches` and `nanosb cleanup` list
the saved work under `refs/nanosb/` too.
Files in Git LFS are saved with their content. Merge such work, or give it a
branch (`git branch <name> refs/nanosb/<id>`), before you run `git lfs prune`,
which later removes content that only `refs/nanosb/*` points to.
`nanosb cleanup` and `nanosb gc` save leftover clones the same way: the
sandbox's branch (its `nanosb.branch` label, else `nanosb/<id>`) to
`refs/nanosb/<branch>` when that ref is new or moves forward, otherwise (and
for a moved HEAD) a new `-moved-<n>` ref, never a ref named after the clone's
HEAD; a clone they cannot fully save is kept and listed. `nanosb gc` skips
clones the desktop app's panes hold.
Clones live in `$NANOSB_HOME/clones` (default `~/.nanosandbox/clones`);
with a custom `NANOSB_HOME`, clones made before this release stay in
`~/.nanosandbox/clones`, and `nanosb cleanup` / `nanosb gc` look in both.
A deferred `/sync` (single or multi-repo) fetches the clone's own branch name;
a clone the agent moved off it is not synced, and `/sync` says where it is.

Behaviour change: earlier builds mounted the project folder itself (the clone
was created but not used), so agents edited your folder directly. Sandboxes
created by those builds keep their old mount until they are recreated.

## Mouse Support

The TUI supports mouse interaction:

- Click a tab to switch to that agent
- Scroll within the active panel to navigate output history
- Click UI elements (buttons, tabs) where available

## Session Management

Sessions persist across TUI restarts within the same project directory. When you exit the TUI with `/quit`, it stops the session's sandboxes first (their agents write to the clones until then), keeps the clones and saves the session, so `nanosb -r` redeploys it.

Session startup is explicit:

- `nanosb` starts a fresh session
- `nanosb -r` resumes the latest saved session
- `nanosb --session <id>` resumes a specific saved session id

Use `nanosb sessions` to list saved sessions for the current project.

A panel that was used in a previous session and recorded a native agent session id is relaunched with that id, so the agent conversation continues instead of starting fresh. This applies to agents whose session store is readable from the sandbox state (currently Codex, via its `~/.codex/sessions` rollouts); agents without a detected id start a new conversation.

To remove all sandboxes when exiting, use `/destroy`, which also tears down their clones (work saved first) and cleans up session state.

```bash
# List saved sessions for current project
nanosb sessions

# Resume the latest session
nanosb -r

# Resume a specific session id
nanosb --session 20260509121030-ab12cd34
```

To stop individual sandboxes via the CLI:

```bash
nanosb ps
nanosb stop <sandbox>
```

## Command History

The TUI maintains a command history in the input bar. Use the up and down arrow
keys to navigate previous commands.

## Keyboard Reference

| Key | Action |
|---|---|
| `Tab` | Switch to the next panel |
| `Shift+Tab` | Switch to the previous panel |
| `Ctrl+F` | Toggle zoom for the focused panel |
| `Ctrl+G` | Focus the global input bar |
| `Ctrl+V` (or `Cmd+V`) | Paste a clipboard image or file path into the focused panel |
| `Esc` | Dismiss a popup/autocomplete, return to the global bar, or close the MCP sidebar |
| `Shift+Enter` or `Alt+Enter` | Insert a newline in the command input |
| Up / Down | Navigate command history |
| `/` | Start a slash command in the global input |

In the **global input bar**, `Ctrl+C` clears the current input.

In a **terminal panel**, keystrokes are forwarded to the guest: `Ctrl+C`
interrupts the running command, `Ctrl+D` sends EOF, and
`Shift+PageUp`/`Shift+PageDown`/`Shift+Home`/`Shift+End` scroll the terminal
history.

In a **headless panel**, `Up`/`Down` or `j`/`k` scroll the output,
`PageUp`/`PageDown` scroll a page, and `Home`/`End` jump to the start/live view.
