'use strict';

// THE GUARDS FOR "SAVE WHAT YOU HEAR" (docs/save-what-you-hear.md §8).
//
// The thing being defended is a sentence: what the file says is what the
// instrument was holding. Everything here is a way that sentence can quietly
// stop being true — the app's own copy going in instead, half a read going in,
// a parameter the device never reported being filled in from memory.
//
// None of it is reachable from a UI scenario, because a live session needs the
// cable and the failures worth catching are the ones where the cable goes
// away. So the decision lives in src/save-plan.js, injected, and this runs in
// `npm test` on every commit.

const test = require('node:test');
const assert = require('node:assert');

const fs = require('node:fs');
const path = require('node:path');
const {
  saveRows, rowsHtml, valuesToWrite, decideSave, BANK1_LOCKED,
} = require('../src/save-plan');

// The app's belief and the instrument's reality, deliberately DIFFERENT. A
// fixture where the two agree cannot catch the bug this file exists for: every
// assertion below would pass just as well against the app's own copy.
const APP_BELIEVES = { rho_tp: 1, rho_atk: 2, veq_vol: 3 };
const SEVEN_HOLDS = { rho_tp: 9, rho_atk: 8, veq_vol: 7 };

const rig = (over = {}) => {
  const wrote = [];
  const opts = {
    connected: true,
    ask: async () => 'computer',
    holdScreen: async () => true,
    readBuffer: async () => ({ params: { ...SEVEN_HOLDS }, missing: [] }),
    appParams: () => ({ ...APP_BELIEVES }),
    write: async (params, meta) => { wrote.push({ params, meta }); return true; },
    ...over,
  };
  return { opts, wrote };
};

// ---- Which rows the dialog offers ------------------------------------------

test('the overwrite row is ABSENT when nothing has changed', () => {
  const rows = saveRows({ changed: false, slot: { bank: 3, preset: 5 } });
  assert.deepStrictEqual(rows.map((r) => r.value), ['computer'],
    'there is no slot to overwrite, so offering to is an instruction to do nothing');
});

test('the overwrite row is PRESENT when something has changed', () => {
  const rows = saveRows({ changed: true, slot: { bank: 3, preset: 5 } });
  assert.deepStrictEqual(rows.map((r) => r.value), ['hold', 'computer']);
});

test('the overwrite row names the real bank and preset', () => {
  const [hold] = saveRows({ changed: true, slot: { bank: 3, preset: 5 } });
  // PRESET, and a ·, because that is the instrument's own word and the app's
  // in nine other places. The spec said "Slot"; the spec was corrected.
  assert.strictEqual(hold.title, 'Overwrite Bank 3 · Preset 5');
  // THE SUB NAMES THE DESTINATION. It has been three things: 'Hold the button
  // on the Seven to confirm' (to 14 Nov), 'Holding the button on the Seven for
  // three seconds is what saves it' (to a61c7c3 this morning), and now this.
  // The first two described the GESTURE; Daniel knew he had to hold something
  // and did not know it replaced a preset.
  assert.strictEqual(hold.sub, 'overwrites the preset on the Seven');
  // LOWER CASE, no full stop: a fragment completing the title, not a second
  // statement. Asserted rather than left to a reviewer's eye, because the
  // instinct when editing copy is to capitalise a line that starts a row.
  assert.match(hold.sub, /^[a-z]/, 'it completes the title rather than restating it');
  assert.doesNotMatch(hold.sub, /\.$/, 'and it is not punctuated as a sentence');
  // AND NOT "confirm", ANYWHERE ON THE ROW — the word reverses the row's whole
  // point, since there is nothing the app did for the player to approve. There
  // is no store opcode; the hold is the only thing that saves anything.
  assert.doesNotMatch(hold.title, /confirm/i);
  assert.doesNotMatch(hold.sub, /confirm/i);
});

