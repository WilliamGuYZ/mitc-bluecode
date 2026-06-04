#!/usr/bin/env sh
# MITC BlueCode macOS installer
#
# Flow:
#   1. Validate the release package and the macOS environment (no sudo).
#   2. If a usable Node.js (>= 20.12) + npm is not on PATH, download a managed
#      Node.js 22 LTS into ~/mitc-bluecode/.bluecode-env/runtimes/node.
#   3. Acquire sudo once, symlink node/npm/npx into /usr/local/bin so they're
#      globally usable WITHOUT touching shell profiles or opening a new
#      terminal. This is the same approach Homebrew uses.
#   4. Run `node mitc-bluecode-env.mjs install` (interactive wizard).
#   5. Symlink the generated mitc-bluecode + mitc-bluecode-env launchers into
#      /usr/local/bin too.
#   6. Tell the user to run `mitc-bluecode` directly — no source, no new shell.

set -eu

# ---------- 0. Paths ----------
SCRIPT_DIR=$(CDPATH= cd "$(dirname "$0")" && pwd)
CLI_DIR="$SCRIPT_DIR/cli"
ENTRY="$CLI_DIR/bin/mitc-bluecode-env.mjs"

if [ -z "${HOME:-}" ]; then
  echo "[ERROR] \$HOME is not set; cannot determine where to install."
  exit 1
fi

BLUECODE_ENV_HOME="$HOME/mitc-bluecode/.bluecode-env"
BOOTSTRAP_NODE_DIR="$BLUECODE_ENV_HOME/runtimes/node"
BOOTSTRAP_NODE_BIN="$BOOTSTRAP_NODE_DIR/bin"
DOWNLOAD_DIR="$BLUECODE_ENV_HOME/cache/downloads"
NODE_DIST_BASE="${NODE_MIRROR:-https://nodejs.org/dist/latest-v22.x}"
SYSTEM_BIN_DIR="/usr/local/bin"
INSTALL_INDEX="$HOME/.mitc-bluecode-install.json"

# State carried between stages.
TMP_NODE_DIR=""
SUDO=""

