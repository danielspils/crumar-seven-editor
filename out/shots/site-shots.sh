#!/bin/bash
# The website's three homepage screenshots, taken from the app itself.
#
# Modelled on out/timelapse/render.sh, and it differs from that script in one
# deliberate way — see the next paragraph. Everything else is the same shape:
# the explicit electron binary, an explicit app path, a scratch library per
# run, and no pkill anywhere.
#
# NO SEVEN_NO_DEVICE. render.sh sets it so that fourteen frames all show the
# same connection state and so that twelve launches stay away from an
# instrument Daniel may be playing. These shots want the opposite: the Seven
# ATTACHED, because offline the engine carousel marks itself unverified and
# drops to 58% opacity (`.engine-carousel.is-unverified { opacity: .58 }`),
# which is the app being honest and the wrong thing to put on a homepage. So
# this script is run with the instrument plugged in, and it REFUSES A SHOT
# THAT CAME BACK OFFLINE — see the guard below, which is the whole reason the
# JS returns anything at all.
#
# WHY EVERY RUN CARRIES SEVEN_LIBRARY_DIR, AND WHY A CONNECTED RUN NEEDS IT
# MORE. On 2026-09-08 a probe without it renamed a sound in Daniel's real
# library, and it was caught only because that probe happened to print what it
# had done. A script that can drive the app can save patches. Each shot gets
# its own copy of out/timelapse/libtemplate; nothing here ever points at the
# real library.
#
# NOTHING HERE REACHES THE INSTRUMENT. Measured, not assumed: each shot's JS
# was run with window.sevenAPI.midi's audition/auditionSound/setParam/recall/
# setGlobal/backup wrapped in a recorder, and the recorder stayed empty
# through every step below. The two things that WOULD have sent are avoided on
# purpose — a Seven-tab slot click calls audition.recallOnDevice (app.js:1897),
# so shot 1 uses the boot selection instead (`let deviceSel = { bank: 0,
# preset: 0 }`, app.js:213, which renders slot 1-1 selected and sends nothing);
# and FX1's mode is read from the PATCH rather than set, which is why shot 3
# names a patch that already carries Pedal Wha-Wha.
#
# NOT `pkill -f`. SEVEN_SHOT quits the app itself, and a -f pattern built from
# the repo name also matches the controlling session's own command line.
#
# THE EXPLICIT BINARY AND AN EXPLICIT APP PATH, never `npx electron .`. In
# render.sh that mistake produced ten byte-identical frames and reported a
# clean run.
set -u

REPO="/Users/danielspils/crumar-seven-editor"
OUT="$REPO/out/shots"
SITE="$REPO/../this-seven-goes-to-eleven/docs/assets/img"
LIBTEMPLATE="$REPO/out/timelapse/libtemplate"
ELECTRON="$REPO/node_modules/.bin/electron"

# SIZE, AND WHY IT IS A SCALE RATHER THAN A WINDOW.
#
# The three PNGs on the site are 1720x1030. That is not a window size this app
# can open: SEVEN_WINDOW_WIDTH sets the width (and lowers minWidth with it) but
# THE HEIGHT IS NOT SETTABLE — `height: Math.min(900, work.height)` in
# main.js's createWindow, with no env in front of it (out/timelapse/NOTES.md
# records the same finding). The default window here is 1147x687 content,
# captured at 2x as 2294x1374 — and 1720x1030 is exactly 75% of that, to the
# pixel, in the same aspect. So the August shots were the default window scaled
# down, and this reproduces them the same way: shoot at the window's own size,
# then scale. A scale is not a crop; nothing leaves the frame.
#
# The width is pinned anyway so the capture does not depend on whatever display
# the script runs on, and the scale step refuses anything that is not 2294 wide.
SHOT_W=1147
NATIVE_W=2294
TARGET_W=1720
TARGET_H=1030
THUMB_W=640
THUMB_H=383