// ---- NO ROW OFFERS TO UPDATE, AND EVERY BUTTON ROW SAYS WHERE IT GOES ------
//
// Daniel, 28 Nov 2026: "it's already so hard to understand what all these
// choices mean." Two changes in one, swept over every shape the dialog takes:
// the update row is gone, and the rows that remain carry a destination.
//
// `canUpdate` AND `targetName` ARE PASSED ON PURPOSE in the shapes below,
// though `saveRows` no longer accepts them. **That is the regression most
// likely to be reintroduced** — by someone restoring what looks like a missing
// option — and a caller that still passes the old arguments is exactly what a
// half-done restoration looks like. Ignoring them is the assertion.
//
// TWO ASSERTIONS PER SHAPE, BECAUSE THERE ARE TWO MUTATIONS. A `sub` dropped
// from a row in saveRows is one; the `<span class="sv-row-s">` dropped from
// rowsHtml is the other, and neither catches the other — a row can carry a sub
// that nothing renders, and the markup can carry a span with nothing in it.
const SHAPES = [
  ['nothing changed', { changed: false, slot: { bank: 3, preset: 5 } }],
  ['a bank slot', { changed: true, slot: { bank: 3, preset: 5 } }],
  ['an unknown slot', { changed: true, slot: null }],
  ['Bank 1', { changed: true, slot: { bank: 1, preset: 1 } }],
  ['one of your own', {
    changed: true, slot: { bank: 3, preset: 5 }, canUpdate: true, targetName: 'Reed Piano',
  }],
  ['one of your own, on Bank 1', {
    changed: true, slot: { bank: 1, preset: 1 }, canUpdate: true, targetName: 'Reed Piano',
  }],
  ['one of your own, slot unknown', {
    changed: true, slot: null, canUpdate: true, targetName: 'Reed Piano',
  }],
];

for (const [name, args] of SHAPES) {
  // ~~`no row offers to update, whatever it is told`~~ STOOD HERE for one day
  // and is replaced by the door table below (29 Nov 2026). It pinned the
  // deletion of the update row; Daniel reversed that after testing on
  // hardware, so it would have been a green test of behaviour that had gone.
  //
  // WHAT IT PINNED THAT IS STILL TRUE is kept, because it is the reason the
  // dialog can save at all in three states where the Overwrite row is absent.
  // These SHAPES are all the Save patch door, which is the door that always
  // offers Patches.
  test(`the Patches row never disappears from Save patch: ${name}`, () => {
    const rows = saveRows(args);
    assert.ok(rows.length > 0, 'the shape offers something, or it proves nothing');
    assert.ok(rows.some((r) => r.value === 'computer'),
      'there is always somewhere to save — Bank 1, unplugged and slot-unknown included');
  });

  test(`every button row says where it goes: ${name}`, () => {
    const rows = saveRows(args);
    const buttons = rows.filter((r) => r.kind !== 'note');
    assert.ok(buttons.length > 0, 'the shape offers something, or it proves nothing');
    for (const r of buttons) {
      assert.strictEqual(typeof r.sub, 'string', `the ${r.value} row carries a second line`);
      assert.ok(r.sub.length > 0, `the ${r.value} row's second line says something`);
      assert.match(r.sub, /^[a-z]/, `the ${r.value} row's line is a fragment, not a sentence`);
    }
    // AND THE MARKUP RENDERS EVERY ONE. A sub on the row that the markup drops
    // is invisible on screen and perfectly green in the row assertions above,
    // which is why this is asserted in both places.
    const html = rowsHtml(rows);
    assert.strictEqual((html.match(/sv-row-s/g) || []).length, buttons.length,
      'one rendered sub per button row');
    for (const r of buttons) {
      assert.ok(html.includes(`<span class="sv-row-s">${r.sub}</span>`),
        `the ${r.value} row's line reaches the markup — got: ${html}`);
    }
  });
}

