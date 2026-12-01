#!/usr/bin/env bash
# Builds the Glow simulator and runs every built-in program on the sign's real
# engine, writing a GIF of each.   tools/glowsim/run_all.sh [output-dir]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HERE/../.."
OUT="$(mkdir -p "${1:-previews}" && cd "${1:-previews}" && pwd)"
WORK="${SIM_WORK:-$HERE/.build}"
GFX_REV=4e23182c134091e664a80892096271d23e1954a6   # Adafruit-GFX-Library, pinned
mkdir -p "$WORK/lua"
if [ ! -d "$WORK/gfx" ]; then
  git clone -q https://github.com/adafruit/Adafruit-GFX-Library.git "$WORK/gfx"
  git -C "$WORK/gfx" checkout -q "$GFX_REV"
fi
for f in "$ROOT"/firmware/glow/src/lua/*.c; do gcc -O2 -w -c "$f" -o "$WORK/lua/$(basename "$f" .c).o"; done
g++ -std=c++17 -O2 -Wall -Wextra -DARDUINO=100 -I"$ROOT/tools/sim/shim" -I"$WORK/gfx/src" \
  "$HERE/glowsim.cpp" "$ROOT/firmware/glow/glow_runtime.cpp" "$WORK/gfx/src/Adafruit_GFX.cpp" "$WORK"/lua/*.o -o "$WORK/glowsim"
fail=0
for p in "$ROOT"/functions/glow/programs/*.lua; do
  name="$(basename "$p" .lua)"
  if "$WORK/glowsim" "$p" "$WORK/$name.rgb" 6 | sed "s/^/$name: /"; then
    python3 "$ROOT/tools/sim/render_gif.py" "$WORK/$name.rgb" "$OUT/$name.gif"
  else
    echo "FAILED: $name"; fail=1
  fi
done
exit $fail