mkdir -p "$OUT/frames" "$OUT/lib"

if [ ! -d "$LIBTEMPLATE" ]; then
  echo "no $LIBTEMPLATE — run out/timelapse/render.sh once, it builds it" >&2
  exit 2
fi

# ---------------------------------------------------------------------------
# The states, as JS. SEVEN_SHOT_JS runs in the page once the window has
# settled, and main.js logs its last expression as `[shot-js]`.
#
# EVERY ONE OF THESE RETURNS THE CONNECTION STATE AS ITS LAST EXPRESSION, and
# that is not decoration: a disconnected run still produces a perfectly
# good-looking PNG of the offline state, and that is exactly the failure that
# would reach the website unnoticed. The guard in shoot() reads it back.
#
# READ-ONLY, ALL THREE. They switch the theme through its own button, dismiss
# two things that are in the way, open what needs opening, and nothing else.
# ---------------------------------------------------------------------------

# Shared preamble: wait for the instrument, then clear the two overlays that
# are in front of the app on any real launch — the backup reminder modal
# ("Your last backup was N weeks ago") and the Notes strip. Both are dismissed
# the way a reader would dismiss them, through their own controls.
read -r -d '' PREAMBLE <<'JS'
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const connRow = () => document.getElementById('connection-row');
  const connected = () => !!connRow() && connRow().className.includes('connected');
  for (let i = 0; i < 80; i++) { if (connected()) break; await sleep(250); }
  await sleep(1400);
  const cont = [...document.querySelectorAll('.seven-modal-overlay button')]
    .find((b) => /continue/i.test(b.textContent));
  if (cont) cont.click();
  const strip = document.getElementById('notes-strip-close');
  if (strip) strip.click();
  await sleep(400);
  // A SECTION IS LOOKED UP AGAIN EVERY TIME, NEVER HELD. Clicking .fx-head
  // re-renders the chain, so a reference taken before the click is detached
  // afterwards and reports a zero-size rect — which is how the first attempt
  // at measuring this shot "found" no scroll container at all.
  const fxSection = (title) => [...document.querySelectorAll('.fx-section')]
    .find((s) => { const t = s.querySelector('.fx-title'); return t && t.textContent.trim() === title; });
  const openFx = async (title) => {
    const sec = fxSection(title);
    if (!sec) return false;
    if (sec.classList.contains('collapsed')) sec.querySelector('.fx-head').click();
    await sleep(500);
    return true;
  };
  // THE POINTER IS PART OF THE PICTURE, AND IT IS NOT THE SCRIPT'S TO MOVE.
  // The first run of this script came back with a library row wearing its
  // hover state — "Send to Seven" and a delete bin on an arbitrary patch —
  // because Daniel's pointer happened to be resting over the window. :hover
  // follows the real pointer and no script can clear it, and clearing it by
  // editing the DOM would be faking the shot. So it is REPORTED, and shoot()
  // fails the shot: move the pointer off the window and run it again.
  //
  // ONLY THE THINGS THAT CHANGE UNDER A POINTER COUNT. The first version of
  // this guard failed all three shots because the pointer was resting on the
  // words "Hi-Pass filter" — a parameter label, which has no hover state at
  // all, so the picture was fine. What matters is a row that grows controls,
  // a button that lights, a chevron that moves. The carousel is left out on
  // purpose: a pointer over it opens the stack, which is the state shot 1
  // asks for anyway.
  const hoverInApp = () => {
    const live = document.querySelector(
      '#main .lib-row:hover, #main .patch-row:hover, #main .lib-slot:hover, '
      + '#main button:hover, #main a:hover, #main .fx-head:hover, #main select:hover'
    );
    return live ? (live.className || live.tagName) + ' / ' + live.textContent.trim().slice(0, 24) : null;
  };
  // THE THEME IS SWITCHED THE WAY A PERSON SWITCHES IT, BY CLICKING THE
  // BUTTON. Setting data-theme from outside repaints the app and does nothing
  // else: app.js's applyTheme is what walks [data-theme-set] writing
  // aria-pressed, so the attribute route left the divider's switch reading
  // "dark" over a light-painted app in both of the first light shots — a
  // picture of a state the app was never in, which is the same failure the
  // hover guard exists for. A click goes through applyTheme, which sets the
  // attribute, writes localStorage AND brings both buttons with it. All three
  // shots set the theme this way, the dark one included, so none of them is
  // left to whatever the boot default happened to be.
  //
  // AND THEN IT WAITS OUT THE FADE. applyTheme fades whenever the theme
  // actually changes: a 1s transition on every property, with the class
  // removed at THEME_FADE_MS = 1050 (app.js:13). A shot caught mid-fade is
  // that same bug wearing a third face, and it WILL fade here — localStorage
  // survives between runs, so each run boots in the theme the last one left.
  // RAISING SEVEN_SHOT_DELAY CANNOT FIX IT: that delay runs BEFORE this
  // script does (main.js:1219), and the fade does not start until the click
  // below. Nor is the 400ms main.js waits after this script enough on its
  // own. The wait has to live here, and themeOk is checked by shoot().
  const setTheme = async (want) => {
    const btn = document.querySelector('[data-theme-set="' + want + '"]');
    if (btn) btn.click();
    await sleep(1300);
    const root = document.documentElement;
    const pressed = [...document.querySelectorAll('[data-theme-set]')]
      .map((b) => b.dataset.themeSet + '=' + b.getAttribute('aria-pressed')).join(',');
    const want_pressed = want === 'light' ? 'light=true,dark=false' : 'light=false,dark=true';
    const fading = root.classList.contains('theme-fading');
    return {
      theme: root.dataset.theme,
      pressed,
      fading,
      themeOk: !!btn && root.dataset.theme === want && !fading && pressed === want_pressed
    };
  };
