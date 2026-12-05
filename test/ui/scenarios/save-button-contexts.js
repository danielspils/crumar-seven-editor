// @env SEVEN_NO_DEVICE=1
//
// ONE CONTROL, ONE LABEL, THREE AVAILABILITIES (29 Nov 2026).
//
//   ON THE SEVEN   "Save patch"   always available
//   Backups        "Save patch"   only when something has drifted
//   Patches        "Save patch"   only when something has drifted
//
// ~~ONE CONTROL, THREE CONTEXTS. The label names the DESTINATION, never "save
// edits" — a backup record is not written to and cannot be, so a label
// promising to save into one would describe something the app refuses to do.~~
// ~~Backups        "Save as new patch"~~
//
// THE CONTEXTS STILL DIFFER IN WHEN THE BUTTON APPEARS, and no longer in what
// it says. The destination is named by the DIALOG now — the chooser opens with
// "Save to Patches / saves a copy to the Patches tab", and on a backup record
// that is the only row it offers — so the label was saying the same thing
// twice.
//
// AND SAYING IT IN A COLUMN TOO NARROW TO SHOW IT, which is what made this a
// defect rather than a redundancy: `.save-slot` carries `overflow: hidden`,
// and in a setlist or on a backup record the engine column's text track cut
// "Save as new patch" to "Save as new patc" (Daniel, on screen).
//
// THIS SCENARIO MEASURED THAT BUTTON AND NEVER CHECKED ITS TEXT FITS, which is
// how a string change broke it in silence. There is a clip assertion now.
//
// ON THE SEVEN is always on because there is no file behind a bank slot to
// compare against: the app knows what the slot held at the last backup and the
// preset may have changed since, so it cannot claim the player edited anything.
// A control that is always available claims nothing; a drift marker there would
// be a guess.
//
// IT READS "Save patch" THERE SINCE 14 NOV 2026 (docs/save-what-you-hear.md §3).
// It said "Save as new patch", and Daniel could not read that in the moment,
// standing at the instrument: "They're hard to wrap my head around in the
// moment. I found that yesterday with the existing 'save as a new patch'. What
// does that mean? I know now but only because I'm working on the software."
// The label described the FILING; the choice is the instrument or the
// computer, and that question now gets asked inside the dialog where both
// answers are visible at once.
//
// ~~Elsewhere the label is untouched. On a backup record "Save as new patch"
// names the destination exactly, a record never being written to — so that one
// is still pinned below, and this change must not be allowed to spread to
// it.~~ **IT SPREAD TO IT ON PURPOSE on 29 Nov 2026.** That instruction was
// right while the dialog said nothing about where a save went; the chooser
// says it now, so the reason the backup record needed its own label is spent.
//
// Offline on purpose. Drift itself needs a live session and therefore an
// instrument — that half is covered by test/drift.test.js as a unit, and by
// hardware. What is asserted here is which control appears where, which is
// exactly the part that does not need a Seven.
(async () => {
  const btn = () => ui.$('#save-live-btn');
  const label = () => (btn() ? btn().textContent.trim() : null);

  // ~~`mode()` read `dataset.saveMode`~~ — the attribute is gone (29 Nov
  // 2026) and so is this helper. It had NO consumer in `src/`: this scenario
  // was its only reader in the whole repo, so the test was reading something
  // nothing else read, which is a test checking itself. It had also started
  // claiming `overwrite` in Patches — a distinction the app stopped making
  // when the save chooser began deciding the destination from the door and the
  // origin. What replaces it below is what a PLAYER can see: the label, and
  // the rows the chooser opens with.

  // DOES THE LABEL FIT? The assertion that would have caught this — and the
  // ELEMENT IT MEASURES IS THE WHOLE POINT, because the obvious choice is
  // wrong and was tried first.
  //
  // `scrollWidth <= clientWidth` ON THE BUTTON PROVES NOTHING HERE. A button
  // sizes to its own content, so both numbers grow together and it never
  // reports overflow of itself: measured with the long label restored, the
  // button read `scroll 128 vs client 128` in exactly the context where the
  // text was visibly cut. THE CLIPPER IS THE PARENT — `.save-slot` carries
  // `overflow: hidden` and is about 108px at the default pane, so a 128px
  // button is cut by 20px by its container while reporting itself perfectly
  // intact.
  //
  // So the comparison is the button against its SLOT, which is the pair that
  // actually disagree. Same lesson as CLAUDE.md's "a measurement that is
  // wrong for one of the two things it compares" — the formula was fine and
  // pointed at the wrong element.
  //
  // MEASURED IN BOTH DIRECTIONS before being trusted: with the long label the
  // check goes red in the setlist and backup contexts and stays green on the
  // Seven, which is where the label was already short.
  const fits = (where) => {
    const b = btn();
    const slot = b && b.closest('.save-slot');
    if (!b || !slot) return;
    const bw = Math.round(b.getBoundingClientRect().width);
    const sw = slot.clientWidth;
    const over = bw - sw;
    ui.note(`${where}: "${label()}" — button ${bw}px in a ${sw}px slot`
      + ` (own scroll ${b.scrollWidth}/${b.clientWidth})`);
    ui.check(over <= 1,
      `${where}: the label is not clipped by its slot`
      + ` (${over > 1 ? `button overflows by ${over}px` : 'fits'})`);
  };

  // ── ON THE SEVEN ────────────────────────────────────────────────────────
  // Same precondition as bank-tab-arrows.js, same reason: with the library
  // tray open — which is persisted state a previous scenario may have left —
  // "On the Seven" is a collapsed strip and its slot rows are not on screen.
  await ui.closeLibrary();
  const row = await ui.waitClickable('#patch-list .patch-row', 'a slot in ON THE SEVEN');
  ui.click(row, 'a slot on the instrument');
  await ui.sleep(600);
  ui.check(!!btn(), 'ON THE SEVEN offers a save control');
  ui.note(`OTS: "${label()}" disabled=${btn() && btn().disabled}`);
  ui.check(label() === 'Save patch', `it reads "Save patch" (${label()})`);
  fits('OTS');
  ui.check(btn() && !btn().disabled,
    'ALWAYS AVAILABLE — there is no file here to have drifted from');
  // TWO STATES, BOTH CLICKABLE. Outlined with nothing changed, solid once
  // something has. Outlined is NOT disabled: saving an untouched slot into
  // Patches is how an unedited factory preset gets into the library at all.
  ui.check(btn() && btn().classList.contains('is-quiet'),
    'and with nothing changed it is the quiet state, not the asking one');
  ui.check(!(btn() && btn().classList.contains('is-ready')),
    'it is not dressed as the thing to press until something has changed');

  // ── Backups ─────────────────────────────────────────────────────────────
  await ui.openLibrary();
  await ui.selectTab('backups');
  await ui.sleep(500);
  const run = ui.$$('.lib-setlist[data-backup]')[0];
  ui.check(!!run, 'there is a backup run to open');
  if (run) {
    ui.click(run.querySelector('.patch-name') || run, 'the newest run');
    await ui.sleep(600);
    const rec = ui.$('#library .lib-row.lib-patch, #library .lib-slot[data-file]');
    ui.check(!!rec, 'and a record inside it');
    if (rec) {
      ui.click(rec.querySelector('.patch-name') || rec, 'a backup record');
      await ui.sleep(600);
      ui.note(`Backups: "${label()}" disabled=${btn() && btn().disabled}`);
      // ~~'Save as new patch'~~ since 29 Nov 2026. A record is still never
      // written into — that is unchanged and is enforced by `canUpdate()` and
      // `saveLiveToLibrary`, not by this string. What says it now is the
      // chooser, which offers a backup record Save to Patches and nothing
      // else. THE LABEL IS THE CONTEXT THAT WAS CLIPPED, so this is the one
      // the fits() check below matters most for.
      ui.check(label() === 'Save patch',
        `it reads "Save patch" here too (${label()})`);
      fits('Backups');
      ui.check(btn() && btn().disabled,
        'and it waits for drift — nothing has changed yet');
    }
  }

  // ── Patches ─────────────────────────────────────────────────────────────
  await ui.selectTab('patches');
  await ui.sleep(500);
  const patch = ui.$('#library .lib-row.lib-patch');
  ui.check(!!patch, 'there is a patch of your own');
  if (patch) {
    ui.click(patch.querySelector('.patch-name') || patch, 'one of your patches');
    await ui.sleep(600);
    ui.note(`Patches: "${label()}" disabled=${btn() && btn().disabled}`);
    fits('Patches');
    ui.check(label() === 'Save patch',
      `your own patch gets the same label as everywhere else (${label()})`);
    // ~~`mode() === 'overwrite'`~~ — the attribute is gone, and this is the
    // assertion that had quietly become wrong: it claimed the button
    // overwrites in Patches, which was an INFERENCE the save chooser
    // replaced. From 29 Nov the chooser decides from the door and the origin,
    // and in Patches it offers a patch overwrite OR a copy depending on what
    // is open — so there was no single mode to report. What the player can
    // actually see is asserted instead: the label above, and the rows the
    // chooser opens with, which save-plan.test.js pins per door.
    ui.check(btn() && btn().disabled, 'and it waits for drift');
  }

  // ── Send to Seven is gone from ON THE SEVEN ─────────────────────────────
  //
  // Deliberate, reversible trial: removing it also removes the only way to
  // copy one preset to another slot on the instrument.
  // Back to ON THE SEVEN properly: the library is open, so the bank rows are
  // clipped to nothing and `row` is both stale and unhittable. Close it first,
  // then take a fresh reference.
  await ui.selectTab('seven');
  await ui.sleep(700);
  const slot = await ui.waitEl('#patch-list .patch-row', 'the slot list again');
  ui.click(slot, 'a slot on the instrument');
  await ui.sleep(600);
  ui.check(!ui.$('.audition-bar [data-save-to-seven]'),
    'no "Send to Seven" in the ON THE SEVEN bar');
  ui.check(!ui.$('.audition-bar [data-duplicate-edit]'),
    'and no "Duplicate and edit" anywhere — it went with the redesign');
})()
