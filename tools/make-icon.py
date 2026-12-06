"""Writes build/icon.svg and build/icon-small.svg.

Nothing here is redrawn. The encoder is #knob-glass out of
assets/seven-panel.svg with its own gradients, lit green by the app's
updateKnobLit() values at hue 120. The wordmark is the cursive Seven of
assets/seven-logo.svg — the instrument's own trademark, the same file the
nav and the boot animation use. The numerals are assets/eleven-inline.svg.
All three are outlines, so neither icon references a font.

THE POINTER IS PART OF THE KNOB, NOT A MARK ON TOP OF IT. #knob-glass has no
pointer — the app shows position with the lit bore — so one is added here by
replacing the skirt circle with a skirt-plus-wedge path: same gradient, same
stroke, same lit-glow filter, one silhouette. Drawing it as a separate
triangle over the skirt looked pasted on, which is what the first dozen
drafts did (Daniel, 2026-12-06).

The wedge aims at the CENTRE of the "11", and that angle is computed from the
two positions rather than chosen — move the numerals and the pointer follows.
On a guitar amp the printed range ends at 10 somewhere near five o'clock, so
a pointer past it is a dial with nowhere left to go. That is the whole joke
and it only works if the geometry is honest.

TWO DRAWINGS, because one does not survive the range. At 32px the lettering
turns to grey noise and at 16px it is gone entirely, leaving something worse
than nothing — so the small drawing throws the words away and gives the whole
tile to the lit knob, which is the one part that still reads at 16px. Both
come from this file, so they cannot drift apart. build/build-icons.py picks
between them at LETTERING_FLOOR.
"""
import math
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def asset(name):
    return open(os.path.join(ROOT, 'assets', name)).read()


panel = asset('seven-panel.svg')


def grab(pattern, text=None, label='seven-panel.svg'):
    m = re.search(pattern, text if text is not None else panel, re.S)
    if not m:
        sys.exit(f'not found in {label}: {pattern}')
    return m.group(0) if m.lastindex is None else m.group(1)


knob = grab(r'<g id="knob-glass">.*?\n    </g>')
kg_body = grab(r'<radialGradient id="kg-body".*?</radialGradient>')
kg_top = grab(r'<radialGradient id="kg-top".*?</radialGradient>')

SEVEN_D = grab(r'<path[^>]*\sd="([^"]+)"', asset('seven-logo.svg'), 'seven-logo.svg')
ELEVEN_D = grab(r'<path[^>]*\sd="([^"]+)"', asset('eleven-inline.svg'), 'eleven-inline.svg')

# Ink boxes, measured by rasterising each path — NOT the viewBox. The logo's
# box stops at y=626 where the feet of "even" sit, while the S's tail paints
# on to y=677 outside it, so using the viewBox here would hang the drawing 50
# units too high. eleven-inline.svg is already cropped to its ink.
SEVEN_INK = (9.0, 9.0, 1976.0, 677.0)
ELEVEN_INK = (0.0, 0.0, 1000.0, 1078.3)

# app.js updateKnobLit(): hue = 120 * (1 - value/max), so 120 is a knob at
# rest — lit green. These are its eight custom properties, unaltered.
c = lambda l, a: f'hsla(120, 90%, {l}%, {a})'
LIT = {
    '--k-glow-fill': c(55, 0.30), '--k-bore-fill': c(72, 1),
    '--k-bore-stroke': c(55, 1), '--k-top-stroke': c(70, 0.65),
    '--k-mid-stroke': c(65, 0.35), '--k-skirt-stroke': c(65, 0.55),
    '--k-rib-stroke': c(70, 0.4), '--k-shadow': c(55, 0.45),
}
LIT_CSS = ' '.join(f'{k}: {v};' for k, v in LIT.items())

SIZE = 1024
KNOB_R = 36.0        # panel units: the skirt's radius inside #knob-glass
RIB_TIP = 35.10      # panel units: how far the longest rib reaches
BG = '#2D332F'       # flat, and greener than the old grey, to bed the knob
LOGO = '#E0A23C'     # index.html's --logo: the lettering, and its halo