JS

# 1. Dark, the Seven tab, the card stack fanned open.
#
# THE SELECTION IS THE BOOT SELECTION, NOT A CLICK. Clicking a slot recalls it
# on the instrument; the app already opens with 1-1 selected and the detail
# rendered, which is the same picture and sends nothing.
#
# THE STACK OPENS ON :focus-within, NOT ON A CLASS. index.html fans the cards
# out under `.engine-carousel:hover` and `.engine-carousel:focus-within`, and a
# script cannot synthesise :hover — but focusing the carousel's own step button
# is a state a keyboard reaches, so the open stack here is the real one and not
# a DOM edit.
read -r -d '' JS_DARK <<JS
(async () => {
$PREAMBLE
  const th = await setTheme('dark');
  const step = document.querySelector('.engine-carousel .car-step');
  if (step) step.focus();
  await sleep(700);
  return { conn: connRow() ? connRow().className : 'NO ROW', ...th, stack: !!step, hover: hoverInApp() };
})()
JS

# 2. Light, the Patches tab. The tab is found by data-view and NOT by its text
#    — the Seven tab's label is the logo SVG, whose <desc> is long enough to
#    match a text search for almost anything, and a /patches/i search over
#    textContent picks that tab instead.
read -r -d '' JS_LIGHT <<JS
(async () => {
$PREAMBLE
  const th = await setTheme('light');
  const tab = document.querySelector('#top-tabs .top-tab[data-view="patches"]');
  if (tab) tab.click();
  await sleep(1000);
  return { conn: connRow() ? connRow().className : 'NO ROW', ...th, view: !!tab, hover: hoverInApp() };
})()
JS