// ---- WHICH ROWS, BY DOOR AND BY ORIGIN (29 Nov 2026) -----------------------
//
// THE TWO DOORS ASK DIFFERENT QUESTIONS. Save patch asks "where do you want
// this?" and offers every applicable destination; the leave guard asks "don't
// lose this" and offers to put the edit back where it came from, plus Discard.
//
// ASSERTED AS A SET, NOT ROW BY ROW, AND THAT IS THE WHOLE POINT. A test that
// checks the rows PRESENT passes when an extra one appears — and an extra row
// is the entire bug this reversal is fixing, since the guard used to show the
// button's full list. `deepStrictEqual` on the token array pins the absences
// and the order together, so there is nowhere for a spare row to hide.
//
// THE GUARD + BACKUP CASE CARRIES A LIVE `slot` DELIBERATELY. It is the case
// that proves `slot` cannot decide this: it is non-null whenever Send PC is
// on, whatever the edit was made from, so without `fromDevice` this case
// would offer to overwrite a preset to somebody who had been editing a dated
// record of a day.
const DOORS = [
  ['guard + bank slot', {
    changed: true, fromNav: true, fromDevice: true, slot: { bank: 3, preset: 5 },
  }, ['hold', 'computer']],

  ['guard + a patch of your own', {
    changed: true, fromNav: true, fromDevice: false, slot: { bank: 3, preset: 5 },
    canUpdate: true, targetName: 'Reed Piano',
  }, ['update']],

  ['guard + a backup record', {
    changed: true, fromNav: true, fromDevice: false, slot: { bank: 3, preset: 5 },
    canUpdate: false,
  }, ['computer']],

  ['guard + Bank 1 slot', {
    changed: true, fromNav: true, fromDevice: true, slot: { bank: 1, preset: 1 },
  }, ['note', 'computer']],

  ['button + a patch of your own', {
    changed: true, fromNav: false, fromDevice: false, slot: { bank: 3, preset: 5 },
    canUpdate: true, targetName: 'Reed Piano',
  }, ['update', 'hold', 'computer']],

  ['button + bank slot', {
    changed: true, fromNav: false, fromDevice: true, slot: { bank: 3, preset: 5 },
  }, ['hold', 'computer']],
];

const tokens = (rows) => rows.map((r) => (r.kind === 'note' ? 'note' : r.value));

for (const [name, args, expected] of DOORS) {
  test(`the row set is exactly what the door asks for: ${name}`, () => {
    const rows = saveRows(args);
    assert.deepStrictEqual(tokens(rows), expected);
    // AND THE MARKUP OFFERS NOTHING MORE. A row the decision layer withheld
    // but the markup emits is answerable on screen, which is the same defect
    // one layer down.
    const html = rowsHtml(rows);
    for (const dest of ['update', 'hold', 'computer']) {
      const offered = expected.includes(dest);
      assert.strictEqual(html.includes(`data-sv="${dest}"`), offered,
        `the markup ${offered ? 'offers' : 'does NOT offer'} ${dest}`);
    }
  });
}

// THE GUARD'S PATCHES CASE IS THE ONE MOST LIKELY TO BE "FIXED" BACK, because
// one row looks like a mistake beside the button's three. Stated on its own so
// the reason is next to the assertion.
//
// WHY IT KEEPS NO COPY ROW while the bank case does: overwriting a SLOT needs
// a three-second hold that may never happen and that the app cannot detect, so
// a computer fallback earns its place beside it. Overwriting a PATCH is a file
// write that either happens or errors. One is a request, the other is an
// action.
test('the guard offers a patch of your own one row, and no copy', () => {
  const rows = saveRows({
    changed: true, fromNav: true, fromDevice: false, slot: { bank: 3, preset: 5 },
    canUpdate: true, targetName: 'Reed Piano',
  });
  assert.strictEqual(rows.length, 1, 'exactly one row');
  assert.strictEqual(rows[0].value, 'update');
  assert.strictEqual(rows[0].title, 'Overwrite “Reed Piano”');
  assert.ok(!rows.some((r) => r.value === 'computer'),
    'and no Save to Patches — a copy is a different request, not "don\'t lose this"');
});

// THE VERB IS THE SAME IN ALL THREE ROWS NOW. "Update" was the odd one out —
// the only row whose verb did not say something already there is replaced —
// and that is what the titles could not carry on their own.
test('every overwrite row says overwrite, and the destination is what differs', () => {
  const [update, hold] = saveRows({
    changed: true, fromNav: false, fromDevice: false, slot: { bank: 3, preset: 5 },
    canUpdate: true, targetName: 'Reed Piano',
  });
  assert.match(update.title, /^Overwrite /);
  assert.match(hold.title, /^Overwrite /);
  assert.notStrictEqual(update.title, hold.title, 'and they are not the same row');
  assert.strictEqual(update.sub, 'replaces the patch in your Patches tab');
  assert.strictEqual(hold.sub, 'overwrites the preset on the Seven');
  assert.ok(!/Update/.test(update.title), 'the word Update is gone from the title');
});

test('a patch with no name still gets a row that is not a blank quote', () => {
  const [update] = saveRows({
    changed: true, fromNav: true, fromDevice: false, canUpdate: true, targetName: '',
  });
  assert.strictEqual(update.title, 'Overwrite this patch');
  assert.doesNotMatch(update.title, /“”/, 'never an empty pair of quotes');
});

