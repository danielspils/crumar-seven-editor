// LEAVING A CHANGED PATCH ASKS FIRST. Leaving an unchanged one still does not.
//
// The old contract was simpler and is gone: navigating away discarded, always,
// with no prompt and no rescue (Daniel's call, 2026-08-12, replacing a
// save-first dialog — "a prompt between you and the next patch taxes the
// common case to protect the rare one"). That decision deferred a warning
// "until it bites".
//
// IT BIT. Daniel lost two patches on 13 Nov 2026, walking out of a patch
// looking for a save control while the edits he was looking for went with the
// click. So the rare case is no longer rare enough, and the dialog is back —
// but only where it is earned (docs/save-what-you-hear.md §5).
//
// Both halves are on trial here, and the second one is the one that keeps the
// 2026-08-12 reasoning alive: browsing must still be untolled.
//
// What the app owed in exchange it still owes: discard means the library is
// left exactly as it was, and the instrument plays what you are now looking at
// rather than the sound you were trying out.
(async () => {
  if (!(await ui.requireDevice())) return { skipped: 'no instrument attached' };

  // ── UNCHANGED: nothing stands in the way ────────────────────────────────
  //
  // FIRST, deliberately. Asserted before anything has been edited, so a quiet
  // pass here cannot be the leftovers of a dialog that was dismissed earlier.
  await ui.selectBankPreset(0);
  await ui.sleep(700);
  ui.$$('#patch-list .patch-row')[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await ui.sleep(900);
  ui.check(!ui.$('.seven-modal'),
    'with nothing changed, browsing is untolled — no dialog at all');

  // ── CHANGED: it asks ────────────────────────────────────────────────────
  await ui.selectBankPreset(0);
  if (!(await ui.enterAudition())) return;

  const row = ui.$('.param.is-live[data-max="127"]');
  if (!ui.check(!!row, 'a continuous parameter is live')) return;
  const key = row.dataset.key;
  const before = Number(ui.$(`.param[data-key="${key}"] .param-value`).textContent);
  const bar = row.querySelector('.param-bar');
  const r = bar.getBoundingClientRect();
  bar.dispatchEvent(new PointerEvent('pointerdown', {
    bubbles: true, cancelable: true, clientX: r.left + r.width * 0.75, clientY: r.top + r.height / 2,
  }));
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  // The save controls waking up is what "unsaved" looks like now — the dot
  // was removed once loading a sound counted as an edit too (2026-08-13).
  if (!(await ui.waitFor(() => !!ui.$('.audition-bar.is-live'), { what: 'an unsaved change' }))) return;
  const edited = Number(ui.$(`.param[data-key="${key}"] .param-value`).textContent);
  ui.check(edited !== before, `the parameter moved (${before} → ${edited})`);

  // Switch patches. NOW something stands in the way.
  ui.$$('#patch-list .patch-row')[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
  if (!(await ui.waitFor(() => !!ui.$('.seven-modal'), { what: 'the save dialog' }))) return;
  const dialog = ui.$('.seven-modal');
  const title = dialog.querySelector('.seven-modal-title').textContent.trim();
  ui.note(`it asks: "${title}"`);
  ui.check(title === 'You have unsaved changes',
    `the dialog names what is at stake (${title})`);

  // WHICH ROWS BELONG HERE DEPENDS ON THE BANK, so the bank is read from the
  // app rather than assumed. This used to assert a flat `rows.length === 2`,
  // and on the first hardware run it passed while the dialog offered
  // "Overwrite Bank 1 · Preset 1" — a destination the Seven refuses outright
  // (owner-confirmed 2026-08-13). So the count was DEFENDING that bug: fixing
  // save-plan.js turned this scenario red, which is the shape CLAUDE.md warns
  // about under "a test that asserts the buggy behaviour DEFENDS it".
  //
  // Stated as the rule instead: the Seven is a destination from every bank
  // except the locked one. Whichever bank this instrument happens to be on,
  // one of the two branches below is exercised.
  const activeTab = ui.$('#bank-tabs .bank-tab.active');
  const bankName = activeTab
    ? (activeTab.querySelector('.bank-tab-label') || activeTab).textContent.trim()
    : '(unknown)';
  const onBank1 = /\b1\b/.test(bankName);
  const rows = [...dialog.querySelectorAll('.sv-row')];
  ui.note(`on ${bankName} — rows offered: `
    + rows.map((x) => x.querySelector('.sv-row-t').textContent).join(' · '));

  const holdRow = rows.find((x) => /^Overwrite /.test(x.querySelector('.sv-row-t').textContent));
  if (onBank1) {
    // BANK 1 CANNOT BE STORED TO, so offering it would send the player to hold
    // a button for three seconds while the instrument declined — in the one
    // feature built because that loss happened twice.
    ui.check(!holdRow,
      'Bank 1 is locked, so the Seven is NOT offered as a destination');
    // NARROWED 16 Nov 2026. This used to forbid the words "Bank 1" anywhere
    // in the dialog, which was a proxy for "it is not offered as a
    // destination" — and the line above already checks that properly, by
    // looking for the row. The proxy became wrong the moment the dialog
    // started EXPLAINING why the row is missing: the note in the Seven row's
    // place names Bank 1 on purpose, because a player who saw only "Save to
    // computer" was not told where the Seven had gone.
    //
    // So it asks the real question instead: no OVERWRITE offer may name
    // Bank 1. The explanation may, and should.
    const offersBank1 = rows.some((x) => /Bank 1/.test(x.textContent));
    ui.check(!offersBank1,
      'and no offered row names Bank 1 as somewhere to overwrite'
      + ' (the note explaining the lock may name it, and does)');
    ui.check(rows.length >= 1 && rows.some(
      (x) => /Save to Patches/.test(x.querySelector('.sv-row-t').textContent)),
    'Patches is still offered, which is the only place a Bank 1 edit can go');
  } else {
    ui.check(!!holdRow, `the Seven is offered from ${bankName}`);
    ui.check(rows.length === 2, `both destinations are offered (${rows.length})`);
  }
  // NO PATCH-OVERWRITE ROW HERE, AND THE REASON CHANGED UNDER IT ON 29 Nov
  // 2026 WITHOUT THE ASSERTION MOVING. That is worth stating, because a
  // comment left alone would now be a wrong explanation of a passing check —
  // the shape CLAUDE.md warns about under "a wrong conclusion recorded as
  // settled stops the next person looking".
  //
  // IT USED TO BE because the row did not exist: Daniel deleted it on 28 Nov
  // (`Update “X”` and `Overwrite Bank N · Preset M` "read as the same thing").
  // IT IS NOW because of the DOOR and the ORIGIN. The row is back, but this
  // edit was made on a BANK SLOT — `makeDrift` selects a bank preset — and
  // there is no file behind a slot to write into, so `canUpdate()` is false
  // here whichever door opened the dialog. A patch of your own reached through
  // the leave guard gets that row and nothing else; that case needs no
  // instrument and is asserted in save-flow.js.
  //
  // SO THIS IS STILL THE RIGHT ASSERTION and still the regression most likely
  // to be reintroduced — by somebody making the guard show the button's full
  // list again. It is the real dialog from a real door, which is the one place
  // that claim can be checked end to end.
  ui.check(!dialog.querySelector('[data-sv="update"]'),
    'nothing in the real dialog offers to overwrite a patch — the edit is on a slot');
  ui.check(!/\bUpdate\b/.test(dialog.textContent),
    'and the word Update appears nowhere in it — every row says Overwrite or Save');
  // THE ROW IS FOUND BY ITS TITLE SINCE 28 NOV 2026, and the history of this
  // one line is the reason it is written this way.
  //
  // It read /Hold the button on the Seven/ and went stale on 14 Nov when the
  // sentence became "HOLDING the button on the Seven for three seconds is what
  // saves it" — and the pre-change grep missed it, because that grep was for
  // the string's TAIL ("Seven to confirm") while this matched its HEAD.
  // Narrowed to /button on the Seven/ for exactly that reason: grep for a
  // distinctive word, in both directions.
  //
  // THEN THE WHOLE SENTENCE WENT (Daniel: "It's too much to mull over ... and
  // clicking those buttons brings us to the next steps"), and with it every
  // substring there was to match. So the row is identified the way the Bank 1
  // check above already identifies it — by its title starting "Overwrite" —
  // which is text this scenario can only lose if the row itself changes
  // meaning. `holdRow` is that element, found at line 83; matching the row
  // twice by two different rules was the fragility, not the regex.
  if (onBank1) {
    ui.check(!holdRow,
      'and no row asks for a hold, since no hold could work from Bank 1');
  } else {
    // ASSERTED THREE WAYS IN ONE DAY, which is worth stating plainly: it
    // pinned that the row "says the HOLD is what does it", then — when that
    // sentence went — that the row carried NO second line, and now that it
    // carries one naming the destination. The decision moved twice; this line
    // follows it rather than being deleted each time.
    //
    // WHAT HOLDS ACROSS ALL THREE is that the row says where the sound goes.
    // The mechanism is modal-panel.js's job (`Hold for 3 seconds.`) and must
    // not be previewed here; the destination is this row's and must be.
    const sub = holdRow.querySelector('.sv-row-s');
    if (ui.check(!!sub, 'the instrument row carries a second line')) {
      ui.note(`it reads: "${sub.textContent}"`);
      ui.check(sub.textContent === 'overwrites the preset on the Seven',
        'and it names the preset on the Seven as the destination');
      ui.check(sub.getBoundingClientRect().height >= 12,
        `rendered, not collapsed (${Math.round(sub.getBoundingClientRect().height)}px)`);
      // NOT THE MECHANISM. The hold is given on the next screen and the
      // chooser previewing it is what Daniel took out this morning.
      ui.check(!/\bhold/i.test(sub.textContent),
        'and does not preview the hold, which the next screen gives');
    }
    // The same pairing the unit test and save-flow.js carry: the row must not
    // call the hold a confirmation, since there is nothing the app did for the
    // player to approve. Asserted of the row's whole text, so it covers both
    // lines.
    ui.check(!/confirm/i.test(holdRow.textContent),
      'and never calls the hold a confirmation');
  }

  // ── DISCARD ─────────────────────────────────────────────────────────────
  //
  // The deliberate press, never an Escape: discarding is the one move here
  // that cannot be walked back.
  //
  // `Discard changes`, SHORTENED FROM `Discard changes and leave` on 28 Nov
  // 2026. "and leave" described the navigation already under way — this button
  // exists only on the navigate-away path — so it named where the click the
  // player had already made was taking them.
  const leave = dialog.querySelector('.seven-modal-deny');
  ui.check(!!leave && /^Discard changes$/.test(leave.textContent.trim()),
    `leaving is its own, named button (got "${leave && leave.textContent.trim()}")`);
  if (!leave) return;
  // INVERTED, 28 Nov 2026 (Daniel: "fuck red. I just want that button to look
  // different"). The full both-themes check is in save-flow.js, against a
  // dialog this scenario cannot build without the cable; what is checked HERE
  // is the one thing that scenario cannot see — that the REAL dialog, opened
  // by the real guard, carries the tone the rule is scoped to. The treatment
  // lives on `.seven-modal.is-save .seven-modal-deny`, so a guard built
  // without `tone: 'is-save'` would look correct in every unit and leave this
  // button plain on screen.
  const leaveBg = getComputedStyle(leave).backgroundColor;
  ui.note(`the real Discard button: bg ${leaveBg}, ink ${getComputedStyle(leave).color}`);
  ui.check(dialog.classList.contains('is-save'),
    'the real guard carries the save tone the inverted treatment is scoped to');
  ui.check(!/rgba\(0,\s*0,\s*0,\s*0\)|transparent/.test(leaveBg),
    `and the button is FILLED rather than outlined like the rows (${leaveBg})`);
  ui.click(leave, 'Discard changes');
  await ui.sleep(900);

  ui.check(!ui.$('.seven-modal'), 'the dialog is gone');
  ui.check(!ui.$('.audition-bar.is-live'), 'the live session is over');

  // No parting note either. One was written when leaving was rare and
  // deliberate; with destructive navigation it fired on every click through
  // the list, which is noise rather than news (Daniel, 2026-08-12). The
  // dialog has now said it to his face, so a note afterwards says it twice.
  await ui.selectBankPreset(0);
  ui.check(!ui.$('.audition-note.is-error'), 'leaving does not leave a warning behind');

  // The library must be untouched — discarded means discarded, not "written
  // somewhere else". This is the half the dialog does NOT change: choosing to
  // discard has to discard.
  const shown = Number(ui.$(`.param[data-key="${key}"] .param-value`)?.textContent);
  ui.note(`${key}: was ${before}, edited to ${edited}, library shows ${shown}`);
  ui.check(shown === before, `the library kept its own value (${shown} vs ${before})`);
})()
