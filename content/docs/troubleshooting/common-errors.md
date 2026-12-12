---
title: "Common Errors"
description: "Solutions for common issues"
order: 1
---

## Image Not Found

**Error:**
```text
Error: image not found: ghcr.io/nanosandboxai/nanosandbox/claude:latest
  Caused by: manifest unknown
```

**Causes and fixes:**

1. **Typo in image name.** Verify the image reference is correct:
   ```bash
   nanosb pull ghcr.io/nanosandboxai/nanosandbox/claude:latest
   ```

2. **Authentication required.** The registry may require login:
   ```bash
   echo $GITHUB_TOKEN | docker login ghcr.io -u USERNAME --password-stdin
   nanosb pull ghcr.io/nanosandboxai/nanosandbox/claude:latest
   ```

3. **Platform mismatch.** The image may not support your architecture. Try pulling with the short name which auto-resolves to the correct platform:
   ```bash
   nanosb pull claude
   ```

## Sandbox Creation Failed

**Error:**
```text
Error: failed to create sandbox
  Caused by: krun_create_ctx returned -1
```

**Causes and fixes:**

1. **Hypervisor not available.** Run the doctor command:
   ```bash
   nanosb doctor
   ```

2. **Missing libkrun.** Ensure libkrun is installed:
   ```bash
   # macOS
   brew install libkrun

   # Linux
   sudo apt install libkrun-dev
   ```

3. **Too many open VMs.** The OS limits the number of concurrent VMs. Stop unused sandboxes:
   ```bash
   nanosb ps
   nanosb stop <sandbox-name>
   ```

4. **Insufficient memory.** Reduce memory allocation or free system memory:
   ```bash
   nanosb run --memory 2048 claude
   ```

## Timeout Errors

**Error:**
```text
Error: sandbox execution timed out after 60s
```

**Causes and fixes:**

1. **Default timeout too short.** Increase the timeout:
   ```yaml
   # sandbox.yml
   defaults:
     timeout: 300
   ```
   ```bash
   nanosb run --timeout 300 claude
   ```

2. **Sandbox boot is slow.** First boot after pulling an image may be slow due to filesystem setup. Subsequent boots use cached layers and are faster.

3. **Command hanging.** The executed command may be waiting for input. Ensure commands run non-interactively:
   ```bash
   # Bad: may prompt for input
   nanosb exec my-sandbox "apt install package"

   # Good: non-interactive
   nanosb exec my-sandbox "apt install -y package"
   ```

## Permission Errors

**Error:**
```text
Error: permission denied
  Caused by: /dev/kvm: Permission denied
```

**Fix (Linux):** Add your user to the `kvm` group:
```bash
sudo usermod -aG kvm $USER
# Log out and back in
```

**Error:**
```text
Error: permission denied writing to /home/developer
```

**Fix:** The mount point permissions must allow the guest user (typically UID 0 or 1000) to write. Check host directory permissions:
```bash
ls -la ./project
# Ensure the directory is writable
chmod 755 ./project
```

## Network Errors

**Error:**
```text
Error: network configuration failed
  Caused by: gvproxy not found in PATH
```

**Fix:** Install gvproxy for bridge networking:
```bash
# macOS
brew install gvproxy

# Linux (Debian/Ubuntu)
sudo apt install gvproxy
```

Alternatively, use TSI mode (default) which does not require gvproxy.

## Codesigning Errors (macOS)

**Error:**
```text
Error: failed to create VM
  Caused by: hv_vm_create: HV_ERROR
```

**Fix:** The binary is missing the hypervisor entitlement. Re-sign it:
```bash
codesign --entitlements entitlements.plist --force -s - $(which nanosb)
```

If you installed via Homebrew, the binary should already be signed. Try reinstalling:
```bash
brew reinstall nanosandbox
```

**Error:**
```text
Error: EXC_BAD_ACCESS when creating VM
```