cleanup() {
  if [ -n "$TMP_NODE_DIR" ] && [ -d "$TMP_NODE_DIR" ]; then
    rm -rf "$TMP_NODE_DIR" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'echo; echo "[ERROR] Installation interrupted."; exit 130' INT TERM

# ---------- 1. Banner ----------
echo "MITC BlueCode macOS installer"
echo "  install root  : $BLUECODE_ENV_HOME"
echo "  node source   : $NODE_DIST_BASE"
echo "  global bindir : $SYSTEM_BIN_DIR"
echo

# ---------- 2. Environment guards ----------
if [ "$(uname -s)" != "Darwin" ]; then
  echo "[ERROR] This installer is for macOS only. Current: $(uname -s)"
  exit 1
fi

if [ "$(id -u)" = "0" ]; then
  echo "[ERROR] Do not run this installer with sudo / as root."
  echo "        Run from your normal user account; the script asks for sudo only when it needs it."
  exit 1
fi

if [ ! -d "$CLI_DIR" ] || [ ! -f "$ENTRY" ] || [ ! -d "$CLI_DIR/node_modules" ]; then
  echo "[ERROR] The release package looks incomplete."
  echo "        Expected layout next to this script:"
  echo "          cli/bin/mitc-bluecode-env.mjs"
  echo "          cli/node_modules/"
  exit 1
fi

if [ ! -t 0 ] || [ ! -t 1 ]; then
  echo "[ERROR] A real terminal (TTY) is required for the interactive installer."
  echo "        Run this script directly in Terminal.app / iTerm, not through a pipe."
  exit 1
fi

# ---------- 3. /usr/local/bin readiness ----------
# Ensure $SYSTEM_BIN_DIR exists and decide whether subsequent writes need sudo.
ensure_sudo_for_system_bin() {
  # Already writable for this user (e.g. Homebrew chowned it) — nothing to do.
  if [ -d "$SYSTEM_BIN_DIR" ] && [ -w "$SYSTEM_BIN_DIR" ]; then
    SUDO=""
    return 0
  fi

  if ! command -v sudo >/dev/null 2>&1; then
    echo "[ERROR] sudo is required to write to $SYSTEM_BIN_DIR, but sudo is not available."
    echo "        Run this script from an account with admin (sudo) privileges."
    return 1
  fi

  # Create the directory if it doesn't exist yet.
  if [ ! -d "$SYSTEM_BIN_DIR" ]; then
    echo "[INFO] Creating $SYSTEM_BIN_DIR (requires sudo)..."
    if ! sudo mkdir -p "$SYSTEM_BIN_DIR"; then
      echo "[ERROR] Failed to create $SYSTEM_BIN_DIR."
      return 1
    fi
  fi

  # Refresh writability after potential mkdir.
  if [ -w "$SYSTEM_BIN_DIR" ]; then
    SUDO=""
    return 0
  fi

  echo "[INFO] Need elevated permissions to symlink commands into $SYSTEM_BIN_DIR."
  echo "       You'll be prompted for your macOS user password (sudo)."
  if ! sudo -v; then
    echo "[ERROR] sudo authentication failed."
    return 1
  fi
  SUDO="sudo"
  return 0
}

# Create or refresh /usr/local/bin/<name> -> <src_path>. Refuses to clobber
# binaries owned by other tools (Homebrew etc.) and prints clear guidance.
link_into_system_bin() {
  src_path="$1"
  name="$2"
  dst_path="$SYSTEM_BIN_DIR/$name"

  if [ ! -e "$src_path" ]; then
    echo "[WARN] Skipping $name: source not found at $src_path"
    return 0
  fi

  if [ -L "$dst_path" ]; then
    existing=$(readlink "$dst_path" 2>/dev/null || echo "")
    case "$existing" in
      *"/mitc-bluecode/.bluecode-env/"*)
        : # our own symlink; safe to refresh below
        ;;
      *)
        echo "[WARN] $dst_path -> $existing already exists (not managed by us)."
        echo "        Skipping to avoid breaking other tools."
        echo "        To replace it manually:  sudo rm \"$dst_path\"  then re-run this installer."
        return 0
        ;;
    esac
  elif [ -e "$dst_path" ]; then
    echo "[WARN] $dst_path is a regular file, likely installed by Homebrew or manually."
    echo "        Skipping to avoid overwriting it."
    echo "        To replace it manually:  sudo rm \"$dst_path\"  then re-run this installer."
    return 0
  fi

  if [ -n "$SUDO" ]; then
    if ! $SUDO ln -sfn "$src_path" "$dst_path"; then
      echo "[ERROR] Failed to symlink $dst_path -> $src_path"
      return 1
    fi
  else
    if ! ln -sfn "$src_path" "$dst_path"; then
      echo "[ERROR] Failed to symlink $dst_path -> $src_path"
      return 1
    fi
  fi
  echo "[INFO] Linked $name -> $src_path"
  return 0
}

# ---------- 4. Decide whether to bootstrap Node.js ----------
node_is_usable() {
  command -v node >/dev/null 2>&1 \
    && node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 20 || (major === 20 && minor >= 12) ? 0 : 1)' >/dev/null 2>&1
}

if [ -x "$BOOTSTRAP_NODE_BIN/node" ]; then
  PATH="$BOOTSTRAP_NODE_BIN:$PATH"
  export PATH
fi

bootstrap_needed=0
if ! node_is_usable; then
  bootstrap_needed=1
elif ! command -v npm >/dev/null 2>&1; then
  bootstrap_needed=1
fi