# 3. Light, a Clavi patch, FX1 open, the pedal tray open.
#
# "Shapes Clav 2" IS CHOSEN BY WHAT IT CONTAINS, not by name: of the library's
# patches it is the one whose FX1 is already Pedal Wha-Wha and ON, which is the
# state the shot is meant to show. Setting FX1 here instead would be a write to
# the instrument and an edit to a patch, and neither belongs in a screenshot
# script — so the patch is the one that already says it.
read -r -d '' JS_CLAVI <<JS
(async () => {
$PREAMBLE
  const th = await setTheme('light');
  const tab = document.querySelector('#top-tabs .top-tab[data-view="patches"]');
  if (tab) tab.click();
  await sleep(900);
  const row = [...document.querySelectorAll('#library .lib-row.lib-patch')]
    .find((r) => /shapes clav 2/i.test(r.textContent));
  if (row) row.click();
  await sleep(1200);
  const fx1 = await openFx('FX1');
  const pedal = await openFx('Expression Pedal');
  await sleep(500);
  // THE FRAME IS CHOSEN, AND THE CHOICE IS ARITHMETIC RATHER THAN TASTE.
  // #detail is the scroller and it is 531px tall against 763px of content.
  // Measured in the running app with both sections open, in content
  // coordinates: the two column headings sit at 29–46, FX1 at 115–307, and
  // the Expression Pedal section at 553–735. That is a 706px span wanted in
  // 531px, and THERE IS NOTHING LEFT TO COLLAPSE — Volume / EQ, FX2, Amp
  // Simulator, Reverb and Synth Pad are already shut, 47px of title bar each,
  // and the window height is not settable (see the size note at the top).
  //
  // So it is the headings OR the pedal tray, and THE HEADINGS WIN (Daniel,
  // 6 Dec 2026, shown both frames). The column is left at its top: the two
  // headings, the patch title and the Clavinet art, the filter tabs and
  // pickup switches, and FX1 whole. THE PEDAL IS STILL IN THE PICTURE —
  // FX1's own note says "The expression pedal is controlling this wha.",
  // which is the 1.5.7 fix speaking in the section the eye is already on.
  // What goes is the tray's longer version of the same sentence, off the
  // bottom edge. Scrolled to the tray instead, the shot lost the headings
  // and the patch title, and read as a scroll position rather than a frame.
  //
  // SCROLLTOP IS SET RATHER THAN LEFT ALONE. The clicks that open FX1 and
  // the tray scroll the column themselves (they left it at 231), so "the top
  // of the column" has to be asked for.
  const detail = document.getElementById('detail');
  const dTop = detail.getBoundingClientRect().top;
  const contentY = (el) => detail.scrollTop + (el.getBoundingClientRect().top - dTop);
  const fx1Top = contentY(fxSection('FX1'));
  detail.scrollTop = 0;
  await sleep(400);
  const framed = { scrollTop: Math.round(detail.scrollTop), fx1Top: Math.round(fx1Top) };
  return { conn: connRow() ? connRow().className : 'NO ROW', ...th, patch: !!row, fx1, pedal, framed, hover: hoverInApp() };
})()
JS

