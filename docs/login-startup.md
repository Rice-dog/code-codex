# Windows login startup

Open **Code-Codex → Start Codex at login** (开机自启 Codex). The checkmark reflects either the managed entry or the official startup task. Installation and upgrades never opt you in.

## Existing official Codex startup

When you confirm, Code-Codex registers its own launcher and disables the official startup task for this Windows user to avoid duplicate launches. Turning the switch off disables both. If Windows policy prevents the change, check Startup Apps. The switch does not grant permission to close any running session. The separate [startup conflict setting](startup-conflict-recovery.md) still applies.

Windows may delay startup. A queued Code-Codex login command rechecks registration and exits if it cannot verify it. The CLI and uninstaller only manage the Code-Codex entry.

## Storage and lifecycle

The managed entry is `CodeCodexLogin` under
`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`:

```text
"<installation folder>\CodeCodex.exe" run --login-startup
```

Only a marked, non-redirected Windows installation containing this native binary
and a regular stable launcher can enable it. Development binaries cannot opt an
older installation into startup through the registry locator. Quotes, control
characters and commands exceeding the documented 260 UTF-16-unit Run limit are
rejected, not truncated. No shell, writable script or elevated task is registered.

The installer verifies a stable root shim alongside its versioned shortcut
entry. The shim reads `current-version`, so the registered command remains valid
across upgrades, retention and pointer rollback. An upgrade does not rewrite or
re-enable the registry value. `CodeCodex.exe` is already an owned removal asset;
both Keep and Purge uninstall revoke login startup and remove the launcher.
Failure to remove the registry entry is an uninstall error, not false success.

The menu reads back native results rather than optimistically flipping its
checkmark. A read/write failure exposes explicit revocation, not an inferred
enable or automatic write retry. Authenticated bridge calls reject unknown
parameters, non-booleans and stale lifecycle epochs, including writes queued
behind other settings updates.

## CLI and tests

Use the installed console launcher to inspect or revoke registration even if the
stable launcher or installation marker is missing:

```powershell
code-codex.exe login-startup
code-codex.exe login-startup --disable
# Explicit opt-in, only from a supported installed binary:
code-codex.exe login-startup --enable
```

Native unit tests use an isolated registry namespace, never the actual Run key.
The browser fixture mocks only the native interface and renders the actual menu.
The uninstaller test imports only the production revocation function and points
it at a fresh test key containing an unrelated `Codex` sentinel.

```powershell
cargo test --release --locked -p code-codex --bin code-codex login_startup -- --test-threads=1
cargo test -p cdp-client --locked login_startup -- --test-threads=1
node scripts/test-login-startup.mjs
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test-login-startup-installer.ps1
```

Real reboot/login behavior, all Windows policies and every official Codex launch
ordering still require manual acceptance; isolated tests do not certify them.
Before downgrading to an older release that does not understand `--login-startup`,
disable this entry first; compatibility with pre-feature binaries is not claimed.

Reference: [Microsoft: Run and RunOnce registry keys](https://learn.microsoft.com/en-us/windows/win32/setupapi/run-and-runonce-registry-keys).
