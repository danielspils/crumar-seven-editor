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
// THE SUB-HEADS WENT AND CAME BACK ON THE SAME DAY, 28 Nov 2026, and the two
// commits are a CORRECTION rather than a flip-flop. Which this file has now
// asserted three ways, so the history is worth one paragraph:
//
//   1. Each row carried a sentence explaining the MECHANISM, and this
//      scenario's job was largely to prove it was present and legible.
//   2. a61c7c3 removed all three — Daniel: "It's too much to mull over ... and
//      clicking those buttons brings us to the next steps." The assertions
//      were inverted rather than deleted, to catch a sentence creeping back.
//   3. This commit brings a shorter line back on each row, naming the
//      DESTINATION. Daniel: "it's already so hard to understand what all these
//      choices mean." The inverted assertions are inverted again.
//
// WHAT CHANGED BETWEEN 2 AND 3 IS NOT THE DECISION, IT IS THE SENTENCE. The
// old line said how to save; the new one says where the sound goes. Removing
// the first did not create the second problem, it uncovered it — and the
// update row going with it is the other half: the pair Daniel could not tell
// apart ("Update Nada Clav" against "Overwrite Bank 3 · Preset 6") no longer
// exists to be told apart.
//
// SO THE ROW TEXT HAS BEEN ASSERTED BOTH WAYS IN ONE DAY, which is a reason to
// be careful about what is pinned here and not a reason to pin nothing: what
// holds across all three states is that EVERY BUTTON ROW SAYS WHERE IT GOES,
// in a line the player can read. The wording is Daniel's to change; a row with
// no destination at all is the regression.
//
// The DECISION is pinned in test/save-plan.test.js, which runs in `npm test`.
// This is the half that needs a window: the rows render, each is TWO lines
// that are both actually drawn, the dialog grows and shrinks with the number
// of rows, the Discard button is inverted, and all of it reads in light as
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
  const subEl = (el) => el.querySelector('.sv-row-s');
  const subOf = (el) => (subEl(el) ? subEl(el).textContent : null);

  ui.note(`row 1: "${titleOf(hold)}" / "${subOf(hold)}"`);
  ui.note(`row 2: "${titleOf(computer)}" / "${subOf(computer)}"`);

  ui.check(titleOf(hold) === 'Overwrite Bank 3 · Preset 5',
    'the real bank and preset are named, in the words the instrument prints');
  ui.check(subOf(hold) === 'overwrites the preset on the Seven',
    `and the line under it names the instrument (got "${subOf(hold)}")`);
  ui.check(titleOf(computer) === 'Save to Patches', 'the other destination is the Patches tab');
  ui.check(subOf(computer) === 'saves a copy to the Patches tab',
    `and says it makes a COPY (got "${subOf(computer)}")`);
  // NOT "confirm", anywhere on the row: the app cannot write the preset at
  // all, so a row reading as app-saves-and-you-approve is the one wrong thing
  // it can say. Asserted of the whole row, so it catches either line.
  ui.check(!/confirm/i.test(hold.textContent),
    'and never asks the player to CONFIRM something the app did not do');

  // BOTH LINES ARE ACTUALLY DRAWN, which is the assertion this file keeps
  // having to re-point rather than one it keeps deleting. A sub that is
  // present in the markup and collapsed to nothing on screen is the failure
  // worth catching — it is what a token resolving to nothing, or a parent with
  // `overflow: hidden`, looks like.
  for (const [name, el] of [['hold', hold], ['computer', computer]]) {
    const r = el.getBoundingClientRect();
    const s = subEl(el);
    ui.note(`${name} row ${Math.round(r.width)}x${Math.round(r.height)}`
      + ` — text "${el.textContent.trim()}"`);
    if (!ui.check(!!s, `the ${name} row has a sub-head element`)) continue;
    const sh = s.getBoundingClientRect().height;
    ui.note(`  its sub is ${Math.round(sh)}px tall`);
    ui.check(sh >= 12, `the ${name} row's line is rendered, not collapsed (${Math.round(sh)}px)`);
    // LOWER CASE, no full stop — a fragment completing the title. Checked on
    // the drawn text as well as in the unit test, because `text-transform` is
    // a way for this to be true in the source and false on screen.
    ui.check(/^[a-z]/.test(s.textContent),
      `the ${name} row's line reads as a fragment on screen, not a sentence`);
  }

  // AND THE ROW'S CONTENT IS EXACTLY TWO LINES, measured rather than inferred
  // from the markup. This was a ONE-line check between a61c7c3 and this
  // commit; the shape of it is unchanged and only the expected count moved.
  //
  // DERIVED FROM FIRST PRINCIPLES FOR BOTH SIDES, which is the lesson of
  // CLAUDE.md's "A MEASUREMENT THAT IS WRONG FOR ONE OF THE TWO THINGS IT
  // COMPARES": the row's padding and borders are read off the element rather
  // than assumed, and the two line heights are read off the spans, so the
  // comparison is content height against the lines it should contain and not
  // a guess at how much chrome there is.
  const cs = getComputedStyle(hold);
  const chrome = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
    .reduce((n, k) => n + parseFloat(cs[k] || 0), 0);
  const titleLine = hold.querySelector('.sv-row-t').getBoundingClientRect().height;
  const subLine = subEl(hold).getBoundingClientRect().height;
  const subGap = parseFloat(getComputedStyle(subEl(hold)).marginTop || 0);
  const content = hold.getBoundingClientRect().height - chrome;
  ui.note(`row ${Math.round(hold.getBoundingClientRect().height)}px`
    + ` = ${Math.round(chrome)}px chrome + ${Math.round(content)}px content;`
    + ` title ${Math.round(titleLine)}px + ${Math.round(subGap)}px gap`
    + ` + sub ${Math.round(subLine)}px`);
  ui.check(Math.abs(content - (titleLine + subGap + subLine)) < 2,
    `the row holds its two lines and nothing else (content ${Math.round(content)}px`
    + ` vs ${Math.round(titleLine + subGap + subLine)}px of lines)`);

  // Full width and stacked: side by side they read as a pair to pick between
  // quickly, and this is a question worth a moment.
  const hb = hold.getBoundingClientRect();
  const cb = computer.getBoundingClientRect();
  ui.note(`rows ${Math.round(hb.width)}x${Math.round(hb.height)} at y ${Math.round(hb.top)} and ${Math.round(cb.top)}`);
  ui.check(cb.top >= hb.bottom - 1, 'the rows are stacked, not side by side');
  ui.check(Math.abs(hb.width - cb.width) < 1, 'and the same width');

  // ── THE TWO DOORS, SIDE BY SIDE AND DRAWN (Daniel, 29 Nov 2026) ─────────
  //
  // ~~NO THIRD ROW, in Patches or anywhere else~~ — that was 28 Nov, for one
  // day. ~~THREE ROWS, in Patches~~ was the day before it. **IT IS THREE
  // AGAIN, from Save patch, and ONE from the leave guard**, which is the
  // reversal Daniel took after testing the dialog on hardware.
  //
  // ASSERTED THREE WAYS IN TWO DAYS, said plainly rather than quietly
  // rewritten: three rows, then two, then three-or-one by door. What moved was
  // not the decision each time but the QUESTION being answered — and the
  // sub-heads that landed with the deletion are what made `Overwrite “Reed
  // Piano”` and `Overwrite Bank 3 · Preset 5` tellable apart, so the row could
  // come back. Without them this case genuinely could not be made to read:
  // Daniel asked twice, of the built dialog, whether the two were the same
  // action.
  //
  // THIS IS STILL THE CASE MOST WORTH LOOKING AT — three similar choices
  // stacked is the reading problem the dialog exists for — so it is asserted
  // on the DRAWN dialog and not only on the rows.
  const ownArgs = {
    changed: true, slot: { bank: 3, preset: 5 }, canUpdate: true, targetName: 'Reed Piano',
  };
  const own = SevenSavePlan.saveRows({ ...ownArgs, fromNav: false });
  ui.check(seen(own) === 'update,hold,computer',
    `Save patch offers one of your own all three destinations (got ${seen(own)})`);
  m.body.innerHTML = SevenSavePlan.rowsHtml(own);
  await ui.sleep(200);
  const drawnOwn = [...m.body.querySelectorAll('.sv-row')];
  ui.check(drawnOwn.length === 3, `three rows on screen (${drawnOwn.length})`);
  ui.check(!!m.body.querySelector('[data-sv="update"]'),
    'the patch overwrite is offered again — there is a way to replace a patch');
  ui.check(/Reed Piano/.test(m.body.textContent),
    'and the row names the file it would replace');
  // THE VERB IS THE SAME IN ALL THREE NOW. "Update" was the odd one out, and
  // it is the word this case could not carry: both rows replace something, and
  // only the destination differs.
  ui.check(!/\bUpdate\b/.test(m.body.textContent),
    'and the word Update appears nowhere — every row says Overwrite or Save');
  const ownTitles = drawnOwn.map((el) => titleOf(el));
  ui.note(`Save patch, on one of your own: ${ownTitles.map((t) => `"${t}"`).join(' · ')}`);
  ui.check(ownTitles.filter((t) => /^Overwrite /.test(t)).length === 2,
    'two rows named Overwrite, differing only in where');

  // AND THE GUARD, ON THE SAME PATCH, OFFERS ONE ROW. This is the half a
  // row-level test cannot see on screen: the same arguments, the other door.
  const ownGuard = SevenSavePlan.saveRows({ ...ownArgs, fromNav: true });
  ui.check(seen(ownGuard) === 'update',
    `the guard offers only to put it back (got ${seen(ownGuard)})`);
  m.body.innerHTML = SevenSavePlan.rowsHtml(ownGuard);
  await ui.sleep(200);
  const drawnGuard = [...m.body.querySelectorAll('.sv-row')];
  ui.check(drawnGuard.length === 1, `one row on screen from the guard (${drawnGuard.length})`);
  ui.check(!m.body.querySelector('[data-sv="computer"]'),
    'and no copy row — a copy is a different request, not "don\'t lose this"');
  ui.note(`the guard, on one of your own: "${titleOf(drawnGuard[0])}"`
    + ` / "${subOf(drawnGuard[0])}"`);

  // PUT THE THREE-ROW DIALOG BACK for the measurements below, which are about
  // the rows' geometry rather than about which door drew them.
  m.body.innerHTML = SevenSavePlan.rowsHtml(own);
  await ui.sleep(200);
  // RE-QUERIED, because the re-render above replaced the nodes. The previous
  // `drawnOwn` elements are detached, and a detached element measures 0x0 —
  // which would have passed the stacking check and failed the sub-height one
  // for a reason that has nothing to do with the dialog.
  const drawnAgain = [...m.body.querySelectorAll('.sv-row')];
  let lastBottom = -1;
  for (const el of drawnAgain) {
    const r = el.getBoundingClientRect();
    ui.note(`"${titleOf(el)}" / "${subOf(el)}" — ${Math.round(r.height)}px`
      + ` at y ${Math.round(r.top)}`);
    ui.check(!!subEl(el) && subEl(el).getBoundingClientRect().height >= 12,
      `"${titleOf(el)}" has a rendered second line`);
    ui.check(r.top >= lastBottom - 1, `"${titleOf(el)}" is stacked below the one before`);
    lastBottom = r.bottom;
  }

  // ── THE SIZE FOLLOWS THE NUMBER OF ROWS ─────────────────────────────────
  const twoRowHeight = Math.round(dialog.getBoundingClientRect().height);
  m.body.innerHTML = SevenSavePlan.rowsHtml(quiet);
  await ui.sleep(200);
  const oneRowHeight = Math.round(dialog.getBoundingClientRect().height);
  // THREE ROWS NOW, not two — the dialog on screen above is Save patch on one
  // of your own, which is the tallest shape the chooser has. The variable name
  // is left alone because the two checks below are RELATIVE and read better
  // as "more rows than one"; what matters is that the figure recorded here is
  // the three-row dialog.
  ui.note(`dialog height: three rows ${twoRowHeight}, one ${oneRowHeight}`);
  // THE NUMBERS MOVED TWICE ON 28 NOV 2026 — down when the sub-heads went,
  // back up when these ones arrived, and down again by a whole row when
  // `update` was deleted. They are RECORDED, never asserted: the two checks
  // below are relative, which is why they have survived every one of those
  // changes untouched. A pinned height would rot on the next type or padding
  // change, and the three-row form no longer exists to compare against.
  //
  // MEASURED 28 Nov 2026, on the run that landed this commit, for anyone who
  // needs a starting point — re-take rather than quote (CLAUDE.md: a figure
  // carried forward needs its date):
  //
  //   dialog     214px two rows · 139px one row · step 75px
  //   each row   394x66 — 26px chrome + 40px content
  //   content    20px title + 3px gap + 17px sub
  //
  // THE NUMBERS THIS MORNING WERE 228 / 173 / 119 with rows 394x46, and the
  // comparison is worth one line because it is not what either change
  // predicted: the two-row dialog is TALLER than it was bare (173 -> 214,
  // the two subs costing 20px each) and SHORTER than the three bare rows it
  // replaced (228 -> 214). Deleting a row and adding two lines nearly
  // cancelled out, which is why no absolute height is asserted here.
  ui.note(`per-row step: two->one ${twoRowHeight - oneRowHeight}px`);
  ui.check(twoRowHeight > oneRowHeight,
    'a row that is PRESENT brings its own space — the dialog grows for it '
    + 'rather than squeezing two rows into the height of one');
  ui.check(oneRowHeight < twoRowHeight,
    'a row that is absent takes its space with it — the dialog is not padded out '
    + 'to hide that there is nothing to overwrite');

  // ── BOTH THEMES ────────────────────────────────────────────────────────
  //
  // Measured, not eyeballed: the rows are drawn with --line and --text, and a
  // token that resolves to nothing in one theme is invisible there.
  //
  // THE SUB IS DRAWN IN --text-muted, which is the token most at risk here and
  // is checked again now that there is a sub to check. Between a61c7c3 and
  // this commit the title was the only ink in the row and this loop read it
  // instead; both are checked now, because a row whose second line is
  // invisible is indistinguishable from the state this commit just left.
  m.body.innerHTML = SevenSavePlan.rowsHtml(rows);
  await ui.sleep(150);
  const transparent = (c) => /rgba\(0,\s*0,\s*0,\s*0\)|transparent/.test(c);
  for (const theme of ['dark', 'light']) {
    document.documentElement.dataset.theme = theme;
    await ui.sleep(200);
    const row = m.body.querySelector('.sv-row');
    const t = row.querySelector('.sv-row-t');
    const s = row.querySelector('.sv-row-s');
    const cs = getComputedStyle(row);
    const titleColor = getComputedStyle(t).color;
    const subColor = s ? getComputedStyle(s).color : null;
    ui.note(`${theme}: border ${cs.borderTopColor}, title ${titleColor},`
      + ` sub ${subColor}, row bg ${cs.backgroundColor}`);
    ui.check(!transparent(cs.borderTopColor), `${theme}: the row has a visible edge`);
    ui.check(!transparent(titleColor), `${theme}: the title has a visible colour`);
    ui.check(!!subColor && !transparent(subColor),
      `${theme}: the second line has a visible colour`);
    ui.check(titleColor !== cs.backgroundColor,
      `${theme}: the title is not the same colour as what it sits on`);
    ui.check(subColor !== cs.backgroundColor,
      `${theme}: nor is the second line`);
    // THE TWO LINES ARE DIFFERENT INK, which is what makes the row read as a
    // title with a note under it rather than as two sentences of equal weight
    // — the stacked-paragraph problem that got the first set removed.
    ui.check(titleColor !== subColor,
      `${theme}: the second line is quieter than the title, not equal to it`);
  }
  document.documentElement.dataset.theme = 'dark';

  // ── THE DISCARD BUTTON IS INVERTED, IN BOTH THEMES ──────────────────────
  //
  // Daniel asked for red and then dropped it: "fuck red. I just want that
  // button to look different." Inverting says "not one of these rows" without
  // a new colour token and without naming a severity this app has no
  // vocabulary for.
  //
  // IT IS THE ONE ELEMENT WHOSE CONTRAST RUNS OPPOSITE TO THE ROWS, and that
  // is the property asserted — not a pair of hex values, which would pin this
  // theme's palette and rot. `--text` and `--bg` already swap between themes,
  // so the same two declarations invert in both directions and a hard-coded
  // #e6dfd2 would be a light button on a light panel in light mode (DESIGN.md,
  // "Both palettes, always", and the chevron that spent weeks invisible).
  //
  // DERIVED FOR BOTH SIDES FROM THE SAME TOKENS, per CLAUDE.md's "A
  // MEASUREMENT THAT IS WRONG FOR ONE OF THE TWO THINGS IT COMPARES": a probe
  // element is given `background: var(--text); color: var(--bg)` and the
  // browser resolves it, so the expected values come from the live palette
  // rather than from this file's idea of it.
  // DRAWN IN A SECOND DIALOG, because this button appears only on the
  // navigate-away path — `denyLabel` is `fromNav ? 'Discard changes' : ''`, so
  // the Save-button dialog above genuinely has no Discard to measure. Opened
  // the way confirmLeave opens it, with the same tone and the same rows.
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;left:-9999px;background:var(--text);color:var(--bg)';
  document.body.appendChild(probe);

  const guard = SevenModal.open({
    title: 'You have unsaved changes',
    bodyHtml: SevenSavePlan.rowsHtml(rows),
    confirmLabel: '',
    denyLabel: 'Discard changes',
    cancelLabel: 'Stay here',
    tone: 'is-save',
  });
  await ui.sleep(300);

  const deny = ui.$('.seven-modal-overlay .seven-modal-deny');
  if (ui.check(!!deny, 'the guard offers a Discard button')) {
    ui.check(deny.textContent.trim() === 'Discard changes',
      `and it says so in three words (got "${deny.textContent.trim()}")`);
    for (const theme of ['dark', 'light']) {
      document.documentElement.dataset.theme = theme;
      await ui.sleep(200);
      const d = getComputedStyle(deny);
      const p = getComputedStyle(probe);
      const row = guard.body.querySelector('.sv-row');
      const rcs = getComputedStyle(row);
      ui.note(`${theme}: deny bg ${d.backgroundColor} ink ${d.color}`
        + ` — expected bg ${p.backgroundColor} ink ${p.color};`
        + ` row bg ${rcs.backgroundColor} ink ${getComputedStyle(row).color}`);
      ui.check(!transparent(d.backgroundColor),
        `${theme}: the button is FILLED, which is what makes it not a row`);
      ui.check(d.backgroundColor === p.backgroundColor,
        `${theme}: filled with the light text colour, from the token`);
      ui.check(d.color === p.color,
        `${theme}: and inked with the dark panel colour, from the token`);
      // THE INVERSION, stated as the thing it is for: the rows are ink on
      // nothing, and this is nothing on ink. A rule that failed to apply in
      // one theme would leave it reading as another row there.
      ui.check(d.backgroundColor !== rcs.backgroundColor,
        `${theme}: it does not share the rows' background`);
      ui.check(d.color !== getComputedStyle(row).color,
        `${theme}: and does not share their ink`);
    }
    document.documentElement.dataset.theme = 'dark';
    await ui.sleep(150);
  }
  probe.remove();
  // CLOSED, LEAVING THE SAVE DIALOG BEHIND IT. The guard was opened on top of
  // `m` rather than instead of it, which is why the selector above is scoped
  // to a deny button — only the guard has one, so it is found whichever
  // overlay came first. The sleep is the leaving half: a modal's removal is
  // guaranteed by a timer, not by animationend (CLAUDE.md, view-anim.js).
  guard.close();
  await ui.sleep(300);
  ui.check(!ui.$('.seven-modal-overlay .seven-modal-deny'),
    'the guard is gone and the save dialog is still the one on screen');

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