// THE BANK 1 NOTE IS NOT A SUB-HEAD, and neither of today's two commits took
// it. It is a `kind: 'note'` in the row's place — the only thing explaining why
// the Seven is missing from the list — and it has its own tests below. Pinned
// here because the note is the thing most easily swept up by an edit aimed at
// the row text, in either direction.
test('neither sub-head commit took the Bank 1 note with it', () => {
  const rows = saveRows({ changed: true, slot: { bank: 1, preset: 1 } });
  const notes = rows.filter((r) => r.kind === 'note');
  assert.strictEqual(notes.length, 1);
  assert.strictEqual(notes[0].text, BANK1_LOCKED);
  assert.match(rowsHtml(rows), /sv-note/, 'and it still renders');
});

// A name printed from a stale belief is an instruction to overwrite something
// the player did not mean — worse than naming nothing.
test('an unknown slot is NOT guessed at', () => {
  const [hold] = saveRows({ changed: true, slot: null });
  assert.strictEqual(hold.title, 'Overwrite the preset on your Seven');
  assert.doesNotMatch(hold.title, /Bank|Slot \d/, 'no number is invented');
});

// ---- Bank 1 is not a destination -------------------------------------------
//
// The Seven refuses a store into Bank 1 (owner-confirmed on hardware
// 2026-08-13). A hardware run of switch-patch-guard offered
// "Overwrite Bank 1 · Preset 1" anyway, which would have sent the player to
// hold a button for three seconds while the instrument declined — a save they
// would have had every reason to think had worked, in the one feature built
// because that exact loss happened twice.
// DESTINATIONS ONLY. Since 2026-11-15 the list can also carry a NOTE, which
// is not somewhere a patch can go — so the question "what is offered" is asked
// of the rows that offer something.
const destinations = (rows) => rows.filter((r) => r.kind !== 'note').map((r) => r.value);

test('Bank 1 is never offered as a destination, however changed the patch', () => {
  const rows = saveRows({ changed: true, slot: { bank: 1, preset: 1 } });
  assert.deepStrictEqual(destinations(rows), ['computer'],
    'only the computer, which is genuinely the only place a Bank 1 edit can go');
  assert.ok(!rows.some((r) => /Bank 1/.test(r.title || '')),
    'and Bank 1 is not named as somewhere to overwrite');
});

test('and it says why, in the row’s place', () => {
  // The gap used to be silent: the row vanished and the player was left to
  // work out where the Seven had gone (OPEN FOR DANIEL in docs/COPY.md until
  // 2026-11-15).
  const rows = saveRows({ changed: true, slot: { bank: 1, preset: 1 } });
  const notes = rows.filter((r) => r.kind === 'note');
  assert.strictEqual(notes.length, 1, 'exactly one note');
  assert.strictEqual(notes[0].text, BANK1_LOCKED);
  // IN THE ROW'S PLACE, not appended at the end: it explains the absence, so
  // it belongs where the absence is — above "Save to computer".
  const order = rows.map((r) => (r.kind === 'note' ? 'note' : r.value));
  assert.deepStrictEqual(order, ['note', 'computer']);
  // AND IT IS NOT A CONTROL. No value to answer the dialog with.
  assert.strictEqual(notes[0].value, undefined);
});

test('no note on a bank that CAN be written to', () => {
  const rows = saveRows({ changed: true, slot: { bank: 3, preset: 5 } });
  assert.ok(!rows.some((r) => r.kind === 'note'),
    'the explanation appears only where there is an absence to explain');
  assert.ok(destinations(rows).includes('hold'), 'and the Seven is offered instead');
});

test('the note is rendered as a note, not as a row', () => {
  const html = rowsHtml(saveRows({ changed: true, slot: { bank: 1, preset: 1 } }));
  // THE CONSTANT, NOT ITS SPELLING. This matched a fragment of the sentence
  // as worded on the day it was written and went red when Daniel chose a
  // different wording on 16 Nov 2026. What is load-bearing is that the note
  // carries THE Bank 1 sentence, whatever it currently says.
  assert.ok(html.includes(`<p class="sv-note">${BANK1_LOCKED}</p>`),
    `the note renders the shared Bank 1 sentence — got: ${html}`);
  // The properties that matter are the absences: a dialog of buttons with one
  // unclickable button in it would be worse than either.
  const noteTag = /<p class="sv-note">[^<]*<\/p>/.exec(html)[0];
  assert.ok(!/data-modal-choice/.test(noteTag), 'it cannot answer the dialog');
  assert.ok(!/data-sv/.test(noteTag), 'it names no destination');
  assert.ok(!/<button/.test(noteTag), 'and it is not a button');
});

