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

# THE GIF PLAYS AT HALF REAL TIME, ON PURPOSE (Daniel, 6 Dec 2026). Real time
# is 60fps, and at 640px wide the turns read as a flicker rather than as cards
# moving. So the delay is 4cs per frame, which is 25fps — half of the 50 the
# frames are resampled to.
#
# THE RESAMPLE TO 50 IS STILL THE THING THAT MAKES THIS EXPRESSIBLE, and that
# is now its whole justification. A GIF frame delay is an integer number of
# CENTISECONDS, so only rates that divide 100 exist. Real time's 60fps wants
# 1.667cs and half of it wants 3.33cs — neither is a number the format has.
# 50 and its half, 25, are exactly 2cs and 4cs. So the frames are resampled
# from 60 to 50 (one in six dropped, evenly) and then played at half that,
# which lands on 4cs with nothing rounded and no frame shown longer than its
# neighbours.
#
# A SLOWER DELAY IS NOT THE SAME AS A SLOWER RESAMPLE, and the resample is
# what keeps the motion even. Handing all 60 captured frames to a 4cs delay
# would run at 30fps-worth of frames spaced for 25, which is the same clip
# with an uneven stutter in it.
#
# 1cs would not have worked whatever the speed: browsers have long clamped
# delays of 0 and 1 up to 10cs, which plays at 10fps.
GIFFPS=50                              # frames kept, resampled from 60
SLOWDOWN=2                             # Daniel's half speed
PLAYFPS=$((GIFFPS / SLOWDOWN))         # 25
DELAY_CS=$((100 / PLAYFPS))            # 4

# TWO SIZES FROM ONE CAPTURE. The strip's thumb and the lightbox's full image
# are the same shot at the same speed — 1280 is exactly 2x 640, so one scale
# rule serves both and the big one cannot drift into a different crop.
W=640;  H=383     # the thumb it replaces, so the strip does not reflow
WB=1280; HB=766   # exactly 2x, for data-full

# One copy of the real library, made once, never written to — the same
# template the reel and the timelapse share.
LIBTEMPLATE="$REPO/out/timelapse/libtemplate"
REAL_LIB="/Users/danielspils/Library/Application Support/This Seven Goes to Eleven/Library"
if [ ! -d "$LIBTEMPLATE" ]; then
  mkdir -p "$LIBTEMPLATE"; cp -R "$REAL_LIB/." "$LIBTEMPLATE/" 2>/dev/null
fi

# REUSE_FRAMES=1 RE-ENCODES WHAT IS ALREADY ON DISK, and it exists because a
# TIMING OR SIZE CHANGE MUST NOT COST A HARDWARE SESSION. The capture needs the
# instrument, somebody's hands off the panel for a minute, and it auditions
# patches onto real hardware; the encode needs none of that. Halving the
# playback speed and adding a second size were both done this way — same 142
# frames, no re-shoot. It refuses rather than silently shooting if there is
# nothing to reuse.
if [ "${REUSE_FRAMES:-}" = "1" ]; then
  HAVE=$(ls "$DIR"/[0-9]*.png 2>/dev/null | wc -l | tr -d ' ')
  if [ "$HAVE" -lt 10 ]; then
    echo "REUSE_FRAMES=1 but only $HAVE frames in $DIR — nothing to re-encode."
    exit 1
  fi
  echo "=== reusing $HAVE frames in $DIR (no capture, no instrument) ==="
else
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
fi

