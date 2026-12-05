// @env SEVEN_NO_DEVICE=1
//
// SAVE PATCH KEEPS A BOX TO PRESS AT EVERY PANE WIDTH — item 18, fixed
// 29 Nov 2026.
//
// THE BUG: at a 520px pane the engine column fell to 147px, `.engine-head-text`
// sized its tracks `0px 250px`, and `.save-slot` — which lives in track 1 —
// went to 0 wide. It carries `overflow: hidden`, so an 86px "Save patch" label
// was clipped out of existence rather than overflowing visibly. Measured:
// `clientWidth 0, scrollWidth 86`, and `elementFromPoint` at the button's own
// centre answered `div.engine-stage`. So the only control that keeps work was
// not merely hard to see, it was unreachable, and nothing looked broken.
//
// THIS SCENARIO EXISTS BECAUSE OF WHERE THE HOLE WAS, which is the most
// reusable thing in item 18's entry: four scenarios narrowed the pane and all
// four looked at the PICTURE or the FX head; two scenarios measured Save patch
// and both only ever saw it at 747px. "A region is covered at one width and a
// width is covered for one region, and the intersection is nobody's." So this
// one squeezes the pane AND looks at the engine column's TEXT side. It is not
// only a regression test for the fix — it is that intersection being watched.
//
// IT ASSERTS AT BOTH WIDTHS ON PURPOSE. A 520px-only test would pass if
// somebody "fixed" it by shrinking the default pane's picture, and 160px at
// the default is a measured decision of Daniel's (`c1b6e3d`, `62ec64e`) that
// this change was required to leave alone.
//
// NEEDS NO INSTRUMENT: this is layout. It runs offline so it cannot be one of
// the scenarios that only gets exercised on a device pass.
(async () => {
  const px = (n) => Math.round(n * 10) / 10;

  await ui.openLibrary();
  await ui.sleep(400);

  // The engine block is only drawn for a selected patch.
  const row = ui.$$('#patch-list .patch-row')[0];
  if (!ui.check(!!row, 'a patch is in the list to select')) return;
  row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await ui.sleep(700);

  // THE BUTTON IS FOUND THROUGH .save-slot, not by its label. The label is
  // user-facing copy and has moved before; the slot is the grid cell whose
  // width is the thing under test.
  const parts = () => {
    const slot = ui.$('.save-slot');
    return {
      slot,
      btn: slot && (slot.querySelector('.save-actions button') || slot.querySelector('button')),
      art: ui.$('.engine-stage .engine-carousel') || ui.$('.engine-stage .engine-art'),
      text: ui.$('.engine-head-text'),
    };
  };

  const assertReachable = (label) => {
    const { slot, btn, text } = parts();
    if (!ui.check(!!slot && !!btn, `${label}: Save patch is in the engine column`)) return;

    ui.note(`${label}: tracks ${getComputedStyle(text).gridTemplateColumns}`);
    ui.note(`${label}: .save-slot ${px(slot.getBoundingClientRect().width)}px `
      + `(client ${slot.clientWidth}, scroll ${slot.scrollWidth})`);

    // 1. THE CELL HAS A WIDTH. This is the assertion the bug failed.
    ui.check(slot.clientWidth > 0,
      `${label}: .save-slot has a non-zero width (${slot.clientWidth}px)`);

    // 2. AND IT IS NOT CLIPPING. Non-zero is not enough — a 20px cell holding
    //    an 86px label is still a hidden control, and `overflow: hidden` means
    //    it hides silently. scrollWidth is how that is visible at all.
    ui.check(slot.scrollWidth <= slot.clientWidth + 1,
      `${label}: and does not clip its label `
      + `(scroll ${slot.scrollWidth} vs client ${slot.clientWidth})`);

    // 3. AND A PRESS LANDS ON IT. The half a box measurement cannot answer:
    //    the picture draws from a neighbouring track with `overflow: visible`,
    //    so it can paint over a cell that measures correctly. Asked of the
    //    real compositor rather than reasoned about — the same idea as
    //    carousel-stack's press test, pointed at Save patch.
    const bb = btn.getBoundingClientRect();
    if (ui.check(bb.width > 0, `${label}: the button itself has a box (${px(bb.width)}px)`)) {
      const hit = document.elementFromPoint(bb.left + bb.width / 2, bb.top + bb.height / 2);
      const where = hit ? `${hit.tagName.toLowerCase()}.${String(hit.className || '').split(' ')[0]}` : 'nothing';
      ui.note(`${label}: a press at its centre lands on ${where}`);
      ui.check(!!hit && !!hit.closest && !!hit.closest('.save-slot'),
        `${label}: a press at its centre reaches Save patch, not the picture (${where})`);
    }
  };

  // ── THE DEFAULT PANE: NOTHING MAY HAVE MOVED ────────────────────────────
  assertReachable('default');
  // AND THE CHEVRONS ARE THEIR FULL SIZE HERE, which is the half of the
  // collapse that proves it is inert at normal widths. A `max-width: 100%`
  // that bound at the default would have shrunk a control nobody asked to
  // shrink, and it would look like a rendering glitch rather than a rule.
  for (const [i, ch] of ui.$$('.engine-stage .car-step').entries()) {
    const cb = ch.getBoundingClientRect();
    ui.note(`default: chevron ${i + 1} ${px(cb.width)}x${px(cb.height)}`);
    ui.check(cb.width >= 19 && cb.height >= 19,
      `default: chevron ${i + 1} is still its full 20px (${px(cb.width)}x${px(cb.height)})`);
  }
  const { art: artDefault } = parts();
  const defaultBox = artDefault && artDefault.getBoundingClientRect();
  if (ui.check(!!defaultBox, 'the picture is on screen at the default pane')) {
    ui.note(`default: picture ${px(defaultBox.width)}x${px(defaultBox.height)}`);
    // 160px IS A MEASURED DECISION AND THE CONDITION ON THIS FIX. Asserted
    // here rather than left to picture-box-headroom.js, because the fix that
    // saves the button is a change to the TRACKS this picture sits in — the
    // two cannot be checked in separate files without one of them going stale.
    ui.check(Math.abs(defaultBox.width - 160) < 1.5,
      `default: the picture is still 160px wide (${px(defaultBox.width)})`);
    // SQUARE, which is what keeps every drawing growing by the same factor.
    // It used to be two literals that happened to agree; the width is now a
    // maximum, so the square is an aspect-ratio and this is what proves it
    // followed.
    ui.check(Math.abs(defaultBox.width - defaultBox.height) < 1.5,
      `default: and still square (${px(defaultBox.width)}x${px(defaultBox.height)})`);
  }

  // ── SQUEEZED: THE PICTURE YIELDS, THE BUTTON DOES NOT ───────────────────
  const restore = await ui.squeeze(ui.$('#detail'), 520, { what: 'the detail pane' });
  assertReachable('at 520px');

  // NO ARROWS IN AN EMPTY FRAME (29 Nov 2026). Below ~545px the picture
  // reaches 0x0; the chevrons used to stay 20px at -24px of a zero-width box,
  // which reads as a control floating in nothing. They now collapse with the
  // picture through `max-width: 100%` against it — see .car-step in
  // index.html, and note the threshold is DERIVED rather than restated, which
  // is why there is no width number in this block either.
  //
  // ASSERTED TWO WAYS, because a zero-size element is still in the DOM and a
  // box measurement alone would not catch one that is merely small: no
  // chevron may have a drawable box, AND no press anywhere along the picture's
  // own band may land on one.
  const chevrons = ui.$$('.engine-stage .car-step');
  ui.note(`at 520px: ${chevrons.length} chevron(s) in the DOM`);
  for (const [i, ch] of chevrons.entries()) {
    const cb = ch.getBoundingClientRect();
    ui.check(cb.width < 1 && cb.height < 1,
      `at 520px: chevron ${i + 1} has no drawable box (${px(cb.width)}x${px(cb.height)})`);
  }
  if (chevrons.length) {
    const hits = chevrons.filter((ch) => {
      const cb = ch.getBoundingClientRect();
      if (cb.width < 1 || cb.height < 1) return false;
      const hit = document.elementFromPoint(cb.left + cb.width / 2, cb.top + cb.height / 2);
      return !!hit && !!hit.closest && !!hit.closest('.car-step');
    });
    ui.check(hits.length === 0,
      `at 520px: no chevron is hit-testable (${hits.length} answered a press)`);
  }

  const { art: artNarrow } = parts();
  if (artNarrow) {
    const nb = artNarrow.getBoundingClientRect();
    ui.note(`at 520px: picture ${px(nb.width)}x${px(nb.height)}`);
    // THE DIRECTION OF THE TRADE, asserted so it cannot quietly reverse:
    // whatever the picture ends up at, it must have given way rather than
    // held its size at the button's expense (Daniel, 29 Nov 2026 — "a control
    // that disappears is worse than a smaller instrument").
    ui.check(nb.width < 160,
      `at 520px: the picture gave way rather than holding 160 (${px(nb.width)}px)`);
    // AND IT STAYS SQUARE WHILE YIELDING. A fixed height with a yielding
    // width would make it 120x160 and nothing measuring the default would
    // ever notice.
    ui.check(Math.abs(nb.width - nb.height) < 1.5,
      `at 520px: and is still square (${px(nb.width)}x${px(nb.height)})`);
  }

  await restore();

  // ── AND BACK, because a restored pane that stays broken is its own bug ──
  assertReachable('restored');
})()