test('the Bank 1 sentence has ONE definition, shared with the transfer runner', () => {
  // Daniel had written it three times; a fourth phrasing would have been a
  // fourth thing to keep in sync (2026-11-15). This fails if either side
  // starts holding its own copy.
  const runner = require('../src/transfer-runner');
  assert.strictEqual(typeof BANK1_LOCKED, 'string');
  assert.ok(BANK1_LOCKED.length > 0);
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'transfer-runner.js'), 'utf8');
  assert.ok(!src.includes(`'${BANK1_LOCKED}'`),
    'transfer-runner.js no longer holds its own copy of the sentence');
  assert.match(src, /BANK1_LOCKED/, 'it uses the shared one');
  assert.ok(runner, 'and it still loads');
});

// ~~'Bank 1 still offers the update row when there is a file to update'~~ —
// inverted 28 Nov 2026, and **INVERTED BACK 29 Nov 2026** with the row's
// return. The original reasoning was right all along and is restored in its
// own words: THE LOCK IS ON THE INSTRUMENT, not on the library. A patch of
// your own, open while the Seven happens to sit on a Bank 1 preset, is still
// yours to overwrite; only the hold is impossible.
//
// ASSERTED THREE WAYS IN TWO DAYS, which is worth saying plainly rather than
// hiding: the row was there, then gone, then back. What moved was Daniel's
// answer to whether the two Overwrite rows could be told apart — and the
// sub-heads that arrived with the deletion are what settled it, so the final
// state is not where it started.
test('Bank 1 still offers the overwrite-patch row when there is a file to overwrite', () => {
  const own = saveRows({
    changed: true, slot: { bank: 1, preset: 1 }, canUpdate: true, targetName: 'Reed Piano',
  });
  assert.deepStrictEqual(
    own.map((r) => (r.kind === 'note' ? 'note' : r.value)),
    ['update', 'note', 'computer']
  );
  assert.strictEqual(own[0].title, 'Overwrite “Reed Piano”');
  // AND THE NOTE IS STILL THE INSTRUMENT'S REFUSAL, sitting where the hold row
  // would be — not a comment on the patch above it.
  assert.strictEqual(own[1].text, BANK1_LOCKED);
  // THE LIBRARY FACT IS WHAT CHANGES THIS SHAPE, which is the point: a patch
  // that is not yours to overwrite gets the Bank 1 dialog without the row.
  const plain = saveRows({ changed: true, slot: { bank: 1, preset: 1 } });
  assert.deepStrictEqual(
    plain.map((r) => (r.kind === 'note' ? 'note' : r.value)),
    ['note', 'computer']
  );
});

// Every other bank is unaffected, so the guard cannot be a blanket refusal
// that happens to pass the test above.
for (const bank of [2, 3, 4]) {
  test(`Bank ${bank} is still offered`, () => {
    const rows = saveRows({ changed: true, slot: { bank, preset: 5 } });
    assert.ok(rows.some((r) => r.value === 'hold'), 'the hold row is there');
    assert.strictEqual(rows[0].title, `Overwrite Bank ${bank} · Preset 5`);
  });
}

// AND AN UNKNOWN SLOT IS STILL OFFERED. With Send PC off the app cannot tell
// which preset the Seven is on, so it cannot rule out Bank 1 — and refusing on
// a maybe would remove the Seven as a destination for everybody with that
// global switched off. Not knowing is not the same as knowing it is locked.
test('an unknown slot is still offered, since Bank 1 cannot be ruled out', () => {
  const rows = saveRows({ changed: true, slot: null });
  assert.ok(rows.some((r) => r.value === 'hold'));
});

