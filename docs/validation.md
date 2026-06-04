# Distribution Validation

## High-Fidelity Scenario Validation

Run:

```powershell
node .\bin\mitc-bluecode-env.mjs validate-scenarios --output-dir .\.validation\scenarios
```

The validator creates three isolated Windows-like scenarios:

```text
.validation/scenarios/clean-windows
.validation/scenarios/windows-bluecode
.validation/scenarios/windows-bluecode-preinstalled
```

Each scenario has its own:

```text
userprofile/
userprofile/.config/bluecode/
BluecodeHome/
system-bin/
bundled-runtime/bin/
scenario-report.json
```

The validator controls `USERPROFILE`, `HOME`, `XDG_CONFIG_HOME`, `OPENCODE_CONFIG_DIR`, and `PATH` for the child process. This is how it simulates missing or present commands without touching the real user environment.

## Assertions

Every scenario must prove:

- `init` exits successfully.
- `doctor` exits successfully.
- `XDG_CONFIG_HOME` points to the scenario user config root.
- `OPENCODE_CONFIG_DIR` points to the scenario BlueCode config root.
- Required plugins are configured:
  - `superpowers`
  - `omo`
  - `opencode-mem`
  - `opencode-agent-memory`
- Required skills are installed:
  - `bluecode-plugin-installation`
  - `mitc-skillhub-cli`
  - `hyhub-flow-cli`

Scenario-specific assertions:

- `clean-windows`: no system `bluecode`, `bun`, `npm`, or `mitc-skillhub`; all come from bundled runtime.
- `windows-bluecode`: `bluecode` comes from system PATH; `bun`, `npm`, and `mitc-skillhub` come from bundled runtime.
- `windows-bluecode-preinstalled`: running init twice succeeds and the second run leaves `bluecode.json` unchanged.

## Windows Sandbox

Windows Sandbox gives a cleaner real Windows validation, but it requires the Windows optional feature `Containers-DisposableClientVM`. Enabling it usually requires administrator rights and a reboot.

The Sandbox config is generated at:

```text
.validation/windows-sandbox/bluecode-launch-clean.wsb
```

Use Sandbox for final acceptance. Use scenario validation for fast local iteration.

## Boundary

Scenario validation is high-fidelity but not a full VM. It proves command discovery, path isolation, config generation, idempotency, and install orchestration. It does not prove Windows optional feature behavior, enterprise network policy, UAC, or clean-machine certificate/proxy constraints.