# ---------- 5. Bootstrap managed Node.js if necessary ----------
install_bootstrap_node() {
  if ! command -v curl >/dev/null 2>&1; then
    echo "[ERROR] curl is required to download Node.js but was not found on PATH."
    exit 1
  fi
  if ! command -v tar >/dev/null 2>&1; then
    echo "[ERROR] tar is required to extract Node.js but was not found on PATH."
    exit 1
  fi

  case "$(uname -m)" in
    arm64|aarch64) node_arch="arm64" ;;
    x86_64|amd64)  node_arch="x64"   ;;
    *)
      echo "[ERROR] Unsupported macOS CPU architecture: $(uname -m) (need arm64 or x64)"
      exit 1
      ;;
  esac

  echo "[INFO] Downloading Node.js 22 LTS for macOS ${node_arch}..."
  mkdir -p "$DOWNLOAD_DIR"

  shasums_file="$DOWNLOAD_DIR/node-latest-v22-shasums.txt"
  if ! curl -fsSL --connect-timeout 30 "${NODE_DIST_BASE}/SHASUMS256.txt" -o "$shasums_file"; then
    echo "[ERROR] Failed to fetch ${NODE_DIST_BASE}/SHASUMS256.txt"
    echo "        Check network reachability, or set NODE_MIRROR to an accessible mirror"
    echo "        (e.g. https://npmmirror.com/mirrors/node/latest-v22.x) and re-run."
    exit 1
  fi

  node_file=$(sed -n "s/^[0-9a-f][0-9a-f]*  \(node-v[0-9.]*-darwin-${node_arch}\.tar\.gz\)$/\1/p" "$shasums_file" | sed -n '1p')
  if [ -z "$node_file" ]; then
    echo "[ERROR] Could not find a node-v*-darwin-${node_arch}.tar.gz entry in SHASUMS256.txt."
    exit 1
  fi

  tarball="$DOWNLOAD_DIR/$node_file"
  if ! curl -fL --connect-timeout 30 "${NODE_DIST_BASE}/${node_file}" -o "$tarball"; then
    echo "[ERROR] Failed to download ${NODE_DIST_BASE}/${node_file}"
    rm -f "$tarball" 2>/dev/null || true
    exit 1
  fi

  TMP_NODE_DIR="$DOWNLOAD_DIR/node-extract-$$"
  rm -rf "$TMP_NODE_DIR"
  mkdir -p "$TMP_NODE_DIR"
  if ! tar -xzf "$tarball" -C "$TMP_NODE_DIR"; then
    echo "[ERROR] Failed to extract $tarball (file may be corrupted)."
    echo "        Delete it and retry:  rm -f \"$tarball\""
    exit 1
  fi

  # Portable glob instead of `find -mindepth/-maxdepth` to dodge BSD/GNU differences.
  extracted_dir=""
  for entry in "$TMP_NODE_DIR"/*; do
    if [ -d "$entry" ]; then
      extracted_dir="$entry"
      break
    fi
  done
  if [ -z "$extracted_dir" ]; then
    echo "[ERROR] Extracted archive missing expected top-level node-v* directory."
    exit 1
  fi

  rm -rf "$BOOTSTRAP_NODE_DIR"
  mkdir -p "$(dirname "$BOOTSTRAP_NODE_DIR")"
  mv "$extracted_dir" "$BOOTSTRAP_NODE_DIR"
  rm -rf "$TMP_NODE_DIR"
  TMP_NODE_DIR=""

  if [ ! -x "$BOOTSTRAP_NODE_BIN/node" ] || [ ! -x "$BOOTSTRAP_NODE_BIN/npm" ]; then
    echo "[ERROR] Bootstrap Node.js is missing node/npm under $BOOTSTRAP_NODE_BIN"
    exit 1
  fi

  PATH="$BOOTSTRAP_NODE_BIN:$PATH"
  export PATH
  echo "[INFO] Bootstrap Node.js ready: $("$BOOTSTRAP_NODE_BIN/node" -v) ($BOOTSTRAP_NODE_BIN)"
}

if [ "$bootstrap_needed" = "1" ]; then
  if command -v node >/dev/null 2>&1; then
    echo "[INFO] Existing Node.js is unusable for this installer (need >= 20.12): $(node -v 2>/dev/null || echo unknown)"
  else
    echo "[INFO] Node.js not found on PATH; will download a managed copy."
  fi
  install_bootstrap_node

  if ! node_is_usable; then
    echo "[ERROR] Bootstrap finished but 'node' is still not usable on PATH."
    exit 1
  fi
  if ! command -v npm >/dev/null 2>&1; then
    echo "[ERROR] Bootstrap finished but 'npm' is still not on PATH."
    exit 1
  fi
fi

# ---------- 6. Acquire sudo and install global symlinks for node/npm/npx ----------
echo
echo "[INFO] Installing global symlinks into $SYSTEM_BIN_DIR (sudo)..."
if ! ensure_sudo_for_system_bin; then
  echo "[ERROR] Cannot create global symlinks. Aborting."
  exit 1
fi

# Resolve the actual node bin dir (may be system Homebrew node OR our bootstrap).
RESOLVED_NODE=$(command -v node 2>/dev/null || echo "")
RESOLVED_NPM=$(command -v npm 2>/dev/null || echo "")
RESOLVED_NPX=$(command -v npx 2>/dev/null || echo "")

# Only link the ones we manage; if the user already has a Homebrew node at
# /usr/local/bin/node we won't overwrite it (link_into_system_bin refuses to).
[ -n "$RESOLVED_NODE" ] && link_into_system_bin "$RESOLVED_NODE" node
[ -n "$RESOLVED_NPM" ]  && link_into_system_bin "$RESOLVED_NPM"  npm
[ -n "$RESOLVED_NPX" ]  && link_into_system_bin "$RESOLVED_NPX"  npx

# Warn if /usr/local/bin isn't in the current PATH (rare, but a user may have
# rewritten PATH in their rc and lost it). The symlinks will still exist; the
# user just needs to fix their PATH.
case ":$PATH:" in
  *:"$SYSTEM_BIN_DIR":*)
    : # OK
    ;;
  *)
    echo "[WARN] $SYSTEM_BIN_DIR is not in your current PATH."
    echo "        Add it to ~/.zshrc:  echo 'export PATH=\"$SYSTEM_BIN_DIR:\$PATH\"' >> ~/.zshrc"
    ;;
esac

# ---------- 7. Hand off to the JS installer ----------
echo
echo "[INFO] Environment check passed."
echo "[INFO] node : $(command -v node) ($(node -v))"
echo "[INFO] npm  : $(command -v npm) (v$(npm -v))"
echo "[INFO] Starting interactive installer..."
echo

if ! node "$ENTRY" install "$@"; then
  rc=$?
  echo
  echo "[ERROR] mitc-bluecode-env.mjs install exited with code $rc."
  echo "        Common causes:"
  echo "          - Interrupted in the wizard (Ctrl+C)"
  echo "          - Network blocked from nodejs.org / npm.vmic.xyz / oven-sh"
  echo "          - Permission issues under $BLUECODE_ENV_HOME"
  echo "        You can safely re-run: sh \"$0\""
  exit "$rc"
fi

# ---------- 8. Symlink the freshly-generated launchers ----------
# The interactive wizard may have written a different dataRoot than the
# default; trust ~/.mitc-bluecode-install.json (written by writeInstallIndex)
# for the source of truth, fall back to BLUECODE_ENV_HOME otherwise.
LAUNCHER_BIN=""
if [ -f "$INSTALL_INDEX" ]; then
  actual_data_root=$(node -e '
    try {
      const fs = require("fs");
      const idx = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      if (idx && typeof idx.dataRoot === "string") process.stdout.write(idx.dataRoot);
    } catch (_) {}
  ' "$INSTALL_INDEX" 2>/dev/null || true)
  if [ -n "$actual_data_root" ] && [ -d "$actual_data_root/bin" ]; then
    LAUNCHER_BIN="$actual_data_root/bin"
  fi
fi
if [ -z "$LAUNCHER_BIN" ] && [ -d "$BLUECODE_ENV_HOME/bin" ]; then
  LAUNCHER_BIN="$BLUECODE_ENV_HOME/bin"
fi

if [ -n "$LAUNCHER_BIN" ]; then
  echo
  echo "[INFO] Linking mitc-bluecode launchers from $LAUNCHER_BIN ..."
  link_into_system_bin "$LAUNCHER_BIN/mitc-bluecode"     mitc-bluecode
  link_into_system_bin "$LAUNCHER_BIN/mitc-bluecode-env" mitc-bluecode-env
else
  echo "[WARN] Could not locate the launcher directory; mitc-bluecode global symlink skipped."
  echo "        You can still run it directly via the path printed by 'mitc-bluecode-env paths'."
fi

# ---------- 9. Done ----------
echo
echo "[OK] MITC BlueCode installation finished."
echo
echo "You can use it RIGHT NOW in THIS terminal — no source, no new shell:"
echo
echo "  mitc-bluecode"
echo