// ~~'Save to computer'~~, with ~~'Adds it to your Patches library. The Seven
// is untouched'~~ under it. Both replaced 28 Nov 2026. The old title named the
// DEVICE; the new one names the place in this app the file appears, which is
// where the player goes looking for it.
test('the Patches row names the tab the file lands in, twice', () => {
  const rows = saveRows({ changed: true, slot: null });
  const computer = rows.find((r) => r.value === 'computer');
  assert.strictEqual(computer.title, 'Save to Patches');
  assert.strictEqual(computer.sub, 'saves a copy to the Patches tab');
  // 'a copy' IS THE PART THAT CANNOT BE DROPPED: it is the only place the
  // dialog now says this save does not touch the preset on the Seven. The old
  // sub said it outright ("The Seven is untouched"); this says it by naming
  // what the save makes instead.
  assert.match(computer.sub, /\bcopy\b/,
    'the one surviving statement that the Seven is left alone');
});

// ---- The update row is GONE (Daniel, 28 Nov 2026) --------------------------
//
// It was added on 14 Nov to fold a SECOND DIALOG into this one, and that part
// was right — the second dialog has not come back. The row was wrong:
// `Update “X”` and `Overwrite Bank N · Preset M` read as the same thing, and
// Daniel asked twice, of the built dialog, whether they were the same action.
//
// THE CONSEQUENCE IS PINNED HERE, NOT JUST THE ABSENCE: every save makes a
// copy, because there is no longer any way to overwrite an existing library
// patch. A test asserting only "no update row" would be satisfied by a build
// that had quietly grown a different way to do it.

test('ON THE SEVEN offers two rows, and neither writes a file in place', () => {
  const rows = saveRows({ changed: true, slot: { bank: 3, preset: 5 } });
  assert.deepStrictEqual(rows.map((r) => r.value), ['hold', 'computer']);
});

// ~~'an own patch offers three, update first'~~ — inverted 28 Nov, **INVERTED
// BACK 29 Nov** with the row. From Save patch an own patch offers three again,
// overwrite-patch first, and what IS open behind the dialog decides the set.
test('an own patch offers three from Save patch, the patch overwrite first', () => {
  const own = saveRows({
    changed: true, slot: { bank: 3, preset: 5 }, canUpdate: true, targetName: 'Reed Piano',
  });
  assert.deepStrictEqual(own.map((r) => r.value), ['update', 'hold', 'computer']);
  // AND IT IS NOT THE SAME DIALOG as a patch with nothing to write back to.
  // For one day it was — "byte for byte the same rows" was the assertion here
  // — and that sameness was the loss Daniel reversed: it meant no way to
  // replace a patch at all.
  const plain = saveRows({ changed: true, slot: { bank: 3, preset: 5 } });
  assert.deepStrictEqual(plain.map((r) => r.value), ['hold', 'computer']);
  assert.notDeepStrictEqual(own, plain, 'what is open behind the dialog decides the set');
});

// ~~'the update row names the patch it would write into'~~ and ~~'an unnamed
// patch does not render an empty pair of quotes'~~ — both retired with the
// row. The naming decision they pinned is kept in src/save-plan.js where
// anyone rebuilding the row would look: Daniel met the dialog it replaced
// while standing in Backups and could not tell which patch was the target
// (2026-08-22), so the row was named, with an unnamed fallback for a patch
// with no name.
//
// ~~'no row names the open patch, however loudly it is passed one'~~ —
// **INVERTED BACK 29 Nov 2026.** That assertion was the mirror of the two
// above and lived for one day. The naming decision is live again: Daniel met
// the dialog this replaced while standing in Backups and could not tell which
// patch was the target (2026-08-22), so the row is named.
//
// AND WHERE IT MUST NOT APPEAR IS NOW THE INTERESTING HALF. A name reaching a
// dialog that offers no patch overwrite is a row half-restored — the title
// built from `targetName` while the gate says no — so both directions are
// pinned in one test.
test('the patch overwrite names its file, and nothing else ever does', () => {
  const named = rowsHtml(saveRows({
    changed: true, slot: { bank: 3, preset: 5 }, canUpdate: true, targetName: 'Reed Piano',
  }));
  assert.match(named, /Reed Piano/, 'the row says which file it replaces');
  assert.strictEqual((named.match(/Reed Piano/g) || []).length, 1,
    'once — the sub names the TAB, not the file, so the name is not repeated');

  for (const [why, args] of [
    ['nothing changed, so there is nothing to write back',
      { changed: false, slot: { bank: 3, preset: 5 }, canUpdate: true, targetName: 'Reed Piano' }],
    ['a backup record cannot be rewritten',
      { changed: true, slot: { bank: 3, preset: 5 }, canUpdate: false, targetName: 'Reed Piano' }],
    ['and the guard on a bank slot is not offering the file at all',
      { changed: true, fromNav: true, fromDevice: true, slot: { bank: 3, preset: 5 },
        canUpdate: false, targetName: 'Reed Piano' }],
  ]) {
    assert.doesNotMatch(rowsHtml(saveRows(args)), /Reed Piano/, why);
  }
});