# Geometry, in canvas units, measured off Daniel's mock-up (2026-12-06).
SEVEN_X, SEVEN_Y, SEVEN_W = 36.9, 38.8, 950.4
KNOB_CX, KNOB_CY, KNOB_RPX = 517.1, 590.6, 185.3
ELEVEN_X, ELEVEN_W = 641.6, 176.0
ELEVEN_CY = 877.2
POINTER_TIP = 230.0  # canvas units from the knob's centre to the wedge's point
POINTER_HALF = 16.0  # degrees either side of the aim


def place(ink, target_w, x, y):
    """Put a path's ink box at (x, y) with the given width."""
    x1, y1, x2, y2 = ink
    s = target_w / (x2 - x1)
    return f'translate({x - x1 * s:.2f} {y - y1 * s:.2f}) scale({s:.5f})'


def polar(r, deg):
    """deg: 0 is up, positive is clockwise — the way a knob is read."""
    a = math.radians(deg - 90)
    return r * math.cos(a), r * math.sin(a)


def silhouette(deg, tip, r):
    """The skirt, opened at `deg` into a wedge reaching `tip`. Panel units."""
    ax, ay = polar(r, deg + POINTER_HALF)
    bx, by = polar(r, deg - POINTER_HALF)
    tx, ty = polar(tip, deg)
    return (f'M {ax:.2f} {ay:.2f} A {r:.2f} {r:.2f} 0 1 1 {bx:.2f} {by:.2f} '
            f'L {tx:.2f} {ty:.2f} Z')


def pointed_knob(deg, tip):
    """#knob-glass with the pointer cut into its skirt and the ribs it eats
    taken out, so no rib pokes through the wedge."""
    skirt = (f'<path class="k-skirt" d="{silhouette(deg, tip, KNOB_R)}" '
             f'style="fill: url(#kg-body); stroke: var(--k-skirt-stroke); '
             f'stroke-width: 1.4; stroke-linejoin: round"/>')
    out = re.sub(r'<circle class="k-skirt"[^/]*/>', skirt, knob, count=1)
    if out == knob:
        sys.exit('the k-skirt circle moved: the pointer has nothing to cut into')

    lo, hi = (deg - POINTER_HALF) % 360, (deg + POINTER_HALF) % 360

    def keep(m):
        x1, y1 = float(m.group(1)), float(m.group(2))
        a = (math.degrees(math.atan2(y1, x1)) + 90) % 360
        eaten = (lo <= a <= hi) if lo < hi else (a >= lo or a <= hi)
        return '' if eaten else m.group(0)

    return re.sub(r'<line x1="(-?[\d.]+)" y1="(-?[\d.]+)" '
                  r'x2="-?[\d.]+" y2="-?[\d.]+"/>', keep, out)


def defs(ks):
    return f'''    {kg_body}
    {kg_top}
    <radialGradient id="lamp" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="hsl(120, 90%, 55%)" stop-opacity="0.30"/>
      <stop offset="0.55" stop-color="hsl(120, 90%, 50%)" stop-opacity="0.10"/>
      <stop offset="1" stop-color="hsl(120, 90%, 45%)" stop-opacity="0"/>
    </radialGradient>
    <!-- The app's own lit-knob shadow, at 6px against a 72px knob, kept in
         proportion here. NO DOUBLE HYPHENS IN THIS COMMENT, and none in any
         other: the custom property it refers to cannot be named here, because
         a double hyphen inside an XML comment is illegal and the whole file
         is then rejected by anything parsing it strictly. Rendering the SVG
         inside a page hid it (HTML parsing is lenient); drawing it through an
         Image, which is how the icons are rasterised, failed with nothing but
         "svg failed to decode". -->
    <filter id="litglow" x="-60%" y="-60%" width="220%" height="220%">
      <feDropShadow dx="0" dy="0" stdDeviation="{6 * ks / 6:.1f}"
                    flood-color="hsl(120, 90%, 55%)" flood-opacity="0.45"/>
    </filter>
    <!-- The lettering BLOOMS, because the sign is lit: the boot sequence's
         own two rungs, 0 0 7px at 50% over 0 0 20px at 26%, in canvas units.
         Flat amber read as paint on a box; the halo is what makes it a sign
         (Daniel, 2026-12-06). It is the only thing in either drawing that is
         not taken from the panel, and it is taken from the boot keyframes. -->
    <filter id="bloom" x="-40%" y="-40%" width="180%" height="180%">
      <feDropShadow dx="0" dy="0" stdDeviation="7" flood-color="{LOGO}"
                    flood-opacity="0.45" result="near"/>
      <feDropShadow dx="0" dy="0" stdDeviation="20" flood-color="{LOGO}"
                    flood-opacity="0.22"/>
    </filter>
    <clipPath id="body"><rect width="{SIZE}" height="{SIZE}" rx="180"/></clipPath>'''


