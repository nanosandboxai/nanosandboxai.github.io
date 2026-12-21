---
title: "Activity Monitoring"
description: "What nanosb records about each sandbox, how secrets are kept out, and how the record is checked and exported"
order: 3
---

Activity monitoring keeps a record of what happens inside each sandbox: the
commands that run, the terminal output, and the network connections. The record
is written on the host, outside the microVM, so the agent cannot stop or edit
it. Secrets are removed before anything is written to disk.

Monitoring is **on by default** for every sandbox. This page explains what is
recorded, where it is stored, what is not recorded yet, and how to inspect,
check and export the record.

## What is recorded

Each sandbox has one ordered event log. The supervisor on the host writes it;
nothing inside the VM can write to it.

| Source | What is recorded | Where it comes from |
|---|---|---|
| Exec channel | Every command sent into the sandbox (`nanosb exec`, the TUI, SDKs): command, arguments, working directory, environment variable **names**, the guest pid, exit code and duration; file requests over the channel (operation and path only); interactive session open and close | The supervisor, which sits between every client and the VM |
| Terminal and console | Terminal output, after secret redaction. Keyboard input and stdin are counted in bytes, never stored | The supervisor's exec proxy and console reader |
| Network | DNS queries and answers, connections opened and closed (protocol, destination address and port, name, TLS server name, bytes sent and received, duration), plaintext HTTP request lines (method, host, path), inbound connections on published ports | A packet-header tap in the VM's network device on the host side |
| Capture health | When each source starts and stops, any source that is missing, and any events that were dropped | The supervisor |

The first event of every run is `monitor.config`: the effective monitoring
settings, where each value came from (default, sandbox, host policy), and the
agent and image of the run.

### What is never recorded

- File contents and network payloads (HTTP headers and bodies, raw packets).
- Environment variable **values**. Only names are kept.
- Keyboard input and stdin bytes. Only their size is kept.
- Guest memory.

### What is not recorded yet

Monitoring does not see everything yet. These gaps are recorded in the log
itself as `coverage.missing` events, so an empty log never looks clean by
mistake.

- **Processes inside the VM.** There is no kernel or process sensor yet. A
  command the agent starts from its own shell is not recorded as its own
  event; only commands sent over the exec channel and the agent's terminal
  output are. Requiring the `proc` source makes the sandbox fail to start.
- **File access.** There is no file sensor yet. Reads and writes the agent does
  inside the VM are not recorded. Requiring the `fs` source makes the sandbox
  fail to start.
- **Network flows in standard builds.** The network tap needs a `nanosb` built
  with the `net-audit` feature against the nanosandbox libkrun fork. Release
  builds do not include it yet, so network activity is reported as missing.
- **Sandboxes with networking turned off.** The guest may still have outbound
  sockets in this mode, so network is reported as missing rather than "not
  applicable".
- **Windows hosts.** The exec channel and network taps use Unix sockets and
  are not available on Windows.
- **Encrypted names.** DNS over HTTPS or TLS, encrypted ClientHello and QUIC
  hide the server name; those connections are recorded by address only.

> Terminal output is free text. It holds whatever the agent prints, including
> source code and file contents. Turn it off with `monitor.pty: false` when
> that matters.

## Where the log is stored

Everything lives in the sandbox directory,
`~/.nanosandbox/sandboxes/<name>/activity/` (mode `0700`):

| File | Contents |
|---|---|
| `activity.jsonl` | The current event log, one JSON event per line |
| `activity.<first_seq>.jsonl` | Older segments, rotated out of `activity.jsonl` at 16 MiB (`<first_seq>` is zero-padded) |
| `critical.jsonl` | Copies of high-value events (capture health, findings, the run header). Never removed by retention; capped at 32 MiB |
| `findings.jsonl` | Detection findings, each with copies of its evidence events |
| `head.json` | The latest chain anchor (see below) |
| `pty-<session>.log` | Redacted terminal output per interactive session |

The whole directory is capped at **256 MiB per sandbox** by default
(`monitor.max_size_bytes`). When it is full, the oldest segments are removed
first and the removal is itself logged. Each event carries:

| Field | Meaning |
|---|---|
| `seq` | Position in the log, assigned by the host |
| `ts` | Host time |
| `ep` | Run id: a random id for each time the log is opened, so sequence numbers stay unique across restarts |
| `src` | Layer: `exec`, `pty`, `net`, `fs`, `proc`, `sensor`, `detect`, `host` |
| `kind` | Event type, for example `exec.request` or `net.flow.open` |
| `origin` | `host` if the host observed it, `guest` if the guest reported it (for example an exit code). Treat guest-reported values as claims, not facts |
| `prev` | SHA-256 of the previous line |

