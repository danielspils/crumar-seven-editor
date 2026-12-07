#!/bin/bash
# The homepage's carousel screenshot, as a looping GIF.
#
# SAME SHOT SCRIPT AS THE REEL. shots/d-carousel.js drives this and its
# reasoning — hover to open the stack, then three turns forward and two back
# because the two directions are not mirrors — is unchanged. There is one
# driving script for the card stack and this is its second caller, not a copy.
#
# WHAT DIFFERS FROM reel.sh, and it is one variable: NO SEVEN_NO_DEVICE. The
# reel is shot offline on purpose, where the stack marks itself unverified and
# fades, which is the app being honest about an instrument it cannot see. That
# is right for a reel and wrong for a page selling the app, so this runs
# CONNECTED and the cards render as installed. The comment in d-carousel.js
# about the offline fade is scoped to reel.sh and says so.
#
# SEVEN_LIBRARY_DIR STILL GETS ITS OWN COPY, and a connected instrument makes
# that matter more rather than less: a driving script can save patches, and
# here it is also auditioning them onto real hardware. main.js refuses to run
# the rig without it (the 2026-09-08 rule).
#
# WHAT THIS DOES TO THE INSTRUMENT: selecting a patch auditions it, so a sound
# and 110 parameters go to the EDIT BUFFER and the Seven plays them. Nothing
# is stored — that needs the three-second panel hold — and the chevrons only
# turn the stack, so no 0x46 sound change is sent. A preset recall restores it.
set -u

REPO="/Users/danielspils/crumar-seven-editor"
SITE="/Users/danielspils/this-seven-goes-to-eleven/docs/assets/img"
OUT="$REPO/out/reel"
NAME="homepage-carousel"
DIR="$OUT/frames/$NAME"
LIB="$OUT/lib/$NAME"

FPS=15          # capture rate
SLOWMO=4        # how much the app's own motion is slowed while capturing
PLAYBACK=$((FPS * SLOWMO))   # 60 — the rate that undoes the slow motion

# THE GIF RUNS AT 50, NOT 60, AND THAT IS A FORMAT LIMIT RATHER THAN A CHOICE.
# A GIF frame delay is an integer number of CENTISECONDS. Real time here is
# 60fps, and 100/60 = 1.667cs, which the format cannot express. The neighbours
# are 2cs (50fps) and 1cs (100fps), and 1 is not usable: browsers have long
# clamped delays of 0 and 1 up to 10cs, which would play this at 10fps.
#
# So 2cs, and the frames are RESAMPLED from 60 to 50 rather than simply handed
# over at the slower delay. That distinction is the whole point: resampling
# drops one frame in six and keeps real time honest, so a 0.3s transition
# takes 0.3s on screen. Handing all 60 frames to a 2cs delay would instead
# stretch the clip by 60/50 — every transition 20% slow, the crawl this rig
# exists to avoid, and invisible unless somebody times it.
GIFFPS=50
DELAY_CS=$((100 / GIFFPS))

W=640; H=383    # the thumb it replaces, so the strip does not reflow

# One copy of the real library, made once, never written to — the same
# template the reel and the timelapse share.
LIBTEMPLATE="$REPO/out/timelapse/libtemplate"
REAL_LIB="/Users/danielspils/Library/Application Support/This Seven Goes to Eleven/Library"
if [ ! -d "$LIBTEMPLATE" ]; then
  mkdir -p "$LIBTEMPLATE"; cp -R "$REAL_LIB/." "$LIBTEMPLATE/" 2>/dev/null
fi

rm -rf "$DIR" "$LIB"; mkdir -p "$DIR" "$LIB"
cp -R "$LIBTEMPLATE/." "$LIB/" 2>/dev/null

echo "=== shooting $NAME (CONNECTED) ==="
( cd "$REPO" && \
  SEVEN_LIBRARY_DIR="$LIB" \
  SEVEN_REEL="$DIR" \
  SEVEN_REEL_JS="$OUT/shots/d-carousel.js" \
  SEVEN_REEL_FPS=$FPS \
  SEVEN_REEL_SLOWMO=$SLOWMO \
  SEVEN_REEL_ARM=1 \
  "$REPO/node_modules/.bin/electron" "$REPO" ) 2>&1 | grep -E '^\[reel'

