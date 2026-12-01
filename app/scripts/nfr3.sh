#!/usr/bin/bash
# NFR-3: what the orb's animation costs the model, measured on the phone. Run from app/ with the app open on Home:
#   /usr/bin/bash scripts/nfr3.sh [commands per block, default 6] [field x y in px, default 460 2163 = Pixel 7a]
# Find the field's x y on another phone from a screenshot. Types commands into the Home field (flashlight on, then off,
# so the torch ends off) and reads decode tok/s from each [tinyintent] parse line. Blocks alternate the orb animating
# and still (on, off, on, off), so heat drift lands on both sides.
#
# "Still" is React Native's reduce motion, which reads transition_animation_scale alone. The keyboard and system
# animations follow the other two scales, so they run the same in both. Setting all three to 0 also stops the
# keyboard's hide animation and overstated the cost (16.4% instead of 12.8%, DEVLOG 2026-12-02). The setting is
# restored on exit. Raw lines go to android/build/nfr3.txt.
ADB="$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe"
export MSYS_NO_PATHCONV=1
PER="${1:-6}"
PER=$(((PER + 1) / 2 * 2)) # even, so each block ends with the torch off
X="${2:-460}"
Y="${3:-2163}"
OUT="android/build/nfr3.txt"
mkdir -p android/build
: > "$OUT"

WAS="$("$ADB" shell settings get global transition_animation_scale | tr -d '\r')"
case "$WAS" in null | "") WAS=1.0 ;; esac
trap '"$ADB" shell settings put global transition_animation_scale "$WAS"' EXIT
still() {
  "$ADB" shell settings put global transition_animation_scale "$1"
  sleep 2
}
block() {
  "$ADB" logcat -c
  for i in $(seq 1 "$PER"); do
    if [ $((i % 2)) -eq 1 ]; then T="'turn%son%sthe%sflashlight'"; else T="'turn%soff%sthe%sflashlight'"; fi
    "$ADB" shell input tap "$X" "$Y"
    sleep 0.6
    "$ADB" shell input text "$T"
    "$ADB" shell input keyevent 66
    sleep 3.5
  done
  sleep 1
  "$ADB" logcat -d -s ReactNativeJS | grep "\[tinyintent\] parse " | sed "s/^.*\[tinyintent\] parse /$1 /" >> "$OUT"
}

"$ADB" shell dumpsys battery | grep temperature
still 1; block on
still 0; block off
still 1; block on
still 0; block off
"$ADB" shell dumpsys battery | grep temperature

NFR3_OUT="$OUT" node <<'EOF'
const fs = require('fs');
const g = { on: [], off: [] };
for (const l of fs.readFileSync(process.env.NFR3_OUT, 'utf8').split('\n').filter(Boolean)) {
  const side = l.slice(0, l.indexOf(' '));
  const j = JSON.parse(l.slice(l.indexOf(' ') + 1));
  if (g[side] && j.timings) g[side].push(j.timings.predicted_per_second);
}
const med = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const on = med(g.on), off = med(g.off);
console.log('decode tok/s, median: animating ' + on.toFixed(2) + ' (n ' + g.on.length + '), still ' + off.toFixed(2) + ' (n ' + g.off.length + ')');
console.log('cost of animating: ' + ((1 - on / off) * 100).toFixed(1) + '% (NFR-3 budget: under 5%)');
EOF