**Fix:** This typically occurs when running an unsigned binary. Verify the signature:
```bash
codesign -d --entitlements - $(which nanosb)
```

The output must include `com.apple.security.hypervisor` set to `true`.

## Image Layer Corruption

**Error:**
```text
Error: layer verification failed
  Caused by: sha256 digest mismatch for blob abc123...
```

**Fix:** Clear the cache and re-pull:
```bash
nanosb cache prune --all
nanosb pull <image>
```

## Virtio-fs Mount Failures

**Error:**
```text
Error: failed to mount /home/developer
  Caused by: virtio-fs device not ready
```

**Causes and fixes:**

1. **Host directory does not exist.** Ensure the source path exists:
   ```bash
   ls -la ./project
   ```

2. **Symlink in path.** Resolve symlinks before mounting:
   ```bash
   nanosb run --project "$(realpath ./project)" claude
   ```

3. **Symlink issues.** If paths aren't resolving, check for symlinks in the project path.

## Docker in the microVM

These errors come from sandboxes with `docker.enabled: true`. See
[Docker in the microVM](../architecture/docker-in-microvm.md) for background.
Errors from `sandbox.yml` validation are prefixed with `Sandbox '<name>':`.

### Bridge mode without the netfilter firmware

**Error:**
```text
Failed to create sandbox: docker.network=bridge requires the netfilter-enabled libkrunfw (marker libkrunfw.docker-netfilter not found next to libkrunfw); reinstall runtime deps or set docker.network=host
```

**Fix:** The installed libkrunfw was not built with the Docker netfilter
overlay, or its `libkrunfw.docker-netfilter` marker is not in the first
directory the runtime loads libkrunfw from (`$NANOSB_HOME/libs`, then
`~/.nanosandbox/libs`, `/opt/homebrew/lib`, `/usr/local/lib`, and on Linux
`/usr/lib64`, `/usr/lib`). Install a
firmware build that carries the marker, or set `docker.network: host`.

If the guest kernel turns out to lack bridge netfilter anyway, `nanosb describe`
shows:

```text
docker: failed (guest kernel lacks bridge netfilter)
```

### Bridge mode needs networking and gvproxy

**Error:**
```text
Failed to create sandbox: docker.network=bridge requires network.enabled=true for sandbox '<name>': bridge mode needs a guest NIC (gvproxy/virtio-net), but networking is disabled, so the VM would fall back to TSI with no NIC. Enable networking or set docker.network=host.
```

```text
Failed to create sandbox: docker.network=bridge requires gvproxy (virtio-net) for sandbox '<name>': TSI has no guest NIC and cannot host docker0. Install gvproxy or set docker.network=host.
```

**Fix:** Set `network.enabled: true` and install gvproxy, or use
`docker.network: host`.

### `network bridge not found` during `docker build`

**Error** (inside the sandbox, from a `RUN` step):
```text
network bridge not found
```

**Fix:** With `docker.network: host` (the default, Tier 1) there is no default
bridge. Use the guest network explicitly:

```bash
docker build --network host -t my-image .
docker run --rm --network host my-image
```

In Compose, set `network_mode: host`. For Docker's default bridge, use
`docker.network: bridge` with the netfilter firmware.

### Rootless Docker rejected

**Error:**
```text
docker: rootless is not supported in Tier 1; set rootless: false (or omit it)
```

**Fix:** Remove `rootless: true`. The daemon runs as guest root, and the socket
is group-owned by `developer` so the agent can use it without root.

### Invalid socket path

**Error:**
```text
docker: socket '<path>' must be an absolute path under /run or /var/run with no '..' or whitespace
```

**Fix:** Put the socket under `/run/` or `/var/run/`, for example
`/var/run/docker.sock` (the default) or `/run/docker.sock`. The check is per
path segment: no `//`, no `..` segment, a non-empty file name, and no
whitespace.

### Other rejected values