N=$(ls "$DIR"/[0-9]*.png 2>/dev/null | wc -l | tr -d ' ')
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
MOVED=$(ffmpeg -loglevel error -framerate $PLAYBACK -pattern_type glob -i "$DIR/[0-9]*.png" \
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
#
# AND THE HALF SPEED IS `setpts`, NOT A SECOND `fps`. The frames are chosen by
# `fps=$GIFFPS` and then their timestamps are stretched, so the same 118 frames
# come out with a 4cs delay each. Re-running `fps` at 25, or passing `-r 25`,
# would THROW AWAY every other frame and play the result at the same speed it
# started — half the motion, none of the slowness, and it looks almost right.
#
# A PALETTE PER SIZE. palettegen reads the SCALED stream, so the colours a
# 1280-wide frame needs are not the ones a 640-wide one needs after lanczos
# has blended them. Sharing one palette costs the big encode quality for
# nothing — the two passes are cheap next to the capture.
#
# EVERY GLOB IN THIS FILE IS `[0-9]*.png`, NOT `*.png`, and that is the palette's
# fault. The palettes are written into the frames directory, so a plain `*.png`
# sweeps them up as extra FRAMES — and they are 16x16, which `scale` quietly
# blows up to full size. It never bit while the directory was wiped on every
# run; REUSE_FRAMES means it would have, on the second encode of the second
# size. Named this way nothing but a captured frame can match.
encode() {   # encode <width> <height> <outfile>
  local w="$1" h="$2" out="$3"
  local pal="$DIR/palette-$w.png"
  ffmpeg -loglevel error -y -framerate $PLAYBACK -pattern_type glob -i "$DIR/[0-9]*.png" \
    -vf "fps=$GIFFPS,scale=$w:$h:flags=lanczos,palettegen=stats_mode=diff" "$pal" || return 1
  ffmpeg -loglevel error -y -framerate $PLAYBACK -pattern_type glob -i "$DIR/[0-9]*.png" -i "$pal" \
    -lavfi "fps=$GIFFPS,scale=$w:$h:flags=lanczos,setpts=PTS*$SLOWDOWN[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" \
    -r $PLAYFPS -loop 0 "$out" || return 1
}

# `-r $PLAYFPS` IS NOT A SECOND RESAMPLE AND IT IS NOT OPTIONAL. With setpts
# alone the stream's declared rate still says 50 while its timestamps say 25,
# and the muxer gave the FIRST frame a 1cs delay — measured, 117 frames at 4cs
# and one at 1. That is the delay this file's own comment says browsers clamp
# up to 10cs, so the loop would have held its opening frame for 100ms, once
# every 4.7 seconds, forever. `-r` drops nothing here because the stream is
# already 25fps by then: 118 frames in, 118 out, every one at 4cs.
#
# IT WAS FOUND BY READING THE DELAYS OUT OF THE FILE. The byte size did not
# change — a GIF delay is two bytes whatever it says — so "same size, must be
# the same encode" would have shipped it.

encode $W  $H  "$SITE/app-carousel-dark.gif"      || exit 1
encode $WB $HB "$SITE/app-carousel-dark-full.gif" || exit 1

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
FIRST=$(ls "$DIR"/[0-9]*.png | head -1)
ffmpeg -loglevel error -y -i "$FIRST" \
  -vf "scale=$W:$H:flags=lanczos" -q:v 3 "$SITE/app-carousel-dark-still.jpg"

echo
echo "=== results ==="
G="$SITE/app-carousel-dark.gif"
GB="$SITE/app-carousel-dark-full.gif"
S="$SITE/app-carousel-dark-still.jpg"
# KEPT is the frame count the GIFs actually carry, READ BACK from the file
# rather than computed from N — the fps resample decides it, and an arithmetic
# guess here would be a second opinion about what ffmpeg did.
KEPT=$(ffprobe -v error -count_frames -select_streams v:0 \
  -show_entries stream=nb_read_frames -of default=nw=1:nk=1 "$G")
printf 'frames captured   %s at %sfps (slowmo %s)\n' "$N" "$FPS" "$SLOWMO"
printf 'real-time rate    %sfps\n' "$PLAYBACK"
printf 'frames in the gif %s, resampled to %sfps\n' "$KEPT" "$GIFFPS"
printf 'playback          %sfps, delay %scs per frame (1/%s of real time)\n' \
  "$PLAYFPS" "$DELAY_CS" "$SLOWDOWN"
printf 'duration          %.2fs on screen (%.2fs of real time)\n' \
  "$(echo "$KEPT / $PLAYFPS" | bc -l)" "$(echo "$KEPT / $GIFFPS" | bc -l)"
printf 'thumb  %sx%s     %s bytes  %s\n' "$W" "$H" "$(stat -f%z "$G")" \
  "$(file -b "$G" | cut -c1-40)"
printf 'full   %sx%s    %s bytes\n' "$WB" "$HB" "$(stat -f%z "$GB")"
printf 'still  %sx%s     %s bytes\n' "$W" "$H" "$(stat -f%z "$S")"
