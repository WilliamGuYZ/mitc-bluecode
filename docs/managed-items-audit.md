# Managed Plugins And Skills Audit

This file records the bootstrapper's assumptions for each preinstalled item. It is intentionally explicit so failures can be traced to a package source, a BlueCode loading path, or an OpenCode compatibility path.

## BlueCode Loading Paths

Global BlueCode paths:

```text
~/.config/bluecode/bluecode.json
~/.config/bluecode/plugin/
~/.config/bluecode/plugins/
~/.config/bluecode/command/
~/.config/bluecode/commands/
~/.config/bluecode/skills/<name>/SKILL.md
```

Project paths:

```text
<project>/bluecode.json
<project>/.bluecode/plugin/
<project>/.bluecode/plugins/
<project>/.bluecode/command/
<project>/.bluecode/commands/
<project>/.bluecode/skills/<name>/SKILL.md
```

OpenCode community paths that need conversion:

```text
.opencode/plugin/   -> .bluecode/plugin/ or ~/.config/bluecode/plugin/
.opencode/command/  -> .bluecode/command/ or ~/.config/bluecode/command/
.opencode/skills/   -> .bluecode/skills/ or ~/.config/bluecode/skills/
```

## Managed Items

| Name | Kind | Default source | Install strategy | Compatibility concern |
| --- | --- | --- | --- | --- |
| `superpowers` | skill | npm package `superpowers` | install package, copy discovered `SKILL.md` to `~/.config/bluecode/skills/superpowers` | Must validate actual package layout before publishing internally. |
| `bluecode-plugins-installation` | skill | npm package `bluecode-plugins-installation` | install package, copy discovered `SKILL.md` | Internal package source should be pinned in registry before rollout. |
| `omo` | plugin | npm package `omo` | add to `bluecode.json.plugin` | Audit whether it writes to `~/.opencode` at runtime. |
| `opencode-mem` | plugin | npm package `opencode-mem` | add to `bluecode.json.plugin` | Likely assumes OpenCode memory/config paths; compatibility layer is enabled. |
| `opencode-agent-memory` | plugin | npm package `opencode-agent-memory` | add to `bluecode.json.plugin` | Likely assumes OpenCode memory/config paths; compatibility layer is enabled. |
| `bluecode-guard` | plugin | npm package `bluecode-guard` from `https://npm.vmic.xyz/` | add to `bluecode.json.plugin` | Internal registry may rate-limit; npm plugin install uses retry. |
| `mitc-skillhub` | skill | npm package `mitc-skillhub` | install package, copy discovered `SKILL.md` | Must validate whether it installs one skill or a skill collection. |
| `hyhub-flow-cli` | skill | npm package `hyhub-flow-cli` | install package, copy discovered `SKILL.md` | May also expose a CLI; native dependency and PATH needs must be checked. |

## Rollout Gate

Before publishing the company npm package, replace any default public package names in `registry/managed-items.json` with the approved internal package names, tarballs, or git sources. The bootstrapper supports configurable registry files so this audit can remain stable while package sources evolve.
