# Preinstalled Plugin And Skill Closure

## Closed Model

Preinstalled content is split into two layers:

1. `registry/managed-items.json` declares what this package manages.
2. `recipes/*.json` declares how complex plugins are installed, configured, patched, made compatible, and verified.

Generic skills should stay generic. They can be preinstalled by the distribution package, but their content must not depend on distribution internals such as `env.exe`, manifest paths, payload layout, or G-drive packaging.

## Current Managed Items

| Item | Type | Closure status | Notes |
| --- | --- | --- | --- |
| `bluecode-plugin-installation` | skill | online SkillHub install | Kept generic. Installed through `mitc-skillhub search` and `mitc-skillhub install`; not coupled to distribution internals. |
| `superpowers` | plugin | online recipe defined | Treated as a plugin because it installs/exposes multiple skills. Installed from official source; payload is optional cache only. |
| `omo` | plugin | online recipe defined | Installed from official source; requires config-root compatibility and OMO-specific config verification. |
| `opencode-mem` | plugin | online recipe defined | Installed from official source; requires Bun/package handling, sharp ESM stub patch, config file, log and port verification. |
| `opencode-agent-memory` | plugin | online recipe defined | Installed from official source; requires config and memory-path audit before broad rollout. |
| `mitc-skillhub` | skill | closed as latest archive fetch | Every init downloads the latest `https://mitc-skillhub.vmic.xyz/registry/mitc-skillhub-cli.zip`; install directory is normalized to `mitc-skillhub-cli`, and the legacy `mitc-skillhub-cli-registry` directory is removed during upgrade. |
| `hyhub-flow-cli` | skill | online SkillHub install | Installed through `mitc-skillhub search` and `mitc-skillhub install`. Requires MITC SkillHub CLI and auth. |

## Release Gates

A G-drive distribution cannot ship until these gates pass:

1. Online install mode checks BlueCode, Bun, npm, MITC SkillHub CLI, and registry/network reachability before installing.
2. If online install fails, the installer reports the exact missing dependency or auth failure instead of silently falling back to stale content.
3. `opencode-mem` online install applies or verifies the Windows-compatible `sharp` ESM stub patch when needed.
4. `omo` and `opencode-agent-memory` have confirmed config files and verification commands.
5. The equivalent launch environment is present:

```text
XDG_CONFIG_HOME=%USERPROFILE%\.config
OPENCODE_CONFIG_DIR=%USERPROFILE%\.config\bluecode
```

6. Hardcoded OpenCode plugin support creates subdirectory-level compatibility entries, not a full `.config/opencode` to `.config/bluecode` link.

## Non-Hardcoded Plugins

Non-hardcoded OpenCode plugins are covered by the launch environment:

```text
XDG_CONFIG_HOME=%USERPROFILE%\.config
OPENCODE_CONFIG_DIR=%USERPROFILE%\.config\bluecode
```

These variables route compliant plugins to the BlueCode config root without introducing `.config/opencode` as a second primary config source.

## Hardcoded Plugins

Hardcoded plugins are covered by compatibility entries:

```text
%USERPROFILE%\.opencode\plugin   -> %USERPROFILE%\.config\bluecode\plugin
%USERPROFILE%\.opencode\plugins  -> %USERPROFILE%\.config\bluecode\plugin
%USERPROFILE%\.opencode\command  -> %USERPROFILE%\.config\bluecode\command
%USERPROFILE%\.opencode\commands -> %USERPROFILE%\.config\bluecode\command
%USERPROFILE%\.opencode\skills   -> %USERPROFILE%\.config\bluecode\skills
```

Do not create a full `.config/opencode` primary config root. If a plugin is proven to hardcode `.config/opencode`, handle it in that plugin's recipe and record it in the manifest/report.