# ---------------------------------------------------------------------------
# shoot <name> <js>
#
# Writes frames/<name>.png at the window's native size, checks the guards, then
# scales to 1720x1030 and writes a 640x383 thumb beside it. A shot that came
# back offline, with the theme half-applied, or with the reader's pointer in
# it is REPORTED AS A FAILURE AND ITS FILE IS NOT KEPT.
# ---------------------------------------------------------------------------
RESULT=()
shoot() {
  local name="$1" js="$2"
  local raw="$OUT/frames/$name-native.png"
  local png="$OUT/frames/$name.png"
  local thumb="$OUT/frames/$name-thumb.jpg"
  local log="$OUT/lib/$name.log"
  local lib
  lib="$(mktemp -d "$OUT/lib/run-XXXXXX")"
  cp -R "$LIBTEMPLATE/." "$lib/" 2>/dev/null

  echo "=== $name ==="
  ( cd "$REPO" && \
    SEVEN_LIBRARY_DIR="$lib" \
    SEVEN_WINDOW_WIDTH="$SHOT_W" \
    SEVEN_SHOT="$raw" \
    SEVEN_SHOT_DELAY=5200 \
    SEVEN_SHOT_JS="$js" \
    "$ELECTRON" "$REPO" ) >"$log" 2>&1

  if [ ! -s "$raw" ]; then
    RESULT+=("$name: NO CAPTURE — see $log"); return 1
  fi

  # THE GUARD. main.js logs the JS's last expression as `[shot-js] {...}`.
  # Anything other than a connected row means the app was shooting its offline
  # state, and the file goes.
  local line
  line="$(grep '\[shot-js\]' "$log" | tail -1)"
  if ! printf '%s' "$line" | grep -q '"conn":"[^"]*connected'; then
    rm -f "$raw"
    RESULT+=("$name: OFFLINE OR NO GUARD LINE — not kept. [shot-js] said: ${line:-nothing}")
    return 1
  fi

  # THE THEME GUARD. themeOk is false unless data-theme is the theme asked
  # for, BOTH divider buttons' aria-pressed agree with it, and the fade is
  # over. The first two light shots went to the site painted light with the
  # switch still reading dark, because the theme had been set by attribute and
  # the switch is written by applyTheme. A picture of a state the app cannot be
  # in is worth less than no picture.
  if ! printf '%s' "$line" | grep -q '"themeOk":true'; then
    rm -f "$raw"
    RESULT+=("$name: THEME NOT CLEANLY APPLIED — not kept. [shot-js] said: ${line:-nothing}")
    return 1
  fi

  # THE POINTER GUARD. A hover inside the app is the reader's mouse, not the
  # app's state, and it put "Send to Seven" and a delete bin on an arbitrary
  # library row in the first run of this script.
  if ! printf '%s' "$line" | grep -q '"hover":null'; then
    rm -f "$raw"
    RESULT+=("$name: POINTER WAS OVER THE APP — not kept. Move the mouse off the window and re-run. $(printf '%s' "$line" | sed 's/.*"hover"://')")
    return 1
  fi

  local w
  w="$(sips -g pixelWidth "$raw" | awk '/pixelWidth/{print $2}')"
  if [ "$w" != "$NATIVE_W" ]; then
    rm -f "$raw"
    RESULT+=("$name: captured ${w}px wide, expected $NATIVE_W — not kept")
    return 1
  fi

  sips -z "$TARGET_H" "$TARGET_W" "$raw" --out "$png" >/dev/null
  sips -s format jpeg -s formatOptions 82 -z "$THUMB_H" "$THUMB_W" "$raw" --out "$thumb" >/dev/null
  rm -f "$raw"
  RESULT+=("$name: ok ($(printf '%s' "$line" | sed 's/.*\[shot-js\] //'))")
}

shoot app-carousel-dark  "$JS_DARK"
shoot app-carousel-light "$JS_LIGHT"
shoot app-clavi          "$JS_CLAVI"

echo "=== results ==="
printf '  %s\n' "${RESULT[@]}"

FAILED=0
for r in "${RESULT[@]}"; do case "$r" in *": ok "*) ;; *) FAILED=1 ;; esac; done
if [ "$FAILED" = 1 ]; then
  echo "NOT COPYING TO THE SITE: at least one shot failed." >&2
  exit 1
fi

# ---- the site ------------------------------------------------------------
# Copied in, NOT committed. The site repo has its own change in flight and the
# two should not be tangled.
for n in app-carousel-dark app-carousel-light app-clavi; do
  cp "$OUT/frames/$n.png" "$SITE/$n.png"
  cp "$OUT/frames/$n-thumb.jpg" "$SITE/$n-thumb.jpg"
done
echo "=== copied to $SITE (left uncommitted on purpose) ==="
ls -la "$SITE"/app-*.png "$SITE"/app-*-thumb.jpg | awk '{print $5, $9}'