// Same rule as the overwrite row, for the same reason: with nothing changed
// there is nothing to write back. The only row left is the one that always is.
test('nothing changed leaves exactly one row, whatever else is true', () => {
  const rows = saveRows({ changed: false, slot: { bank: 3, preset: 5 } });
  assert.deepStrictEqual(rows.map((r) => r.value), ['computer']);
});

// ~~'the two computer destinations do not read the same'~~ — retired with the
// pair it compared. THE CONTRAST WAS THE POINT of the second sub variant:
// with `update` above it, both rows wrote to the computer and only WHICH FILE
// differed. There is nothing left to contrast with, so the variant went too.
//
// WHAT IS WORTH KEEPING is that this row does not change with its company. It
// used to: the sub was chosen on `canUpdate && changed`. A row that reads
// differently depending on what sits above it is a new version of the
// confusion that deleted the row.
test('the Patches row reads identically in every shape of the dialog', () => {
  const shapes = SHAPES.map(([, args]) => saveRows(args).find((r) => r.value === 'computer'));
  const [first] = shapes;
  for (const row of shapes) {
    assert.strictEqual(row.title, first.title);
    assert.strictEqual(row.sub, first.sub);
  }
});

// ---- What the save actually writes -----------------------------------------

// THE CENTRAL ONE. This is the whole change: the file carries what the
// instrument was holding, not what the app thought it had sent.
test('a save while connected writes the INSTRUMENT\'s values, not the app\'s copy', async () => {
  const { opts, wrote } = rig();
  assert.strictEqual(await decideSave(opts), 'saved');
  assert.strictEqual(wrote.length, 1);
  assert.deepStrictEqual(wrote[0].params, SEVEN_HOLDS);
  assert.notDeepStrictEqual(wrote[0].params, APP_BELIEVES,
    'the fixture must be able to tell these apart, or it proves nothing');
});

test('the same is true of the copy taken at the hold screen', async () => {
  const { opts, wrote } = rig({ ask: async () => 'hold' });
  assert.strictEqual(await decideSave(opts), 'saved');
  assert.deepStrictEqual(wrote[0].params, SEVEN_HOLDS);
  assert.strictEqual(wrote[0].meta.asNew, true,
    'insurance against a hold that does not happen is always a NEW patch');
});

// A copy taken at the hold is insurance, never an edit to the open file —
// writing it over one would be a second consequence nobody asked for. It is
// the ROW that decides now, so a hold cannot inherit "overwrite" from the view
// it was reached from.
test('the hold copy is a new patch wherever it was reached from', async () => {
  const { opts, wrote } = rig({ ask: async () => 'hold' });
  await decideSave(opts);
  assert.strictEqual(wrote[0].meta.asNew, true);
});

// THE ONLY ROW THAT WRITES AN EXISTING FILE. This used to be inferred from the
// view and then confirmed by a second dialog; it is a destination the player
// picks (Daniel, 14 Nov 2026).
test('"update" writes the open patch, and nothing else does', async () => {
  const { opts, wrote } = rig({ ask: async () => 'update' });
  assert.strictEqual(await decideSave(opts), 'saved');
  assert.strictEqual(wrote[0].meta.asNew, false);
  assert.deepStrictEqual(wrote[0].params, SEVEN_HOLDS,
    'and it writes the reading, like every other row');

  for (const answer of ['computer', 'hold']) {
    const r = rig({ ask: async () => answer });
    await decideSave(r.opts);
    assert.strictEqual(r.wrote[0].meta.asNew, true, `${answer} makes a new patch`);
  }
});

// Anything that is not one of the three destinations writes nothing. A fourth
// row added later without teaching decideSave about it must be inert rather
// than falling into whichever branch it resembles.
test('an answer that is not a destination is STAY', async () => {
  const { opts, wrote } = rig({ ask: async () => 'overwrite' });
  assert.strictEqual(await decideSave(opts), 'stay');
  assert.strictEqual(wrote.length, 0);
});

