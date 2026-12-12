---
title: "System Requirements"
description: "Platform requirements and prerequisites"
order: 3
---

## Platform Support

| Platform                    | Hypervisor        | Status             |
| --------------------------- | ----------------- | ------------------ |
| macOS Apple Silicon (arm64) | HVF               | **Stable**         |
| Linux (x86_64 / arm64)     | KVM               | **Supported** (x86_64 live-verified; arm64 built) |

## macOS Requirements

### Hardware

- Apple Silicon Mac (M1 or later). Intel Macs are not supported.

### Software

- macOS 11 (Big Sur) or later
- Xcode Command Line Tools (for codesigning)

### Runtime Dependencies

Install libkrun via Homebrew:

```bash
brew tap slp/krun
brew install libkrun
```

The [installer script](./installation.md) handles this dependency automatically.

### Source Build Dependencies

If building from source, you also need:

- Rust 1.70 or later (install via [rustup](https://rustup.rs))

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

## Linux Requirements

Linux support targets KVM-based virtualization. Requirements:

- Linux kernel 5.10+ with KVM enabled
- x86_64 (live-verified) or arm64 architecture
- libkrun built for your distribution

Linux binaries are published with every release. See the [releases page](https://github.com/nanosandboxai/nanosandbox/releases) for the current version.

## Docker in the microVM

[Docker in the microVM](../architecture/docker-in-microvm.md) is opt-in and
needs:

- an image that contains `dockerd`, such as an `<agent>-docker` image;
- the guest `exec-agent` installed (the installer places it in
  `~/.nanosandbox/guest-bin`), because it starts the daemon;
- host disk space for the sparse data disk as Docker writes to it
  (`docker.data_size_bytes`, default 20 GiB, is not reserved up front).

Bridge networking (`docker.network: bridge`) additionally needs a libkrunfw
built with the Docker netfilter overlay. Such builds ship a marker file,
`libkrunfw.docker-netfilter`, next to the firmware, and the runtime enables
bridge mode only when it finds that marker beside the libkrunfw it loads. To
check:

```bash
ls ~/.nanosandbox/libs/libkrunfw.docker-netfilter
```

Without the marker, use `docker.network: host` (the default). Docker in the
microVM has been verified live on macOS arm64; the Linux/KVM live run is still
pending.

## Environment Variables

The following environment variables can be used to configure installation and runtime behavior:

| Variable           | Description                                          | Default           |
| ------------------ | ---------------------------------------------------- | ----------------- |
| `NANOSB_VERSION`   | Pin a specific CLI version for the installer script  | `latest`          |
| `INSTALL_DIR`      | Override the binary installation directory            | `~/.nanosandbox/bin` |

See [Environment Variables](../cli/environment.md) for the full list, including
`NANOSANDBOX_HOME`, `DEPS_VERSION`, `NANOSB_BINARY`, and `NANOSB_EXEC_AGENT`.

### Examples

Install a specific version:

```bash
NANOSB_VERSION=0.3.0 curl -fsSL https://github.com/nanosandboxai/nanosandbox/releases/latest/download/install.sh | bash
```

Install to a custom directory:

```bash
INSTALL_DIR=/usr/local/bin curl -fsSL https://github.com/nanosandboxai/nanosandbox/releases/latest/download/install.sh | bash
```