| Error | Fix |
|---|---|
| `docker: runtime '<name>' is not supported; only dockerd is supported` | Use `runtime: dockerd` (or omit it). |
| `docker: storage_driver 'fuse-overlayfs' is not supported (not in the guest image); use overlay2 or vfs` | Use `overlay2` (default) or `vfs`. |
| `docker: network 'none' is not supported; use host or bridge (containers get no network unless started with --network host)` | Use `host` (default) or `bridge`. |
| `docker: data_size_bytes <n> is below the 1073741824 byte (1 GiB) minimum` | Set at least `1073741824`. |
| `docker.data_size_bytes must be greater than 0` | Set a size of at least 1 GiB, or omit it for the 20 GiB default. |
| `docker: daemon_json key '<key>' is forbidden in Tier 1 (it would widen or subvert the Tier-1 isolation surface)` | Remove the key; see the allowlist in [Configuration → docker](../cli/configuration.md#docker). |
| `docker: daemon_json key '<key>' is not allowed in Tier 1` | The key is not on the allowlist (check for typos). |
| `docker: daemon_json '<key>' entry must not embed credentials` | Remove `user:pass@` from `registry-mirrors` / `insecure-registries`. |
| `docker: preload image '<image>' must not be a URL or embed credentials` | The entry contains `://`. Use a plain image reference such as `alpine:3.20`. |
| `docker: preload image '<image>' must not embed credentials` | Remove `user:pass@` from the reference; see [Configuration → docker](../cli/configuration.md#docker) for how registry credentials are delivered. |
| `docker: preload_images entries must not be empty` | Remove the empty entry. |
| `docker: daemon_json '<key>' must be an array of strings` | Give `registry-mirrors` / `insecure-registries` as a list. |

### Docker status is `failed`

`nanosb describe <sandbox>` prints the daemon state and, on failure, the reason:

| Output | Cause and fix |
|---|---|
| `docker: failed (dockerd not found in image; use a *-docker agent image)` | The image has no `dockerd`. Use an `<agent>-docker` image or an image with Docker installed. |
| `docker: failed (data disk unavailable: <reason>)` | The data disk at `/var/lib/docker` could not be found, formatted or mounted. The guest formats only a blank disk and refuses one with non-ext4 content, so a damaged `docker-data.img` in the sandbox directory stops Docker rather than being overwritten. |
| `docker: failed (dockerd not ready after 60s ...)` | `dockerd` did not answer `/_ping` in time; the error includes the tail of `/var/log/dockerd.log`. |
| `docker: failed (invalid docker config: <reason>)` | The guest re-validated the config and refused it. |
| `docker: failed (failed to spawn dockerd: <reason>)` | The guest could not start `dockerd`. |
| `docker: failed (dockerd exited before becoming ready ...)` | `dockerd` started and exited; the error includes the tail of `/var/log/dockerd.log`. |
| `docker: failed (unreadable docker status)` | The guest status file could not be parsed. Restart the sandbox. |

`docker: starting` is reported until the guest has written its status, and
also whenever the supervisor cannot read the guest status within 3 s. If it
never changes, check the sandbox console with `nanosb logs <sandbox>`; the
guest logs its Docker bootstrap steps with a `docker:` prefix.

### Exec agent missing

A Docker sandbox needs the in-guest exec agent, which starts the daemon. If it
is missing, setup fails with `exec agent not found at <path>`; in the TUI the
panel shows `Failed to set up Docker: <reason>`. Reinstall with the installer,
which places it in `~/.nanosandbox/guest-bin/exec-agent`.

### `nanosb stop` or `apply` waits up to 45 s

A graceful stop drains `dockerd` before the VM shuts down, so `nanosb stop` can
take up to 45 s. If the sandbox is still running after that, `nanosb stop`
fails with `sandbox '<name>' did not reach a terminal state within 45s; it may
still be running`, and `nanosb apply` reports `sandbox is still running after
45s; not recreating it` (or `not deleting it` with `--prune`). Check
`nanosb ps -a` and retry.
