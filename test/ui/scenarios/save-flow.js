// @env SEVEN_NO_DEVICE=1
//
// THE SAVE DIALOG, drawn (docs/save-what-you-hear.md §3).
//
// The problem it exists for is a reading problem, not a logic one. Daniel could
// not tell "Save as new patch" from saving to the Seven while standing at the
// instrument: "They're hard to wrap my head around in the moment ... I know now
// but only because I'm working on the software." So the two choices sit next to
// each other and are told apart — which is a thing you can only check by
// looking.
//
// EACH ROW CARRIED ITS OWN SENTENCE UNTIL 28 NOV 2026, and this scenario's job
// was largely to prove those sentences were present and legible. Daniel: "It's
// too much to mull over ... and clicking those buttons brings us to the next
// steps." All three went. The assertions were not deleted with them — they are
// INVERTED, because a sub-head creeping back is exactly what this scenario is
// now for, and a deleted assertion catches nothing (CLAUDE.md, "A test that
// asserts the buggy behaviour DEFENDS it", applied the other way round).
//
// The DECISION is pinned in test/save-plan.test.js, which runs in `npm test`.
// This is the half that needs a window: the rows render, each is ONE line, the
// dialog grows and shrinks with the number of rows, and it reads in light as
// well as dark.
//
// The markup and the rows both come from SevenSavePlan — the real ones. Built
// here rather than driven through openSaveFlow because reaching that needs a
// live session, and a live session needs the cable.
(async () => {
  const seen = (rows) => rows.map((r) => r.value).join(',');

  // ── WITH NOTHING CHANGED: one row, and no slot to overwrite ─────────────
  const quiet = SevenSavePlan.saveRows({ changed: false, slot: { bank: 3, preset: 5 } });
  ui.check(seen(quiet) === 'computer',
    `nothing changed offers the computer only (got ${seen(quiet)})`);

  // ── WITH CHANGES: the overwrite row, naming the real slot ───────────────
  const rows = SevenSavePlan.saveRows({ changed: true, slot: { bank: 3, preset: 5 } });
  ui.check(seen(rows) === 'hold,computer', `changed offers both (got ${seen(rows)})`);

  const m = SevenModal.open({
    title: 'Save patch',
    bodyHtml: SevenSavePlan.rowsHtml(rows),
    confirmLabel: '',
    cancelLabel: 'Cancel',
    tone: 'is-save',
  });
  await ui.sleep(300);

  const dialog = m.body.closest('.seven-modal');
  const drawn = [...m.body.querySelectorAll('.sv-row')];
  ui.check(drawn.length === 2, `both rows are on screen (${drawn.length})`);
  if (drawn.length !== 2) { m.close(); return; }

  const [hold, computer] = drawn;
  const titleOf = (el) => el.querySelector('.sv-row-t').textContent;
  // NO SECOND LINE, drawn. The reading goes the other way now: there must be
  // no .sv-row-s at all, and the row's whole text must be its title — which
  // catches a sentence arriving by some other markup as well.
  const subEl = (el) => el.querySelector('.sv-row-s');

  ui.note(`row 1: "${titleOf(hold)}"`);
  ui.note(`row 2: "${titleOf(computer)}"`);

  ui.check(titleOf(hold) === 'Overwrite Bank 3 · Preset 5',
    'the real bank and preset are named, in the words the instrument prints');
  ui.check(titleOf(computer) === 'Save to computer', 'the other destination is the computer');
  // NOT "confirm": the app cannot write the preset at all, so a row reading as
  // app-saves-and-you-approve is the one wrong thing it can say. This was
  // asserted of the sub-head; the title is now the row's only text.
  ui.check(!/confirm/i.test(hold.textContent),
    'and never asks the player to CONFIRM something the app did not do');

  // THE INVERTED ASSERTION. It read "the sentence under each title is the whole
  // defence, so it must actually be rendered — not collapsed, not clipped to
  // nothing", with a 12px floor on the sub's height. The floor is now the
  // absence: no sub element, and nothing in the row beyond its title.
  for (const [name, el] of [['hold', hold], ['computer', computer]]) {
    const r = el.getBoundingClientRect();
    ui.note(`${name} row ${Math.round(r.width)}x${Math.round(r.height)}`
      + ` — text "${el.textContent.trim()}"`);
    ui.check(!subEl(el), `the ${name} row has no sub-head element`);
    ui.check(el.textContent.trim() === titleOf(el).trim(),
      `and nothing on it but the title (${name})`);
  }

  // AND THE ROW'S CONTENT IS EXACTLY ONE LINE, measured rather than inferred
  // from the markup. A sentence reaching the row some other way — a stray
  // <br>, a second span under a different class — would pass both checks above
  // and still be plainly visible on screen.
  //
  // DERIVED FROM FIRST PRINCIPLES FOR BOTH SIDES, which is the lesson of
  // CLAUDE.md's "A MEASUREMENT THAT IS WRONG FOR ONE OF THE TWO THINGS IT
  // COMPARES": the row's padding and borders are read off the element rather
  // than assumed, so the comparison is content height against one line and
  // not a guess at how much chrome there is.
  const cs = getComputedStyle(hold);
  const chrome = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
    .reduce((n, k) => n + parseFloat(cs[k] || 0), 0);
  const titleLine = hold.querySelector('.sv-row-t').getBoundingClientRect().height;
  const content = hold.getBoundingClientRect().height - chrome;
  ui.note(`row ${Math.round(hold.getBoundingClientRect().height)}px`
    + ` = ${Math.round(chrome)}px chrome + ${Math.round(content)}px content;`
    + ` one title line is ${Math.round(titleLine)}px`);
  ui.check(Math.abs(content - titleLine) < 2,
    `the row holds one line and nothing else (content ${Math.round(content)}px`
    + ` vs line ${Math.round(titleLine)}px)`);

  // Full width and stacked: side by side they read as a pair to pick between
  // quickly, and this is a question worth a moment.
  const hb = hold.getBoundingClientRect();
  const cb = computer.getBoundingClientRect();
  ui.note(`rows ${Math.round(hb.width)}x${Math.round(hb.height)} at y ${Math.round(hb.top)} and ${Math.round(cb.top)}`);
  ui.check(cb.top >= hb.bottom - 1, 'the rows are stacked, not side by side');
  ui.check(Math.abs(hb.width - cb.width) < 1, 'and the same width');

  // ── THREE ROWS, in Patches (Daniel, 14 Nov 2026) ────────────────────────
  //
  // The second dialog was folded in, so one of your own patches offers all
  // three destinations at once. This is the case most worth LOOKING at: three
  // similar-sounding choices stacked is exactly the reading problem this
  // dialog exists for — and since 28 Nov 2026 the only thing keeping them
  // apart is the three TITLES, the sentences having gone. So this is also the
  // case where the removal costs the most, and it is measured here rather than
  // assumed to be fine.
  const three = SevenSavePlan.saveRows({
    changed: true, slot: { bank: 3, preset: 5 }, canUpdate: true, targetName: 'Reed Piano',
  });
  ui.check(seen(three) === 'update,hold,computer',
    `Patches offers all three, update first (got ${seen(three)})`);
  m.body.innerHTML = SevenSavePlan.rowsHtml(three);
  await ui.sleep(200);
  const drawn3 = [...m.body.querySelectorAll('.sv-row')];
  ui.check(drawn3.length === 3, `three rows on screen (${drawn3.length})`);
  let lastBottom = -1;
  for (const el of drawn3) {
    const r = el.getBoundingClientRect();
    ui.note(`"${titleOf(el)}" — ${Math.round(r.height)}px at y ${Math.round(r.top)}`);
    // INVERTED, same as the two-row block: it asserted a >= 12px sub-head here.
    ui.check(!el.querySelector('.sv-row-s'), `"${titleOf(el)}" has no sub-head`);
    ui.check(el.textContent.trim() === titleOf(el).trim(),
      `"${titleOf(el)}" carries nothing but its title`);
    ui.check(r.top >= lastBottom - 1, `"${titleOf(el)}" is stacked below the one before`);
    lastBottom = r.bottom;
  }
  // THE TWO THAT BOTH WRITE TO THE COMPUTER MUST NOT READ THE SAME. This is
  // the pair Daniel could not tell apart in the first place, one level down —
  // and it is the assertion that mattered most when the sub-heads went, since
  // the sentence naming the difference ("saves these values as a separate
  // one") was one of the three removed. It compared the two SUBS; the titles
  // are now the whole distinction, so it compares those.
  const upd = drawn3.find((el) => titleOf(el).startsWith('Update'));
  const comp = drawn3.find((el) => titleOf(el) === 'Save to computer');
  ui.check(!!upd && titleOf(upd).includes('Reed Piano'),
    'the update row names the patch it would write into');
  ui.check(!!comp && !!upd && titleOf(comp) !== titleOf(upd),
    'and the two computer destinations do not read the same');
  ui.check(!!comp && !/Reed Piano/.test(titleOf(comp)),
    'the one that makes a separate file names no file, which is the difference');
  const threeRowHeight = Math.round(dialog.getBoundingClientRect().height);
  m.body.innerHTML = SevenSavePlan.rowsHtml(rows);
  await ui.sleep(150);

  // ── THE SIZE DOES NOT JUMP between the one-row and two-row forms ────────
  const twoRowHeight = Math.round(dialog.getBoundingClientRect().height);
  m.body.innerHTML = SevenSavePlan.rowsHtml(quiet);
  await ui.sleep(200);
  const oneRowHeight = Math.round(dialog.getBoundingClientRect().height);
  ui.note(`dialog height: three rows ${threeRowHeight}, two ${twoRowHeight}, one ${oneRowHeight}`);
  // THE NUMBERS MOVED ON 28 NOV 2026 and are recorded rather than asserted:
  // three rows lost a line each, so every form of the dialog is materially
  // shorter than it was. No absolute height was ever asserted here — the two
  // checks below are RELATIVE, which is why they survived the change
  // untouched — so there was no figure to re-derive, and none is introduced
  // now. A pinned height would rot on the next type or padding change.
  //
  // MEASURED 28 Nov 2026, this run, for anyone who needs a starting point:
  // dialog 228 / 173 / 119px for three / two / one row, a step of 55 and 54px,
  // each row 394x46 — 26px of chrome around one 20px line. A figure carried
  // forward needs its date (CLAUDE.md), so re-take these rather than quoting
  // them.
  ui.note(`per-row step: three->two ${threeRowHeight - twoRowHeight}px,`
    + ` two->one ${twoRowHeight - oneRowHeight}px`);
  ui.check(threeRowHeight > twoRowHeight,
    'and a row that is PRESENT brings its own space — the dialog grows for it '
    + 'rather than squeezing three rows into the height of two');
  ui.check(oneRowHeight < twoRowHeight,
    'a row that is absent takes its space with it — the dialog is not padded out '
    + 'to hide that there is nothing to overwrite');

  // ── BOTH THEMES ────────────────────────────────────────────────────────
  //
  // Measured, not eyeballed: the rows are drawn with --line and --text, and a
  // token that resolves to nothing in one theme is invisible there.
  //
  // IT CHECKED THE SUB-HEAD'S COLOUR UNTIL 28 NOV 2026 — drawn in
  // --text-muted, which was the token most at risk. With the sentence gone the
  // title is the only ink in the row, so that is what is checked, and the
  // check is if anything more load-bearing: there is no second line left to
  // read the row by if the first one disappears.
  m.body.innerHTML = SevenSavePlan.rowsHtml(rows);
  await ui.sleep(150);
  for (const theme of ['dark', 'light']) {
    document.documentElement.dataset.theme = theme;
    await ui.sleep(200);
    const row = m.body.querySelector('.sv-row');
    const t = row.querySelector('.sv-row-t');
    const cs = getComputedStyle(row);
    const titleColor = getComputedStyle(t).color;
    ui.note(`${theme}: border ${cs.borderTopColor}, title ${titleColor},`
      + ` row bg ${cs.backgroundColor}`);
    const transparent = (c) => /rgba\(0,\s*0,\s*0,\s*0\)|transparent/.test(c);
    ui.check(!transparent(cs.borderTopColor), `${theme}: the row has a visible edge`);
    ui.check(!transparent(titleColor), `${theme}: the title has a visible colour`);
    ui.check(titleColor !== cs.backgroundColor,
      `${theme}: the title is not the same colour as what it sits on`);
  }
  document.documentElement.dataset.theme = 'dark';

  // ── A ROW CLICK ANSWERS THE DIALOG ──────────────────────────────────────
  //
  // THE ROWS ARE THE ONLY AFFIRMATIVE CONTROL. confirmLabel is '' on purpose,
  // so there is no OK button — and on 2026-11-14 that meant clicking
  // "Overwrite Bank 3 · Preset 5" did nothing at all: the row recorded which
  // destination it meant and settled nothing, so the dialog sat open.
  //
  // Diagnosed by measurement rather than by the obvious guess. The reported
  // symptom looked like clicks falling through to the page behind, and that
  // was not it: the backdrop is present at z-index 60 with pointer-events
  // auto, the row is a real <button>, and a click at the carousel's centre
  // hit-tests to the row itself. Nothing was falling through; the dialog had
  // no way to be answered.
  //
  // This asserts the CONTRACT, not one caller's wiring: modal.js settles on
  // any [data-modal-choice], and save-plan.js marks every row with it, so a
  // row-built dialog cannot be left unanswerable by a caller that forgot.
  const rowBtn = m.body.querySelector('.sv-row[data-sv="hold"]');
  ui.check(!!rowBtn, 'the overwrite row is a real element to click');
  ui.check(rowBtn.tagName === 'BUTTON', `and it is a <button> (${rowBtn.tagName})`);
  ui.check(rowBtn.hasAttribute('data-modal-choice'),
    'marked as a control that ANSWERS the dialog, not merely as a destination');
  let settled = null;
  m.action().then((v) => { settled = v; });
  await ui.sleep(120);
  ui.check(settled === null, 'nothing is settled before anything is clicked');
  rowBtn.click();
  await ui.sleep(300);
  ui.check(settled === true,
    `clicking the overwrite row answers the dialog (settled=${settled})`);
  // And the row still says WHICH destination it was, which is the caller's
  // half — the two attributes do two different jobs and both must survive.
  ui.check(rowBtn.dataset.sv === 'hold',
    'and still reports which destination was chosen');

  m.close();

  // ── THE TICK BOX, on the hold screen ───────────────────────────────────
  //
  // Ticked by DEFAULT is the whole protection: unticked it is a step he would
  // skip in exactly the moment he needs it.
  const h = SevenModal.open({
    title: 'Hold it on the Seven',
    bodyHtml:
      SevenModalPanel.buildPanel(window.sevenAPI.getPanelSvg(), { brackets: false })
      + `<div class="tx-face" data-face="hold">${SevenModalPanel.holdFaceHtml()}</div>`
      + '<label class="sv-check"><input type="checkbox" class="sv-copy" checked>'
      + '<span><b>Also save a copy to Patches</b><br>'
      + 'If you walk away without holding the button, the sound is still on your computer.'
      + '</span></label>',
    confirmLabel: 'Done',
    cancelLabel: 'Cancel',
    tone: 'is-save',
  });
  await ui.sleep(300);
  const box = h.body.querySelector('.sv-copy');
  ui.check(!!box, 'the tick box is on the hold screen');
  ui.check(!!box && box.checked, 'and it is TICKED when the screen opens');
  const holdLine = h.body.querySelector('.tx-hold-line');
  ui.check(!!holdLine && holdLine.textContent.includes('lights will run'),
    'the hold instruction is the shared one, not a second telling');
  h.close();

  // ── CLEARING THE BOX: WHAT THE NEXT MOVE OUT SAYS ──────────────────────
  //
  // Daniel's words, 14 Nov 2026. Clearing the box and pressing Done writes
  // nothing, so his next attempt to leave is TOLD rather than asked — it was
  // the one route through the save dialog that could never resolve the guard.
  //
  // Opened here as confirmLeave opens it, because reaching the real thing needs
  // a live session and a live session needs the cable (the full gesture is in
  // leave-guard-resolves.js, which requires the instrument). This is the half
  // that only needs a window: that the dialog READS right.
  SevenModal.confirm({
    title: 'Discarding Edits',
    body: "If you've saved to your Seven you're good (this app can't tell if you have).",
    confirmLabel: 'Okay',
    cancelLabel: 'Okay',
  });
  await ui.sleep(300);
  const ack = ui.$('.seven-modal-overlay .seven-modal');
  if (ui.check(!!ack, 'the acknowledgement is on screen')) {
    ui.note(`it says: "${ack.querySelector('.seven-modal-title').textContent.trim()}"`
      + ` / "${ack.querySelector('.seven-modal-body').textContent.trim()}"`);
    ui.check(/saved to your Seven/.test(ack.textContent),
      'it says the Seven may already have it, which is the part nobody can work out unaided');
    // SevenModal.confirm does not default `body`, and paragraphs() stringifies
    // what it is handed — so an omitted body prints the literal word
    // "undefined" under the heading. Caught by reading modal.js rather than by
    // shipping it, and pinned because a title-only version is one deletion away.
    ui.check(!/undefined/.test(ack.textContent), 'and nothing stray under it');
    const okay = ack.querySelector('.seven-modal-ok');
    ui.check(!!okay && okay.textContent.trim() === 'Okay',
      'one button, and it says Okay');
    // NOT A QUESTION. The deliberate press this project insists on before a
    // discard already happened on the screen before this one, so there is no
    // second refusal to offer here.
    ui.check(!ack.querySelector('.seven-modal-deny'),
      'and it offers no way to refuse, because it is not asking');
    ack.querySelector('.seven-modal-ok').click();
  }
})()
