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
| Windows 11 x64              | Windows Hypervisor Platform (WHP) | **Supported** (live-verified on Windows 11 x64) |

## macOS Requirements

### Hardware

- Apple Silicon Mac (M1 or later). Intel Macs are not supported.

### Software

- macOS 11 (Big Sur) or later
- Xcode Command Line Tools (for codesigning)

### Runtime Dependencies

libkrun is built into `nanosb`. The [installer script](./installation.md) installs the rest of the runtime (libkrunfw, gvproxy and the guest exec agent) and codesigns `nanosb` with the hypervisor entitlement.

### Source Build Dependencies

If building from source, you also need:

- Rust 1.70 or later (install via [rustup](https://rustup.rs))

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

## Linux Requirements

Linux support targets KVM-based virtualization. Requirements:

- Linux kernel 4.16 or later with KVM enabled; `/dev/kvm` must be readable and writable by your user (`sudo usermod -aG kvm $USER`, then log out and in)
- x86_64 (live-verified) or arm64 architecture (same code path, not yet exercised live)
- libkrun is built into `nanosb`; the installer adds libkrunfw and gvproxy

Linux binaries are published with every release. See the [releases page](https://github.com/nanosandboxai/nanosandbox/releases) for the current version.

## Windows Requirements

| Requirement | Why |
| --- | --- |
| Windows 11, build 22000 or later | WHP features libkrun uses |
| x64 (AMD64) processor | Arm64 is not supported |
| Virtualization (Intel VT-x / AMD-V) enabled in UEFI/BIOS | WHP needs it |
| The **Windows Hypervisor Platform** optional feature | runs the microVMs |
| This user can create a WHP partition | no administrator rights at run time |
| 2 GiB free at the nanosandbox home (10 GiB recommended) | images and sandbox disks |

`nanosb-win-setup check` (run by the installer) and `nanosb doctor` check these. Turning on the Windows Hypervisor Platform is the only administrator step, once per machine (then restart Windows):

```powershell
Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All
```

## Environment Variables

The following environment variables can be used to configure installation and runtime behavior:

| Variable           | Description                                          | Default           |
| ------------------ | ---------------------------------------------------- | ----------------- |
| `NANOSB_VERSION`   | Pin a specific CLI version for the installer script  | `latest`          |
| `NANOSB_HOME`      | Install root (binaries in `bin/`) and runtime state   | `~/.nanosandbox`  |

See [Environment Variables](../cli/environment.md) for the full list, including
`DEPS_VERSION`, `NANOSB_BINARY`, and `NANOSB_EXEC_AGENT`.

### Examples

Install a specific version:

```bash
curl -fsSL https://github.com/nanosandboxai/nanosandbox/releases/latest/download/install.sh | NANOSB_VERSION=0.3.0 bash
```

Install to a custom directory:

```bash
curl -fsSL https://github.com/nanosandboxai/nanosandbox/releases/latest/download/install.sh | NANOSB_HOME=/opt/nanosandbox bash
```
