# Registry Schema

`registry/managed-items.json` is the source of truth for items managed by the bootstrapper.

```json
{
  "schemaVersion": 1,
  "items": [
    {
      "name": "omo",
      "kind": "plugin",
      "source": {
        "type": "npm",
        "package": "omo"
      },
      "install": {
        "scope": "global",
        "strategy": "bluecode-npm-plugin"
      },
      "compatibility": {
        "opencodePaths": true
      }
    }
  ]
}
```

## Fields

`name`: Stable managed item name. This is also used as the target skill directory for skill entries.

`kind`: Either `plugin` or `skill`.

`source.type`: Currently `npm`.

`source.package`: Package name installed or configured by the bootstrapper.

`install.strategy`:

- `bluecode-npm-plugin`: merge the npm package into `bluecode.json.plugin`. BlueCode and Bun install the plugin at runtime.
- `install-package-and-copy-skill`: install the package with npm, locate a `SKILL.md`, and copy the containing folder to `~/.config/bluecode/skills/<name>`.

`compatibility.opencodePaths`: Marks items that require extra audit for OpenCode path assumptions.

## Publishing Rule

The default registry uses package names that match requested item names. Before publishing to the company registry, replace them with the approved internal package names and pinned versions.