def knob_stack(cx, cy, rpx, deg, tip_px):
    """Lamp, panel, knob — in that order, which is the order that matters.

    Every layer of #knob-glass is translucent: on the instrument it sits on
    #2b2b2d, and that darkness showing through is what makes it read as metal.
    Over the lamp alone the whole knob turns into a flat green disc. The
    backing is the pointer's silhouette too, so the wedge gets the same bed as
    the skirt instead of floating over bare lamp.
    """
    ks = rpx / KNOB_R
    tip = tip_px / ks
    return f'''    <circle cx="{cx:.0f}" cy="{cy:.0f}" r="{rpx * 1.7:.0f}" fill="url(#lamp)"/>
    <g transform="translate({cx:.1f} {cy:.1f}) scale({ks:.4f})">
      <path d="{silhouette(deg, tip, KNOB_R * 1.01)}" fill="#2b2b2d"/>
    </g>
    <g transform="translate({cx:.1f} {cy:.1f}) scale({ks:.4f})" filter="url(#litglow)">
      {pointed_knob(deg, tip)}
    </g>'''


def aim(cx, cy, tx, ty):
    """The angle from the knob's centre to a point, in knob degrees."""
    return 90 + math.degrees(math.atan2(ty - cy, tx - cx))


def full():
    """The drawing for 128px and up."""
    eleven_h = ELEVEN_W * (ELEVEN_INK[3] / ELEVEN_INK[2])
    eleven_y = ELEVEN_CY - eleven_h / 2
    deg = aim(KNOB_CX, KNOB_CY, ELEVEN_X + ELEVEN_W / 2, ELEVEN_CY)

    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{SIZE}" height="{SIZE}"
     viewBox="0 0 {SIZE} {SIZE}" style="{LIT_CSS}">
  <title>This Seven Goes to Eleven</title>
  <defs>
{defs(KNOB_RPX / KNOB_R)}
  </defs>
  <g clip-path="url(#body)">
    <rect width="{SIZE}" height="{SIZE}" fill="{BG}"/>
{knob_stack(KNOB_CX, KNOB_CY, KNOB_RPX, deg, POINTER_TIP)}
    <!-- The instrument's own cursive mark, from assets/seven-logo.svg. -->
    <path transform="{place(SEVEN_INK, SEVEN_W, SEVEN_X, SEVEN_Y)}"
          fill="#E0A23C" d="{SEVEN_D}"/>
    <!-- The numerals the pointer is aimed at, from assets/eleven-inline.svg. -->
    <path transform="{place(ELEVEN_INK, ELEVEN_W, ELEVEN_X, eleven_y)}"
          fill="#E0A23C" d="{ELEVEN_D}"/>
  </g>
</svg>
'''


def small():
    """The drawing for 64px and below: the knob, and nothing to lose.

    This is also the website's favicon. The pointer stays — it is the one bit
    of asymmetry that keeps a 16px disc from reading as a full stop.
    """
    rpx = 360.0
    cx = cy = SIZE / 2
    deg = 143.4   # the full drawing's aim, kept so the two agree
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{SIZE}" height="{SIZE}"
     viewBox="0 0 {SIZE} {SIZE}" style="{LIT_CSS}">
  <title>This Seven Goes to Eleven</title>
  <defs>
{defs(rpx / KNOB_R)}
  </defs>
  <g clip-path="url(#body)">
    <rect width="{SIZE}" height="{SIZE}" fill="{BG}"/>
{knob_stack(cx, cy, rpx, deg, rpx * (POINTER_TIP / KNOB_RPX))}
  </g>
</svg>
'''


for name, body in (('icon.svg', full()), ('icon-small.svg', small())):
    path = os.path.join(ROOT, 'build', name)
    open(path, 'w').write(body)
    print(f'build/{name}  {len(body)} bytes')
