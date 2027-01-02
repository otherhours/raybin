# Append common Node version-manager and user bin directories to PATH when
# scripts are launched outside a login shell (for example, from Raycast).
_raybin_add_path() {
  _raybin_dir=$1
  [ -n "$_raybin_dir" ] && [ -d "$_raybin_dir" ] || return 0
  case ":$PATH:" in
    *":$_raybin_dir:"*) ;;
    *) PATH="$PATH:$_raybin_dir" ;;
  esac
}

if [ -n "${MISE_DATA_DIR:-}" ]; then
  _raybin_add_path "$MISE_DATA_DIR/shims"
fi
if [ -n "${XDG_DATA_HOME:-}" ]; then
  _raybin_add_path "$XDG_DATA_HOME/mise/shims"
fi
if [ -n "${HOME:-}" ]; then
  _raybin_add_path "$HOME/.local/share/mise/shims"
  _raybin_add_path "$HOME/.asdf/shims"
  _raybin_add_path "$HOME/.volta/bin"
  _raybin_add_path "$HOME/.local/bin"
fi

unset _raybin_dir
unset -f _raybin_add_path
export PATH
