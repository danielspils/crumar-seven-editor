// @env SEVEN_NO_DEVICE=1
//
// THE INSTRUMENT PICTURE SITS IN A SLOT, and the slot does not change size.
//
// The drawings differ wildly in shape — a stacked combo organ against a full
// grand — and the panel used to size itself to whichever it held. Measured at
// the rendered width of 128px, across all nineteen:
//
//     combo.png            512x192   ->  48.0px   <- shortest
//     bechstein_piano.png  363x512   -> 180.5px   <- tallest
//
// A 132.5px spread, all of it landing on whatever sits below — which is how
// Combo Piano pushed the parameter list up into the save button.
//
// MEASURED IN THE RUNNING APP, not read out of the stylesheet: a rule that is
// present but overridden passes a style check and still collides on screen.
// That is not hypothetical here — the first version of this fix WAS overridden,
// by the carousel's own `height: 128px`, and only measuring showed it.
//
// The carousel is a different case and is deliberately left alone: it solved
// this its own way on 2026-08-12, with a fixed box and each instrument fitted
// inside. This covers the PLAIN variant, which a library patch gets.
(async () => {
  await ui.openLibrary();
  await ui.selectTab('patches');
  await ui.sleep(600);
  const row = ui.$('#library .lib-row.lib-patch');
  ui.check(!!row, 'a patch of your own to select');
  if (!row) return;
  ui.click(row.querySelector('.patch-name') || row, 'a patch');
  await ui.sleep(800);

  const art = ui.$('#detail .engine-art');
  ui.check(!!art, 'the detail panel has an instrument slot');
  if (!art) return;
  // WHICHEVER SLOT IS THERE, and since 18 Nov 2026 that is the carousel's.
  //
  // THIS ASSERTED THE PLAIN VARIANT and had to stop, because the plain
  // variant is no longer reachable from here: the stack renders offline now
  // (Daniel's call — he demonstrates the app without a Seven), so a library
  // patch gets `.engine-art.engine-carousel` in both states.
  //
  // A FINDING WHILE CHANGING THIS, reported rather than acted on: with
  // `connected` gone from the condition, renderer.js's plain-variant branch
  // is gated on `canPickSound` alone — and app.js sets that in BOTH
  // selection branches, unconditionally. So that branch is now unreachable,
  // and the `noPickReason` tooltip it carries was ALREADY dead before this
  // change: nothing in src/ ever assigns it. The only live plain path left
  // is soundCarousel's own early return when a library has fewer than two
  // sounds. Left in place; deleting a fallback is a decision, not a tidy-up.
  //
  // SO IT SKIPS, AND SAYS WHICH KIND OF SKIP IT IS. This is a precondition
  // the scenario cannot control — the app no longer produces the thing it
  // measures — and not a result the feature is responsible for, which is the
  // distinction CLAUDE.md requires a skip to state.
  //
  // IT IS NOT POINTED AT THE CAROUSEL'S BOX INSTEAD, which was tried and is
  // wrong: this works by swapping `art.innerHTML` for a bare drawing and
  // re-measuring, and the two variants size their images by different rules
  // (`.engine-carousel .car-face img { height: 100% }` against the plain
  // `height: auto`). Injected into the stack's box the images overflowed —
  // Venice Grand Open 172px into a 128px slot — which measures the mismatch
  // between the two sets of rules, not the guarantee. carousel-stack.js
  // covers the stack's own box: .engine-stage, fixed at 162x134.
  ui.note(`the slot is ${art.className}`);
  if (art.classList.contains('engine-carousel')) {
    ui.note('the PLAIN variant is not reachable here any more — skipping');
    // THE REASON SAID "offline" AND WAS MISREAD IN A DEVICE PASS. It read
    // "the plain instrument slot is no longer rendered offline", which invites
    // exactly the wrong conclusion when the Seven IS attached: that the skip
    // happened because nothing was plugged in. The plain variant is gone in
    // BOTH states — that is the whole point of the stack rendering offline —
    // so the reason should not name one of them. (It also contained the word
    // "instrument", which the suite's old skip test matched; that test is
    // narrowed now, but a reason that only reads correctly next to a
    // particular regex is a reason worth rewriting anyway.)
    //
    // AND THE REASON SAID MORE THAN IT KNEW, which nearly became a recorded
    // finding on 29 Nov 2026. "No longer rendered in either state" was read
    // as settling index.html's open question of 18 Nov — whether the plain
    // variant has any reachable state left. IT DOES NOT SETTLE IT, and
    // `5c31cf6` ("The plain instrument picture is ALIVE — nothing deleted")
    // is the evidence: select a bank slot, select a library patch, delete
    // that patch. The two trash sites null `libSelected` themselves, so
    // `refreshLibrary`'s reset is skipped, `lastTouched` stays 'library'
    // while `currentPatch()` answers from the device selection, and the view
    // falls through both `canPickSound` arms. The plain-variant CSS is still
    // in index.html and the `noPickReason` branch is still in renderer.js.
    //
    // WHY NO SCENARIO FINDS IT: the delete is behind
    // `window.sevenAPI.library.contextMenu()`, a NATIVE Electron menu built
    // in the main process, and a DOM scenario cannot click one. So the state
    // is reachable by a PERSON and not by this suite.
    //
    // "THE SCENARIO CANNOT REACH IT" IS NOT "IT HAS NO REACHABLE STATE."
    // Two different claims, and this project has a rule about exactly that
    // distinction — AN UNDETECTABLE RISK IS NOT A DEMONSTRATED ONE, which is
    // the same error run the other way: when you find you cannot detect
    // something, you have learned about your instruments, not the world. The
    // reason names its own blind spot now, because a skip reason that reads
    // as a finding is how this nearly became one.
    return {
      skipped: 'the stack renders in both states here, so this path cannot '
        + 'reach the plain variant — which is NOT gone: its entry gesture '
        + '(delete the selected patch while a bank slot is selected) is '
        + 'behind a native context menu no DOM scenario can click. See '
        + '5c31cf6.',
    };
  }

  const save = () => ui.$('#save-live-btn');
  const firstParam = () => ui.$('#detail .param');
  const restore = art.innerHTML;

  // ── every shape, in the real slot ───────────────────────────────────────
  const heights = new Set();
  const saveTops = new Set();
  const rowTops = new Set();
  const over = [];
  // Shortest and tallest are the ones that matter; the rest are the spread
  // between them.
  for (const name of ['Combo Piano', 'MKS Synth Piano', 'Clavi Piano',
                      'Vibraphone', 'Tine Piano', 'Reed Piano', 'Venice Grand Open']) {
    art.innerHTML = SevenSoundArt.iconFor(name, false);
    await ui.sleep(150);
    const slot = art.getBoundingClientRect();
    const img = art.querySelector('img, svg');
    const ih = img ? img.getBoundingClientRect().height : 0;
    heights.add(Math.round(slot.height));
    if (save()) saveTops.add(Math.round(save().getBoundingClientRect().top));
    if (firstParam()) rowTops.add(Math.round(firstParam().getBoundingClientRect().top));
    if (ih > slot.height + 1) over.push(`${name} ${Math.round(ih)}>${Math.round(slot.height)}`);
    ui.note(`${name.padEnd(20)} slot ${Math.round(slot.width)}x${Math.round(slot.height)} image ${Math.round(ih)}px`);
  }

  ui.check(heights.size === 1,
    `ONE slot height for every instrument (${[...heights].join(', ')})`);
  // If this fails the SLOT is wrong, not the image — the ratio is the tallest
  // drawing's own, so a taller one being added is what would break it.
  ui.check(over.length === 0,
    `no image exceeds the slot${over.length ? ` — ${over.join(', ')}` : ''}`);
  ui.check(saveTops.size <= 1,
    `THE SAVE BUTTON NEVER MOVES (${[...saveTops].join(', ') || 'not shown'})`);
  ui.check(rowTops.size === 1,
    `nor does the first parameter row (${[...rowTops].join(', ')})`);

  // ── and it survives a narrow panel ──────────────────────────────────────
  //
  // A fixed pixel height would trade one bug for another here. The height is
  // derived from the width by aspect-ratio, so it tracks whatever width the
  // panel gives it instead of overflowing.
  const detail = ui.$('#detail');
  const before = detail.style.cssText;
  for (const w of [420, 320, 260]) {
    detail.style.cssText = `flex: 0 0 ${w}px; width: ${w}px; max-width: ${w}px;`;
    await ui.sleep(200);
    const slot = art.getBoundingClientRect();
    const panel = detail.getBoundingClientRect();
    const img = art.querySelector('img, svg');
    const ih = img ? img.getBoundingClientRect().height : 0;
    ui.note(`panel ${Math.round(panel.width)}px -> slot ${Math.round(slot.width)}x${Math.round(slot.height)} image ${Math.round(ih)}px`);
    ui.check(ih <= slot.height + 1, `at ${w}px the image stays inside the slot`);
    ui.check(slot.right <= panel.right + 1, `and the slot stays inside the panel at ${w}px`);
  }
  detail.style.cssText = before;
  art.innerHTML = restore;
})()