N=$(ls "$DIR"/*.png 2>/dev/null | wc -l | tr -d ' ')
echo "  frames on disk: $N"
if [ "$N" -lt 10 ]; then
  echo "  REFUSING to build a GIF from $N frames — the shot did not run."
  exit 1
fi

# ---- DOES IT MOVE? ---------------------------------------------------------
#
# A FRAME COUNT IS NOT MOTION, and that distinction cost the first run of this
# script. It captured 141 frames, skipped none, reported `reduced false` and
# returned a tidy answer — and every frame was identical, because a connected-
# only dialog ("Your last backup was 3 weeks ago") was covering the app and
# the turns clicked into it. Everything that was being checked said the shot
# had worked. So this asks the only question that matters: tblend the frames
# against each other and read the average luma of the DIFFERENCE. A still clip
# scores zero and gets refused rather than published.
#
# `file=-` IS LOAD-BEARING AND THE REASON IS A TRAP WORTH KNOWING. metadata's
# print writes through ffmpeg's LOG at INFO level, so with `-loglevel error`
# it prints nothing at all — and `awk` over nothing yields an empty maximum,
# which this would then read as "no movement" and refuse EVERY run, including
# good ones. The first version did exactly that and blamed the shot: the
# stack had turned, the return value said `turned: true`, and the guard still
# said 0.000. `file=-` sends the values to stdout regardless of log level.
# A check that cannot report a pass is not a check.
MOVED=$(ffmpeg -loglevel error -framerate $PLAYBACK -pattern_type glob -i "$DIR/*.png" \
  -vf "tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-" \
  -f null - 2>/dev/null | awk -F'=' '/YAVG/{if ($2+0 > m) m = $2+0} END{printf "%.3f", m+0}')
echo "  peak frame-to-frame difference: $MOVED"
if awk "BEGIN{exit !($MOVED < 0.05)}"; then
  echo "  REFUSING: nothing moves. The frames are identical, so this would be"
  echo "  a 2-second GIF of a still picture. Look at $DIR/0001.png — the usual"
  echo "  cause is a dialog over the app that the offline reel never meets."
  exit 1
fi

# ---- the GIF ---------------------------------------------------------------
#
# TWO PASSES, because one global palette for a clip whose pixels barely move
# wastes most of its 256 colours on the frame that happens to be sampled.
# stats_mode=diff weights the palette towards what actually CHANGES, and
# diff_mode=rectangle makes paletteuse rewrite only the moving rectangle of
# each frame — on a UI that is one small stack of cards over a static pane,
# that is the difference between a few MB and tens of them.
PALETTE="$DIR/palette.png"
ffmpeg -loglevel error -y -framerate $PLAYBACK -pattern_type glob -i "$DIR/*.png" \
  -vf "fps=$GIFFPS,scale=$W:$H:flags=lanczos,palettegen=stats_mode=diff" "$PALETTE"

ffmpeg -loglevel error -y -framerate $PLAYBACK -pattern_type glob -i "$DIR/*.png" -i "$PALETTE" \
  -lavfi "fps=$GIFFPS,scale=$W:$H:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" \
  -loop 0 "$SITE/app-carousel-dark.gif"

# ---- the still, for prefers-reduced-motion ---------------------------------
#
# THE GIF'S OWN FIRST FRAME, not the existing thumb. A <picture> serves this
# instead of the GIF when the reader has asked for less motion, and the two
# should be the same picture — the old thumb was shot OFFLINE, so it carries
# the unverified fade and would land a visibly different image in front of
# exactly the readers who did not ask for a surprise.
#
# ONE FILE IN, not the glob with -frames:v 1. Both produce the same JPEG, but
# stopping a globbed sequence after its first frame makes ffmpeg close the
# input mid-read and print "Internal bug, should not have happened" — a scary
# line in the middle of a run that is working perfectly, which is how a clean
# build gets investigated for an hour.
FIRST=$(ls "$DIR"/*.png | head -1)
ffmpeg -loglevel error -y -i "$FIRST" \
  -vf "scale=$W:$H:flags=lanczos" -q:v 3 "$SITE/app-carousel-dark-still.jpg"

echo
echo "=== results ==="
G="$SITE/app-carousel-dark.gif"
S="$SITE/app-carousel-dark-still.jpg"
printf 'frames captured   %s at %sfps (slowmo %s)\n' "$N" "$FPS" "$SLOWMO"
printf 'real-time rate    %sfps\n' "$PLAYBACK"
printf 'gif rate          %sfps, delay %scs per frame\n' "$GIFFPS" "$DELAY_CS"
printf 'gif duration      %.2fs\n' "$(echo "$N / $PLAYBACK" | bc -l)"
printf 'gif               %s bytes  %s\n' "$(stat -f%z "$G")" "$(file -b "$G" | cut -c1-40)"
printf 'still             %s bytes\n' "$(stat -f%z "$S")"
