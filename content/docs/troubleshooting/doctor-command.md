---
title: "Doctor Command"
description: "Diagnosing runtime prerequisites"
order: 2
---

## Overview

The `nanosb doctor` command checks that this computer can run sandboxes and that the runtime files are in place. Run it whenever sandbox creation fails or as a first step when setting up Nanosandbox on a new machine.

```bash
nanosb doctor
```

The command prints a colored checklist. Each line uses one of three markers:

| Marker | Meaning |
| --- | --- |
| `[✓]` | Check passed |
| `[!]` | Warning: sandboxes still start, but something is missing or limited |
| `[✗]` | Check failed: sandboxes cannot start until you fix it |

Every check that does not pass says what to do (`Fix:`) and, when there is one, prints the exact command on the next line. If any check fails, `nanosb doctor` exits with status `1`, so it can be wired into CI. Warnings do not change the exit status.

### One set of checks everywhere

The same checks run in three places:

- `nanosb doctor`;
- the [TUI](../cli/tui-mode.md#start-up-checks), before it opens: a failed check stops it, warnings do not;
- the [desktop app](../desktop/index.md)'s startup screen, which runs the same host checks and runtime-file checks against the app's own runtime folder.

So all three say the same thing about the same computer.

## What It Checks

The checks run in this order. The names are the ones `nanosb doctor` prints.

| Check | Platform | What it verifies | If it does not pass |
| --- | --- | --- | --- |
| `Architecture` | macOS | The Mac has Apple Silicon (aarch64) | Fails: Nanosandbox needs Apple Silicon |
| `Platform` | Linux | The host runs Linux (prints `Linux <arch>`) | Fails on any other operating system |
| `Hypervisor.framework` | macOS | Hypervisor.framework is available (`kern.hv_support`) | Fails: use macOS 11 or later on Apple Silicon, not inside a virtual machine |
| `KVM Device` | Linux | `/dev/kvm` exists and you can read and write it | Fails, with the fix for a missing device or for missing access |
| `libkrunfw Kernel Firmware` | both | The guest kernel firmware (`libkrunfw.5.dylib` / `libkrunfw.so.5`) is where the runtime loads it from, and is a loadable library | Fails |
| `gvproxy` | both | The networking helper is installed and executable | Missing: **warning** (sandboxes use simpler networking and may clash on ports). Present but not executable: fails |
| `Guest agent` | both | The guest `exec-agent` exists and is a Linux executable | **Warning**: interactive sandboxes need it |
| `Hypervisor entitlement` | macOS | The `nanosb` program is signed with the `com.apple.security.hypervisor` entitlement | **Warning**, with the `codesign` command that signs it again |

The runtime files are looked up where the runtime itself looks for them: `$NANOSB_HOME` (default `~/.nanosandbox`), `PATH` and the usual system folders, or only the runtime folder named by [`NANOSB_RUNTIME_DIR`](../cli/environment.md#runtime-folder-nanosb_runtime_dir) when that is set. The hypervisor entitlement check runs only when the signature can be read.

A failed check with no fix of its own (a missing or damaged runtime file) points at the CLI installer:

```text
  [✗] libkrunfw Kernel Firmware: The runtime files are incomplete: libkrunfw (libkrunfw.5.dylib) is missing from /Users/you/.nanosandbox/libs.
      bash <(curl -fsSL https://github.com/nanosandboxai/nanosandbox/releases/latest/download/install.sh)
```

On Linux, a `/dev/kvm` you cannot use prints the command that gives you access:

```text
  [✗] KVM Device: You cannot read and write /dev/kvm, so sandboxes cannot start.
      Fix: Add yourself to the kvm group with this command, then log out and back in.
      sudo usermod -aG kvm $USER
```

### On Windows

On Windows 11 x64 the same list holds the runtime's own checks, each with its fix: the machine checks that `nanosb-win-setup check` also runs (Windows build, x64 architecture, virtualization in the firmware, the Windows Hypervisor Platform feature, and whether this user can create a WHP partition), the WHP support files, the guest init and free disk space. Passed checks are listed too.

| Check | Failure | Fix |
| --- | --- | --- |
| `windows_build` | older than build 22000 | Upgrade to Windows 11 |
| `arch` | not x64 | Windows on Arm is not supported |
| `firmware_virtualization` | VT-x / AMD-V disabled | Enable "Virtualization Technology" / "SVM Mode" in UEFI/BIOS, restart |
| `hypervisor_platform` | the feature is off, or installed but the hypervisor is not running | Turn it on (`Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All`, as administrator), then restart Windows |
| `whp_partition` | creating a partition fails | Another hypervisor product or a Device Guard policy blocks WHP for this user; check them, restart |
| `deps` | `krun.dll`, `libkrunfw.dll` or `gvproxy.exe` missing | Reinstall with `install.ps1` |
| `disk` | under 2 GiB free (warns under 10 GiB) | Free space, or set `NANOSB_HOME` to another drive |

`nanosb doctor` reports `WHP support files missing from <dir> (set NANOSB_DEPS_DIR)` when `krun.dll`, `libkrunfw.dll` or `krun-init` are not next to the executable: reinstall, or point `NANOSB_DEPS_DIR` at the folder that has them.

## Installations

After the checks, `nanosb doctor` lists the two [installations](../getting-started/installation.md#cli-and-desktop-app-side-by-side) that can share `$NANOSB_HOME`: the `nanosb` command's own version, and the desktop app's newest runtime version in `$NANOSB_HOME/desktop/runtime/` (or `not installed`).

```text
Installations:
  nanosb command   0.4.0
  desktop app      0.4.0 (runtime in /Users/you/.nanosandbox/desktop/runtime/0.4.0)
```

When both are installed and one of them is older than 0.4.0, it adds a warning: older runtimes do not lock the shared image cache, so sharing sandboxes and images with them is not safe. Update the older one by running its installer again. This warning does not change the exit status.

## Full Output Example

### macOS (all passing)

```text
Checking runtime prerequisites...

  [✓] Architecture: Apple Silicon (aarch64)
  [✓] Hypervisor.framework: available
  [✓] libkrunfw Kernel Firmware: found (libkrunfw.5.dylib)
  [✓] gvproxy: available (full outbound networking)
  [✓] Guest agent: found (/Users/you/.nanosandbox/guest-bin/exec-agent)
  [✓] Hypervisor entitlement: /Users/you/.nanosandbox/bin/nanosb is signed with it

6 checks passed, 0 errors, 0 warnings

Ready to run sandboxes.
  Logs: /Users/you/.nanosandbox/logs

Installations:
  nanosb command   0.4.0
  desktop app      not installed
```

### Linux (one failure)

```text
Checking runtime prerequisites...

  [✓] Platform: Linux x86_64
  [✗] KVM Device: You cannot read and write /dev/kvm, so sandboxes cannot start.
      Fix: Add yourself to the kvm group with this command, then log out and back in.
      sudo usermod -aG kvm $USER
  [✓] libkrunfw Kernel Firmware: found (libkrunfw.so.5)
  [✓] gvproxy: available (full outbound networking)
  [✓] Guest agent: found (/home/you/.nanosandbox/guest-bin/exec-agent)

4 checks passed, 1 errors, 0 warnings

Cannot run sandboxes. Fix the errors above.

Installations:
  nanosb command   0.4.0
  desktop app      not installed
```

Warnings count as passed in the summary line.

## Fixing Common Issues

### Missing runtime files

`libkrunfw`, `gvproxy` and the guest `exec-agent` come with the installer. Run it again to put back a missing or damaged file:

```bash
curl -fsSL https://github.com/nanosandboxai/nanosandbox/releases/latest/download/install.sh | bash
```

If you installed into a custom folder, run it with the same `NANOSB_HOME` (see [Installation](../getting-started/installation.md#what-gets-installed)). The desktop app keeps its own copy of these files; if its startup screen reports one missing, use **Repair installation** there.

### Missing hypervisor entitlement (macOS)

`nanosb` needs the `com.apple.security.hypervisor` entitlement to use Hypervisor.framework. The installer signs it; a binary you built or copied yourself may not be. The warning prints the command that signs it again, for example:

```bash
codesign --force --sign - --entitlements ~/.nanosandbox/entitlements.plist ~/.nanosandbox/bin/nanosb
```

### KVM Access on Linux

When `/dev/kvm` is missing, turn on hardware virtualization (KVM) in the firmware settings, or nested virtualization for a virtual machine. When it exists but you cannot use it:

```bash
# Check if the KVM module is loaded
lsmod | grep kvm

# Load the KVM module (Intel)
sudo modprobe kvm_intel

# Load the KVM module (AMD)
sudo modprobe kvm_amd

# Grant access to your user, then log out and back in
sudo usermod -aG kvm $USER

# Verify
ls -la /dev/kvm
# crw-rw---- 1 root kvm 10, 232 ... /dev/kvm
```

## JSON Output

For scripting and CI, use `--format json` to get machine-readable output:

```bash
nanosb doctor --format json
```

The output keeps the earlier keys and adds `checks` and `installations`:

| Key | Contents |
| --- | --- |
| `ok` | `true` when no check failed (warnings are fine) |
| `platform`, `arch` | The host, such as `macos` and `aarch64` |
| `errors` | One entry per failed check: `check` (its name), `message`, `fix_hint` (the fix and command on one line, or `null`) |
| `warnings` | One string per warning: `"<name>: <message>"`, plus the fix when there is one |
| `checks` | Every check: `id`, `name`, `status` (`ok`, `warn` or `fail`), `message`, `fix`, `command` (`null` when there is none) |
| `installations` | `cli` (the `nanosb` version), `desktop` (the desktop app's runtime version, or `null`), `warnings` (the sharing warnings) |

The check ids are `platform`, `hypervisor`, `kvm`, `libkrunfw`, `gvproxy`, `exec_agent` and `entitlement` (on Windows, the runtime's own ids, such as `windows_build`, `hypervisor_platform` and `disk`).

```json
{
  "ok": false,
  "platform": "linux",
  "arch": "x86_64",
  "errors": [
    {
      "check": "KVM Device",
      "message": "You cannot read and write /dev/kvm, so sandboxes cannot start.",
      "fix_hint": "Add yourself to the kvm group with this command, then log out and back in. Command: sudo usermod -aG kvm $USER"
    }
  ],
  "warnings": [],
  "checks": [
    {
      "id": "platform",
      "name": "Platform",
      "status": "ok",
      "message": "Linux x86_64",
      "fix": null,
      "command": null
    },
    {
      "id": "kvm",
      "name": "KVM Device",
      "status": "fail",
      "message": "You cannot read and write /dev/kvm, so sandboxes cannot start.",
      "fix": "Add yourself to the kvm group with this command, then log out and back in.",
      "command": "sudo usermod -aG kvm $USER"
    },
    {
      "id": "libkrunfw",
      "name": "libkrunfw Kernel Firmware",
      "status": "ok",
      "message": "found (libkrunfw.so.5)",
      "fix": null,
      "command": null
    },
    {
      "id": "gvproxy",
      "name": "gvproxy",
      "status": "ok",
      "message": "available (full outbound networking)",
      "fix": null,
      "command": null
    },
    {
      "id": "exec_agent",
      "name": "Guest agent",
      "status": "ok",
      "message": "found (/home/you/.nanosandbox/guest-bin/exec-agent)",
      "fix": null,
      "command": null
    }
  ],
  "installations": {
    "cli": "0.4.0",
    "desktop": null,
    "warnings": []
  }
}
```