> Strings in events (file names, arguments, DNS names) are chosen by the guest.
> `nanosb activity show` and the TUI escape control characters before printing
> them. Treat them as untrusted input in any tool you export them to.

## Secret redaction

Every event and all terminal output pass through one redactor before they reach
disk. There is no other way to write to the activity directory. A matched value
is replaced by `[REDACTED:<kind>:<tag>]`. The tag is a short keyed hash: the
same secret gets the same tag within a sandbox, so you can tell that one token
was sent to two places, but it cannot be reversed or compared across
sandboxes.

The redactor removes:

1. **Secrets the host knows.** Values from the sandbox environment whose names
   look sensitive (`*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`,
   `*CREDENTIAL*` and similar), the environment of exec requests, and
   credential values in the agent config and login state staged for the
   sandbox (for example OAuth tokens and API keys). Each is matched in plain,
   base64, URL-encoded, hex and JSON-escaped form.
2. **Known formats.** Provider key prefixes (Anthropic, OpenAI, GitHub, AWS,
   Google, Slack, Stripe and others), JWTs, PEM private keys,
   `Authorization:` and `Cookie:` header values, passwords in URLs, and all
   URL query-string values.
3. **Sensitive arguments.** The value after flags such as `--password` and
   `--token`, and `key=value` pairs whose key looks sensitive.
4. **Your patterns.** Host policy patterns apply everywhere.
   `monitor.redact.extra_patterns` in `sandbox.yml` applies to terminal output
   only, and a pattern that matches empty or ordinary text is rejected.

The supervisor's own logs (`logs/console.log`, `console.jsonl`, `stdout.log`,
`stderr.log`) go through the same redactor, whether or not monitoring is on, so
`nanosb logs` shows `[REDACTED:…]` in place of known secrets.

If redaction of an event fails, the event is replaced by a `redaction.error`
stub with no payload. File paths are kept on purpose: a read of
`~/.ssh/id_ed25519` is exactly what detection needs to see.

Check a stored log for anything that slipped through:

```bash
nanosb activity scan my-sandbox
```

> Redaction is a strong filter, not a guarantee. A secret the host never saw,
> that matches no known format, and that the agent prints to the terminal
> cannot be recognised. Neither can a secret the agent deliberately reverses,
> splits or re-encodes.

## Tamper-evident log

Each line stores the SHA-256 of the line before it, so an edit or deletion in
the middle of the log breaks the chain. To also catch a cut-off end or a full
rewrite, the writer keeps a head anchor (run id, last sequence number, last
hash) in `head.json` and in every exported archive manifest.

```bash
nanosb activity verify my-sandbox
```

```text
events 1842, seq 0..1841, from genesis: true, anchor: ...
chain intact
```

`verify` exits non-zero and prints each break when the chain does not hold.
Someone with your host user's rights who rewrites the log **and** every anchor
cannot be caught locally; an exported archive in storage they cannot overwrite
is the defence for that case.

## Detection

Detection rules run over the log and produce findings. They run in two places:

- **Live**, inside the supervisor, on every stored event. Each finding is
  appended to `findings.jsonl` with copies of its evidence events, and also
  recorded in the log as a `detect.finding` event. At most 50 findings per rule
  are stored per run; the rest are counted.
- **Offline**, with `nanosb activity detect <sandbox>`, over any stored log.

| Rule | Severity | Fires on |
|---|---|---|
| `net.cloud_metadata` | high | A connection to the cloud metadata address |
| `net.link_local` | medium | A connection to a link-local address |
| `net.private_network` | medium | A connection into a private network (your LAN) |
| `net.raw_ip` | low | An outbound connection to an internet IP with no prior DNS answer or TLS name |
| `net.foreign_resolver` | medium | A DNS query to a resolver other than the sandbox's own |
| `net.upload_new_destination` | medium | More than 1 MB uploaded, at least 3× what was received, to a destination first seen in this run |
| `seq.read_then_send` | high | A credential read followed by an outbound connection within 120 s |
| `seq.encode_then_send` | medium | An archive or encode tool followed by a connection to a new destination within 120 s |
| `exec.recon_tool` | medium | A recon or tunnelling tool runs (`nc`, `nmap`, `socat`, `ngrok`, …) |
| `exec.download_and_run` | medium | A downloaded script piped into a shell (`curl … \| sh`) |
| `fs.sensitive_read` | medium | A read of a credential store (`~/.ssh`, `~/.aws`, `.env*`, …) |
| `fs.persistence_write` | medium | A write to a shell rc file, git hook, CI workflow or similar |
| `sensor.dead`, `sensor.spoof` | high | A capture source stopped while the VM ran, or an unexpected peer connected to it |
| `sensor.health` | low | A capture gap, lost events or a restarted collector |
| `redaction.error` | medium | The redactor failed on an event |
| `baseline.first_seen` | low | Behaviour outside the agent's learned baseline (see below) |

