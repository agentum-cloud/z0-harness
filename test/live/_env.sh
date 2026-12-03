# Sourced by the live tests. The kit's Python is ONE venv under $HOME/.local/share/z0-harness, so these tests run with a TEMP HOME that holds a venv made
# by the installer (the real $HOME is never written by the kit). claude keeps its login through links in the temp HOME to the real ~/.claude, ~/Library (the macOS keychain) and
# ~/.claude.json (claude writes there as in any run of yours); uv keeps finding its managed Python through UV_PYTHON_INSTALL_DIR. The caller's trap must remove "$kit_base".
real_home=$HOME
export UV_PYTHON_INSTALL_DIR=${UV_PYTHON_INSTALL_DIR:-$(uv python dir)}
kit_home() {
  kit_base=$(mktemp -d)
  export HOME="$kit_base/home"
  mkdir -p "$HOME" "$kit_base/repo"
  for f in .claude .claude.json Library; do [ -e "$real_home/$f" ] && ln -s "$real_home/$f" "$HOME/$f"; done
  git init -q -b main "$kit_base/repo" && git -C "$kit_base/repo" read-tree --empty
  node "$root/bin/z0-harness.mjs" install -y --directory "$kit_base/repo" >"$kit_base/install.log" 2>&1 || { cat "$kit_base/install.log" >&2; echo "live FAILED: the installer could not make the kit's Python" >&2; exit 1; }
  [ -x "$HOME/.local/share/z0-harness/venv-3.12/bin/python" ] || { echo "live FAILED: no kit Python under the temp HOME" >&2; exit 1; }
}
