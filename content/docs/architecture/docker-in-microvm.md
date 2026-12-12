---
title: "Docker in the microVM"
description: "Run a Docker daemon inside a sandbox: tiers, data disk, readiness, security boundaries, and limits"
order: 3
---

A sandbox can run its own Docker daemon (`dockerd`) inside the microVM, so an
agent can build images and run containers without touching the host's Docker.
Docker is **opt-in**: it starts only when a sandbox sets `docker.enabled: true`.
Without that, the boot is unchanged.

Configure it with the `docker:` block of `sandbox.yml` (see
[Configuration → docker](../cli/configuration.md#docker)) or the `docker` field
of a `SandboxSpec` (SDKs, `nanosb supervise --spec`). Both front doors apply the
same validation.

## Tiers

| | Tier 1: daemon (`network: host`) | Tier 2: bridge (`network: bridge`) |
|---|---|---|
| What you get | `dockerd` with `--bridge=none --iptables=false --ip6tables=false` | Docker's default `docker0` bridge with iptables/NAT and IPv4 forwarding |
| Container networking | `docker run --network host ...` (or `--network none`); Compose: `network_mode: host` | Default bridge networking, as on a normal Docker host |
| `docker build` | Needs `docker build --network host ...` | Works without extra flags |
| Kernel requirement | None | A libkrunfw built with the Docker netfilter overlay (see [Netfilter firmware](#netfilter-firmware)) |
| Default | Yes | No |

In Tier 1 containers share the guest network namespace, so their traffic follows
the sandbox's own network policy (gvproxy / TSI). Tier 1 has no default bridge.
`docker run hello-world` works without `--network host` because it needs no
network once the image is present.

For Tier 2, the exec agent enables the bridge sysctls at boot and passes no
networking flags to `dockerd`. An `mtu` comes only from `daemon_json`.

### Netfilter firmware

Bridge mode needs a guest kernel with the netfilter, bridge and NAT options
compiled in. Firmware builds that carry this overlay ship a marker file,
`libkrunfw.docker-netfilter` (its content is the kernel version), next to the
`libkrunfw` library. The runtime looks for libkrunfw in `$NANOSB_HOME/libs`,
`~/.nanosandbox/libs`, `/opt/homebrew/lib` and `/usr/local/lib` (plus
`/usr/lib64` and `/usr/lib` on Linux). Bridge mode is supported only when the
marker sits in the **first** of these directories that holds a libkrunfw
library. A stale marker elsewhere is ignored.

When the marker is missing:

- the `docker_bridge` capability is not advertised (`docker` still is);
- creating a sandbox with `docker.network: bridge` fails (see
  [Common Errors → Docker](../troubleshooting/common-errors.md#docker-in-the-microvm));
- if the guest kernel still lacks bridge netfilter, the guest reports Docker
  status `failed` with `guest kernel lacks bridge netfilter` and does not start
  `dockerd`.

Bridge mode also needs a guest NIC: `network.enabled: true` and gvproxy
installed.

## How it works

### Image

The image must contain `dockerd`. The agent images have `<agent>-docker`
variants, such as `claude-docker`. Each is the same agent Dockerfile built on a
`docker-base` image that adds Docker CE, the Docker CLI, the `compose` and
`buildx` plugins, and `e2fsprogs`. No daemon starts inside the image itself: the
sandbox boot path starts it. With an image that has no `dockerd`, Docker status
becomes `failed` with `dockerd not found in image; use a *-docker agent image`.

### Data disk at `/var/lib/docker`

Docker's data root lives on a dedicated disk, not on the rootfs:

- The host creates a **sparse** raw image, `<sandbox_dir>/docker-data.img`
  (sandbox dirs are under `~/.nanosandbox/sandboxes/<name>/`), of
  `data_size_bytes` (default 20 GiB, minimum 1 GiB). It is attached as a
  virtio-blk disk and mounted at `/var/lib/docker`.
- Sparse means the space is not reserved up front. The host logs a warning when
  free space on the sandbox directory's filesystem is below `data_size_bytes`,
  but it does not fail.
- The guest picks the disk by its exact virtio-blk serial. It formats the disk
  with `mkfs.ext4` **only when the disk is entirely blank**, mounts an existing
  ext4 disk as is, and refuses any other content.
- The disk **fails closed**: if it is missing, refused, or cannot be formatted
  or mounted, `dockerd` is not started. Docker never falls back to storing data
  on the rootfs. The status becomes `failed` with
  `data disk unavailable: <reason>`.
- Raising `data_size_bytes` grows the image on the next create (it never
  shrinks), and the guest runs `resize2fs` on the next boot. The host also
  re-applies the size before every boot, including an in-place restart.

### Resident root exec agent

The in-guest exec agent bootstraps Docker, because that needs root: it mounts
`/run` as tmpfs, mounts the data disk, writes `/etc/docker/daemon.json`, and
starts `dockerd`. With Docker enabled, the exec agent always runs **resident**.
The guest init starts it as root before dropping the workload to the sandbox
user. When the sandbox has no workload command, the workload is an idle
placeholder that runs as the sandbox user. So a Docker sandbox needs the
exec agent installed in the guest-bin dir (`$NANOSB_HOME/guest-bin`), the same
as `nanosb exec`.

Exec sessions run as root unless a request asks for the workload user. The TUI's
agent terminal always asks for it, so the coding agent still runs as
`developer`.

The exec agent re-runs the same validation as the host before it starts
`dockerd`.

### Workload user and the `docker` socket

`dockerd` is started with `--group developer` when that group exists. When the
workload user is `developer` (the default for `sandbox.yml` agents), the runtime
creates that guest user and group at boot with the host's uid/gid. The socket is
then group-owned by `developer`, so the non-root agent can use Docker.
Otherwise the workload runs as root, and the socket stays root-only.

The workload gets `DOCKER_HOST=unix://<socket>` (default
`unix:///var/run/docker.sock`) in its environment.

## Readiness and status

The guest writes the daemon's state to `/run/nanosb/docker-status.json`. The
supervisor exposes it in the `status` response and `nanosb describe` prints it
as a `docker:` line (see [Commands → describe](../cli/commands.md#nanosb-describe)).

| State | Meaning |
|---|---|
| `starting` | Bootstrapping. Also reported while the guest has not written a status yet, or cannot be reached within 3 s. |
| `ready` | `dockerd` answered `GET /_ping` with `200 OK` on the configured socket. |
| `restarting` | `dockerd` exited unexpectedly and is being restarted. |
| `failed` | Startup or restart failed; the reason is in `error`. |
| `stopped` | The daemon was drained by a graceful stop. |

- **Readiness** is a successful `GET /_ping`, polled every 200 ms for up to 60 s.
  The socket file existing is not enough. On timeout the status is `failed` with
  the last 2000 bytes of `/var/log/dockerd.log`.
- **Supervision.** After `ready`, an unexpected `dockerd` exit sets
  `restarting`. The agent restarts it after 1 s, 2 s, then 4 s, and reports
  `failed` once three consecutive attempts fail to reach `ready`. A restart that
  reaches `ready` resets that streak; `restarts` stays cumulative.
- **Preload.** `preload_images` are pulled once the daemon is `ready`. Pulls are
  best-effort: a failed pull is logged and does not change the status.
- The `docker` status is present only when Docker is enabled and the VM is
  running and not paused. A stopped, exited or paused sandbox reports none.

## Graceful drain on stop

Before the VM shuts down, a graceful stop drains `dockerd` so the next boot
mounts a clean ext4 journal:

1. The supervisor runs a short script in the guest through the exec agent,
   bounded to 20 s.
2. It writes `stopped` to the status file, so the daemon is not restarted.
3. It sends `TERM` to the pid in `/run/docker.pid` and waits up to 15 s.
4. It runs `sync` and unmounts `/var/lib/docker`, falling back to a read-only
   remount if the disk is still busy.

A paused sandbox is resumed first, because a frozen guest can neither run the
drain nor act on `TERM`. A drain failure is logged and the stop continues.
Force stops, `SIGKILL`, and sandboxes whose exec agent is unreachable skip the
drain.

Because of the drain, `nanosb stop` waits up to 45 s for the sandbox to reach
`stopped`/`error`. `nanosb apply` (recreate and `--prune`) force-stops, which
skips the drain, but waits the same 45 s so a drain already in progress does not
make it fail early. An in-place `nanosb restart` drains first, then re-boots.

## Registry authentication

There is no Docker-specific credential field. When `docker.enabled` is true,
every `SandboxSpec.registry[]` entry with both `username` and `password` also
logs the in-VM daemon in to that registry. This is a `SandboxSpec` input (SDKs,
cloud, `nanosb supervise --spec`); `sandbox.yml` has no registry credential
field.

How the credentials travel and where they rest:

- They ride the boot env, the same channel as sandbox secrets, as
  `NANOSB_DOCKER_AUTH`. They are never written to `config.json`, the supervisor
  argv or the kernel command line. When there is no boot env file to carry
  them, the runtime drops them with a warning instead.
- The boot env file (`<sandbox_dir>/agent/env`, mode 0600) exists only during
  boot. The guest init deletes it right after loading it, and the runtime
  removes any leftover file when the VM stops.
- The guest writes them to `/run/nanosb/docker/config.json` on the `/run`
  tmpfs (mode 0640, group `developer` when it exists), so the Docker copy never
  lands on the data disk. The workload gets `DOCKER_CONFIG=/run/nanosb/docker`
  unless it already sets `DOCKER_CONFIG`.
- Docker Hub (`docker.io`, `index.docker.io`, `registry-1.docker.io`) is keyed
  `https://index.docker.io/v1/`, as the Docker CLI expects. Other registries
  are keyed by host.
- `NANOSB_DOCKER_AUTH` is scrubbed from the workload command and from exec
  sessions. Guest root can still read the credentials from the exec agent's
  initial environment and from `config.json`.
- The password is redacted in debug output.
- A spec-created sandbox that is cold-restarted through the helper boots
  without registry credentials, like its sandbox secrets. Recreate it from the
  spec to restore them.

## Security boundaries

The microVM is the trust boundary. Docker adds no host-facing surface beyond
what the VM already presents.

- **Containers stay in the guest.** They run on the guest kernel and can reach
  only guest processes, the guest filesystem, the mounted workspace (through
  virtio-fs), and the guest network. A container escape is a guest compromise,
  not a host escape.
- **The socket is guest-root-equivalent.** `dockerd` runs as guest root. Anyone
  who can reach the socket, including the `developer` agent user, can start
  privileged containers. This is contained by the VM, not by Docker; there is
  no in-guest enforcement, and authorization plugins are forbidden in
  `daemon_json`.
- **Network.** Container traffic follows the sandbox's own network rules. In
  Tier 1 there is no per-container network policy.
- **Tier 2 widens the guest kernel surface.** Bridge mode compiles netfilter,
  bridge and NAT into the guest kernel. The VM boundary still contains it, which
  is why it is opt-in behind the `docker_bridge` capability.
- **Safe defaults.** Docker is off by default and `network: host` is the
  default. `data_size_bytes` bounds Docker's storage so it cannot fill the guest
  root disk. Docker inherits the VM's CPU, memory and PID limits.
- **`daemon_json` allowlist.** Keys that would widen or subvert isolation are
  rejected, as are unknown keys, so a typo fails loudly. The check runs on the
  host and again in the guest.
- **No credentials in Docker state.** `preload_images`, `registry-mirrors` and
  `insecure-registries` entries that embed credentials are rejected.

## Disk quota

The data disk image lives in the sandbox dir, so it counts toward the
per-sandbox `disk` quota (`disk` / `NANOSB_SANDBOX_DISK_MB`). The quota counts
**allocated** bytes, not apparent file sizes. The sparse image therefore counts
only what `dockerd` has written: images, containers, build cache and volumes.
Its 20 GiB apparent size does not trip the quota. Exceeding the quota stops the
VM like any other write, so set `disk` with Docker's working set in mind, or
leave it unlimited. Deleting images inside the guest does not shrink the
image's allocation unless the guest discards the freed blocks. See
[Resource Management](./resource-management.md).

## Capabilities and protocol 1.1.0

The `nanosb-runtime` helper advertises two capabilities in its `hello`
response:

| Capability | Meaning |
|---|---|
| `docker` | The helper supports the `docker` config. Container operations go through `exec`. |
| `docker_bridge` | Bridge networking is available: the installed libkrunfw carries the netfilter marker. Gate `docker.network: bridge` on it; without it, use `host`. |

Both belong to the additive protocol revision **`1.1.0`**. The helper
advertises them only when the client's `hello` offers `protocol_max` of at least
`1.1.0`. A `1.0.0`-only peer gets protocol `1.0.0` and a capability list without
them, so older clients that parse capabilities strictly keep working. Clients
and helpers can be upgraded in any order. The Rust client offers `1.1.0`; the
other SDKs currently offer `1.0.0`, so they never see these capabilities (see
[SDKs](../sdk/install.md)).

## Limits

- **Rootless Docker is rejected.** `rootless: true` fails at config resolution
  and is refused again in the guest.
- **Only `dockerd`.** `runtime: podman` and `runtime: containerd` are rejected,
  as are `storage_driver: fuse-overlayfs` and `network: none`.
- **Tier 1 builds need `--network host`.** Without it a `RUN` step fails with
  `network bridge not found`.
- **Platform verification.** Docker in the microVM has been verified live on
  macOS arm64 only. The Linux/KVM live run is still pending.
- **No `nanosb run` flag.** Docker is configured through `sandbox.yml` (TUI and
  `nanosb apply`) or a `SandboxSpec`.

## Related Reading

- [Configuration → docker](../cli/configuration.md#docker)
- [Resource Management](./resource-management.md)
- [Common Errors → Docker](../troubleshooting/common-errors.md#docker-in-the-microvm)
