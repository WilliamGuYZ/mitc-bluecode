# BlueCode Upgrade Boundary

This package must not wrap or replace the BlueCode executable.

Allowed responsibilities:

- Write and merge `~/.config/bluecode/bluecode.json`.
- Maintain managed plugin, command, skill, and manifest files.
- Prepare OpenCode compatibility files.
- Inspect BlueCode availability through `mitc-bluecode-env doctor`.

Disallowed responsibilities:

- Shipping `bluecode.exe`.
- Replacing the `bluecode` command.
- Modifying BlueCode's official updater.
- Running `bluecode upgrade` automatically.
- Moving the official `~/.config/bluecode` directory out of its documented location.

Rationale:

BlueCode already owns its binary lifecycle through official install and upgrade commands. This package owns only the environment lifecycle. Keeping those lifecycles separate prevents an environment repair from breaking product upgrades, and prevents a product upgrade from deleting managed plugins and skills.