// A PARTIAL READ WRITES NOTHING. Daniel moves the one USB cable between this
// app and his JUNO-X rig, so losing the instrument mid-read is ordinary. A
// patch holding sixty fresh values and fifty stale ones, saved under a name,
// is worse than no file: nothing afterwards can tell it from a real one.
test('a read that could not be finished writes NO file at all', async () => {
  const { opts, wrote } = rig({ readBuffer: async () => null });
  assert.strictEqual(await decideSave(opts), 'stay');
  assert.deepStrictEqual(wrote, [], 'nothing was written');
});

test('a failed read at the hold screen writes nothing either', async () => {
  const { opts, wrote } = rig({ ask: async () => 'hold', readBuffer: async () => null });
  assert.strictEqual(await decideSave(opts), 'stay');
  assert.deepStrictEqual(wrote, []);
});

// It must NOT silently fall back to the app's copy, which would turn a lost
// cable into a file that looks exactly like a real reading.
test('a failed read does not quietly fall back to what the app has', async () => {
  const { opts, wrote } = rig({ readBuffer: async () => null });
  await decideSave(opts);
  assert.ok(!wrote.some((w) => JSON.stringify(w.params) === JSON.stringify(APP_BELIEVES)),
    'the app\'s copy must never stand in for a reading that failed');
});

// ---- Offline is not a failure, but it IS a different save -------------------

test('with nothing connected the save writes what the app has, and says which', async () => {
  const v = await valuesToWrite({
    connected: false,
    readBuffer: async () => { throw new Error('must not be asked'); },
    appParams: () => ({ ...APP_BELIEVES }),
  });
  assert.deepStrictEqual(v.params, APP_BELIEVES);
  assert.strictEqual(v.fromInstrument, false,
    'the caller has to be able to tell the two saves apart');
});

test('a connected save is marked as coming from the instrument', async () => {
  const v = await valuesToWrite({
    connected: true,
    readBuffer: async () => ({ params: { ...SEVEN_HOLDS } }),
    appParams: () => ({ ...APP_BELIEVES }),
  });
  assert.strictEqual(v.fromInstrument, true);
});

// Keys the DEVICE did not report travel out to be named, never back-filled
// from the app's copy — that is a partial read wearing a quieter coat.
test('parameters the instrument never reported are carried out as missing', async () => {
  const { opts, wrote } = rig({
    readBuffer: async () => ({ params: { rho_tp: 9 }, missing: ['veq_vol', 'rho_atk'] }),
  });
  await decideSave(opts);
  assert.deepStrictEqual(wrote[0].meta.missing, ['veq_vol', 'rho_atk']);
  assert.strictEqual(wrote[0].params.veq_vol, undefined,
    'absent, not filled in from what the app believed');
});

// ---- Leaving -----------------------------------------------------------------

test('"discard and leave" leaves, and writes nothing', async () => {
  const { opts, wrote } = rig({ ask: async () => 'leave' });
  assert.strictEqual(await decideSave(opts), 'leave');
  assert.deepStrictEqual(wrote, []);
});

// Discarding is the one move here that cannot be walked back, so it takes a
// deliberate press — never an Escape, never a stray click on the backdrop.
test('dismissing the dialog means STAY, not discard', async () => {
  const { opts, wrote } = rig({ ask: async () => null });
  assert.strictEqual(await decideSave(opts), 'stay');
  assert.deepStrictEqual(wrote, []);
});

// The tick box is the whole protection against a hold that never happens. If
// it was cleared deliberately, there is nothing left for the app to do.
test('clearing the tick box writes nothing', async () => {
  const { opts, wrote } = rig({ ask: async () => 'hold', holdScreen: async () => false });
  assert.strictEqual(await decideSave(opts), 'stay');
  assert.deepStrictEqual(wrote, []);
});

test('a write that refuses reports stay rather than claiming a save', async () => {
  const { opts } = rig({ write: async () => false });
  assert.strictEqual(await decideSave(opts), 'stay');
});

// The buffer is not read until a row has been picked: the read costs ~1.3s and
// the dialog has to open instantly.
test('nothing is read from the instrument until a choice is made', async () => {
  let reads = 0;
  const { opts } = rig({
    ask: async () => null,
    readBuffer: async () => { reads++; return { params: {} }; },
  });
  await decideSave(opts);
  assert.strictEqual(reads, 0);
});