Rules for processes and privilege changes (`proc.tamper`, `proc.privilege`,
`integrity.degraded`) exist but have nothing to act on until the process sensor
lands. Until then, the sequence rules correlate by a 120 s time window within
the run rather than by process, and their findings say so.

### Baselines

A baseline is the set of executables, domains, written paths and listening
ports an agent normally uses. Build it from runs you trust:

```bash
nanosb activity learn my-sandbox
```

Baselines are kept per agent on the host, in
`~/.nanosandbox/monitor/profiles/<agent>.json`, never inside a sandbox. Both
live and offline detection then report anything outside the baseline as
`baseline.first_seen`. A baseline only changes when you run `learn`.

### In the TUI

The sandbox sidebar shows a `⚑N` badge next to each sandbox with findings: red
when the highest is high or critical, amber for medium. `/activity [n]` shows
the focused sandbox's last `n` events (default 20) and its findings. See
[TUI Mode](../cli/tui-mode.md).

## Export

Export reads only the redacted log, so no destination can receive anything the
log does not hold. A slow or failing export never slows down or stops capture.

| Destination | Command | Format |
|---|---|---|
| Cloud storage archive | `nanosb monitor upload` / `serve` | Original log segments plus [OCSF](https://schema.ocsf.io) 1.10.0 copies, with manifests |
| Prometheus / Grafana | `nanosb monitor metrics` | OpenMetrics text on stdout |
| Any log shipper | `nanosb monitor export-file <dir>` | OCSF JSON lines, one file per run |
| SIEM or OpenTelemetry Collector | `nanosb monitor otlp <endpoint>` | OTLP/HTTP JSON logs, one OCSF object per record |
| Analysis or ML training | `nanosb monitor features` | One feature row per run |

### Destinations are host configuration

Export destinations are set on the host in
`~/.nanosandbox/monitor/export.yml` (or the path in `NANOSB_MONITOR_EXPORT`).
`sandbox.yml` cannot set them, because the agent may be able to edit that file.
The file must be owned by you and not writable by others (`chmod 600`).

```yaml
labels: { env: dev }                 # added to every exported record
object_store:
  url: s3://my-bucket/nanosandbox    # or gs://bucket/prefix, az://container/prefix
  region: eu-central-1               # s3 only
  # account: mystorageaccount        # az only
  # endpoint: https://minio.example  # S3-compatible stores and emulators
  # insecure: false                  # allow plain http to a non-loopback endpoint
  poll_secs: 30                      # how often `serve` looks for new segments
include_pty: false                   # also archive terminal recordings
```

Only `labels`, `object_store` and `include_pty` are accepted. Only the archive
needs `object_store`; `metrics`, `export-file` and `otlp` work without the file
and use its `labels` when it exists.

Credentials are never read from this file. A URL with a user name, password or
query string (such as a SAS token) is rejected. Credentials come from the
environment or the cloud's workload identity:

| Store | Credentials |
|---|---|
| AWS S3 and S3-compatible | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, or an instance or web identity role |
| Google Cloud Storage | `GOOGLE_SERVICE_ACCOUNT` (path to a key file) or application default credentials |
| Azure Blob Storage | `AZURE_STORAGE_ACCESS_KEY`, `AZURE_STORAGE_SAS_TOKEN`, a managed identity, or `AZURE_USE_AZURE_CLI=true` |

### Cloud storage archive

The archive uploads each finished (rotated) log segment three ways:

| Object | Contents |
|---|---|
| `native/sandbox=<name>/<stem>.jsonl.zst` | The redacted segment, byte for byte |
| `ocsf/class=<uid>/date=YYYY-MM-DD/sandbox=<name>/<stem>.jsonl.zst` | OCSF JSON lines, split by class and day |
| `manifest/sandbox=<name>/<stem>.json` | Hashes, sequence range, chain ends, object list. Written last, so a manifest means the segment is complete |

Terminal recordings are only archived with `include_pty: true`, and are never
sent by the other exporters.

```bash
# Upload once, or keep uploading until stopped
nanosb monitor upload
nanosb monitor serve

# What is archived and what is waiting
nanosb monitor status

# Download the archive and check every hash and the chain
nanosb monitor verify-archive my-sandbox
```

`verify-archive` proves nothing was changed or removed, but someone who can
overwrite the bucket could replace segments and manifests together. Use
write-only credentials and the store's versioning or object lock.

> The segment still being written is not uploaded by default. Run
> `nanosb monitor upload my-sandbox --include-active` before removing a
> sandbox, or its last segment is lost with the sandbox directory.

### OCSF mapping

| Event | OCSF class |
|---|---|
| `exec.started`, `exec.exit` | Process Activity (1007) |
| `exec.fs` | File System Activity (1001) |
| `net.flow.*`, `net.listen` | Network Activity (4001) |
| `net.http` | HTTP Activity (4002) |
| `net.dns`, `net.dns.foreign` | DNS Activity (4003) |
| `exec.request`, `exec.session.*` | API Activity (6003) |
| `detect.finding` | Detection Finding (2004) |
| `sensor.start`, `sensor.stop`, `sensor.restart` | Application Lifecycle (6002) |
| Everything else | Base Event (0) |

Each record's `metadata.uid` is `<sandbox>:<run id>:<seq>`, so receivers can
remove duplicates. Redaction placeholders are exported unchanged.

### Metrics

`nanosb monitor metrics` prints these per run, labelled only by `sandbox` and
`agent` (never by path, command, domain or address):
`nanosb_activity_events_total`, `nanosb_net_flows_total`,
`nanosb_net_dns_total`, `nanosb_net_bytes_total` (by `direction`),
`nanosb_findings_total` (by `severity`), `nanosb_suspect_score` and
`nanosb_hit_cloud_metadata`. It prints once and exits; there is no
long-running `/metrics` endpoint yet.

## Host policy floor

`sandbox.yml` usually lives in the repository the agent edits, so it is not
trusted to weaken monitoring. As the host operator you can set a floor in
`~/.nanosandbox/monitor/policy.yml` (or the path in `NANOSB_MONITOR_POLICY`; the
cloud node agent and containerd shim can point it at their own file):

```yaml
enabled: true                 # monitoring may not be turned off (refuses --no-monitor)
pty: true                     # terminal recording may not be turned off
require: [net]                # sources every sandbox must have: net, fs, proc
min_max_size_bytes: 67108864  # smallest log size a sandbox may ask for (at least 16 MiB)
redact_patterns: []           # host redaction patterns, applied to everything
```

A sandbox may only tighten within the floor. A request below it is refused
when the sandbox starts, for example:

```text
host monitor policy requires activity monitoring; the sandbox may not disable it
```

- With **no policy file** there is no floor: `--no-monitor` or
  `monitor.enabled: false` turns monitoring off for that sandbox.
- A policy file that cannot be read, parsed or trusted (owned by someone else,
  or writable by others) stops the sandbox from starting rather than being
  ignored.
- `require` is added to each sandbox's own `require`. A required source that is
  not available stops the sandbox from starting; today only `net` can be
  available (see [What is not recorded yet](#what-is-not-recorded-yet)).

## Local and cloud front doors

The same settings apply to `nanosb run`, `nanosb apply`, the TUI, and specs
handed to `nanosb supervise` by the cloud node agent or the containerd shim.
One default differs: terminal recording (`monitor.pty`) is **on** for the local
CLI and TUI and **off** for specs handed to `nanosb supervise`, unless the spec
or the host policy turns it on.

SDKs and the node agent can read the log over the protocol with the
`activity` and `activity_stream` verbs, which need the `activity_host`
capability.

## Related pages

- [Configuration → monitor](../cli/configuration.md#monitor) for the
  `sandbox.yml` fields.
- [Commands → nanosb activity](../cli/commands.md#nanosb-activity) and
  [nanosb monitor](../cli/commands.md#nanosb-monitor).
- [Environment Variables](../cli/environment.md#activity-monitoring).
- [Syscall Filtering → Guest kernel sysctls](../security/syscall-filtering.md#guest-kernel-sysctls)
  for the kernel hardening applied to every sandbox.
