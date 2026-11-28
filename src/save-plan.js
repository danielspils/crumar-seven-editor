'use strict';

// SAVING WHAT YOU HEAR — the decision, apart from the dialog and the store.
//
// WYHIWYG. Daniel, 14 Nov 2026: "What I'm hearing is what I want to save .. so
// it shouldn't matter if it's partly programmed in the app and partly on the
// Seven." Save used to write the app's own copy of the patch, which is a
// BELIEF — the values it sent, plus whatever panel moves it managed to follow.
// A belief is not what is sounding. So a save reads the edit buffer off the
// instrument and writes THAT.
//
// It lives here, injected, for the same reason src/send-choice.js does: none
// of it is reachable from a UI scenario without a connected Seven, because a
// live session needs the cable. The branches nobody would think to try by hand
// — losing the instrument half way through the read, the device reporting
// fewer parameters than the schema has, the tick box being cleared — are
// exactly the ones that lose work, and this is where they get pinned in
// `npm test`.
//
// Two rules are worth stating before the code, because every function here is
// one of them:
//
//   1. WHAT IS WRITTEN IS WHAT WAS READ. Never the app's copy, whenever there
//      is an instrument to ask.
//   2. A READ THAT DID NOT FINISH WRITES NOTHING. Not a shorter patch, not a
//      blend of fresh and stale values — nothing. A file holding sixty read
//      values and fifty remembered ones is worse than no file, because nothing
//      afterwards can tell it from a real one.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SevenSavePlan = api;
})(typeof window !== 'undefined' ? window : null, function () {
  // WHICH ROWS THE DIALOG OFFERS.
  //
  // THE ONE SENTENCE ABOUT BANK 1, DEFINED ONCE (Daniel, 2026-11-15).
  //
  // He had written it three times already — transfer-runner.js held three
  // copies of the same literal — and the save dialog needed a fourth place to
  // say it. His call was to reuse the words rather than invent a variant, so
  // this is the definition and transfer-runner takes its three from here.
  // The direction is deliberate: this is user-facing COPY, and a runner that
  // happens to need the same words should not be the thing that owns them.
  // DANIEL'S WORDING, 16 Nov 2026, and the ONE place this fact is written.
  // It is his 16 Aug 2026 tab-lock tooltip with "can not" corrected to
  // "cannot" — his call, today.
  //
  // It replaced two phrasings that said the same thing differently: this
  // note, which read "Bank 1 holds the factory presets and cannot be written
  // to.", and the tab-lock tooltip in app.js, which had its own copy. Two
  // sentences for one fact is how an inventory starts implying there are two
  // rules. app.js now reads this constant rather than keeping its own.
  //
  // It says WHOSE decision it is, which the other phrasing did not: Crumar
  // reserves the bank, so the app is reporting the instrument's behaviour
  // rather than announcing a rule of its own.
  const BANK1_LOCKED = 'Crumar reserves Bank 1 for its 8 models — they cannot be overwritten.';

  // AND A SECOND SENTENCE, FOR A SECOND JOB (Daniel, 17 Nov 2026).
  //
  // The entry above says there must be ONE sentence for one fact, and this
  // does not contradict it: these two sentences do two different things, and
  // the distinction is which QUESTION each answers.
  //
  // BANK1_LOCKED answers "why can I not do the thing I just tried" — it is a
  // REFUSAL, and it appears at the moment of one: where the Seven row would
  // have been in the save dialog, on the locked tab's tooltip, and in the
  // transfer runner's three refusals. It names the consequence ("cannot be
  // overwritten") because that is what the player has just run into.
  //
  // BANK1_FOOT answers "what is this bank" — it is a DESCRIPTION, sitting
  // quietly under Bank 1's eight rows whether or not anybody tried anything.
  // Putting the refusal there instead would tell every player looking at the
  // factory presets that they cannot overwrite something they were not
  // attempting to overwrite, which is how a warning becomes furniture.
  //
  // BOTH ARE DEFINED HERE, which is the part that matters and the part the
  // 16 Nov commit established: the fact is Crumar's and the app states it,
  // so the words live in one file and every surface reads them. Two
  // phrasings in one place is a decision; two phrasings in two files is the
  // drift that commit ended.
  // NO FULL STOP, and it is deliberate rather than an oversight (Daniel,
  // 17 Nov 2026). This is a LABEL, not a sentence in prose: it sits in
  // #fresh-line beside "as of last backup · yesterday", which has no stop
  // either, in 10px uppercase. A period in a line of small caps reads as a
  // speck. BANK1_LOCKED keeps its stop because it appears in dialog bodies
  // and tooltips, where it genuinely is a sentence.
  const BANK1_FOOT = 'Bank 1 is reserved for Crumar models';

  // The overwrite row is ABSENT with nothing changed: there is no slot to
  // overwrite, and a row offering to replace a preset with its own contents is
  // an instruction to do nothing. With changes it is present — and it is NOT a
  // save button and must not read like one, because the app cannot write a
  // slot on the Seven at all. There is no store opcode; only the player's
  // three-second hold does it. So the row can only tell him to hold, which is
  // why the hold is named in the row itself rather than hidden behind a click.
  //
  // The slot is named ONLY when it is known. The hold overwrites whichever
  // preset the instrument is sitting on — not the one on screen — so a name
  // printed from a stale belief is an instruction to overwrite something the
  // player did not mean. Worse than naming nothing.
  // EVERY ROW IS A DESTINATION, and the count varies by where you are: two in
  // ON THE SEVEN, three in Patches. Settled by Daniel, 14 Nov 2026.
  //
  // The third row is `update`, and it is here because the question it asks used
  // to be a SECOND DIALOG. Choosing "save to computer" on one of your own
  // patches opened "write these values into X, or keep it and save them as a
  // separate patch" — so an ordinary save met two dialogs in a row, which is
  // the confusion this whole feature exists to remove. Daniel: "'update this
  // patch' is the common want in Patches that the modal currently cannot
  // serve."
  //
  // `update` is offered only when there is a file to update and updating it is
  // allowed — never for a bank slot, which has no file behind it, and never
  // for a backup record or a Bank 1 donor. Those two refusals are the caller's
  // to decide (audition.js canUpdate) because they are facts about the library;
  // this function only lays out what it is told is possible.
  //
  // NO SUB-HEADS, SINCE 28 NOV 2026. Every row carried a second line
  // explaining itself. All three are gone — Daniel: "It's too much to mull
  // over ... and clicking those buttons brings us to the next steps."
  //
  // THE ARGUMENT THEY WERE BUILT ON WAS NOT WRONG, and it is worth keeping
  // straight. docs/save-what-you-hear.md §1: the two confusable labels appear
  // together ONLY inside this dialog, and the sentences were what kept them
  // apart. What changed is the price — three stacked paragraphs in front of
  // somebody who has already decided, at the one moment they are trying to get
  // back to playing. The titles name the destinations; each row's own next
  // screen says the rest.
  //
  // THE REMOVED WORDING IS KEPT AT EACH ROW, struck rather than deleted
  // (CLAUDE.md, "HOW TO RETIRE AN ENTRY: STRIKE THE CLAIM, KEEP THE
  // MEASUREMENT"). A future reader proposing to add an explanatory line back
  // needs to find out it was tried, and by whose call it went.
  //
  // THE BANK 1 NOTE IS NOT ONE OF THEM. `BANK1_LOCKED` is a `kind: 'note'`,
  // not a button sub-head — it is the only thing explaining why the Seven is
  // missing from the list, and it was added deliberately on 15 Nov after
  // docs/COPY.md flagged that gap. It stays.
  function saveRows({ changed, slot = null, canUpdate = false, targetName = '' }) {
    const rows = [];
    // NOTHING CHANGED MEANS NOTHING TO WRITE BACK. A row offering to update a
    // patch with its own contents is an instruction to do nothing, exactly as
    // the overwrite row below would be.
    if (changed && canUpdate) {
      rows.push({
        value: 'update',
        // THE SUB IS GONE (28 Nov 2026): 'Writes these values into the patch
        // you have open'. It answered "which file" — and the title below
        // already answers it, by name, which is what the next comment is
        // about. So this is the removal that loses nothing: the sentence was a
        // second telling of the line it sat under.
        //
        // NAMED, because this dialog is reached from several views and Daniel
        // once met the old version of this question while standing in Backups
        // and could not tell which patch was the target (2026-08-22). The
        // unnamed fallback exists for a patch with no name, not as a choice.
        title: targetName ? `Update “${targetName}”` : 'Update this patch',
      });
    }
    // BANK 1 CANNOT BE STORED TO, so it is never offered as a destination.
    //
    // The Seven refuses a store into Bank 1 outright — owner-confirmed on
    // hardware 2026-08-13, and it is why Bank 1 is the only place the factory's
    // own numbers are readable. The transfer runner blocks it, and the app
    // blocks it as a destination in three other places. This flow did not: a
    // hardware run of switch-patch-guard offered "Overwrite Bank 1 · Preset 1"
    // on a real instrument.
    //
    // That is this feature's own failure mode, pointed back at itself. Daniel
    // lost two patches on 13 Nov by hunting for a way to save, and the row
    // would have sent him to hold a button for three seconds while the
    // instrument quietly refused — a save he would have every reason to
    // believe had worked.
    //
    // ABSENT, not disabled — and SINCE 2026-11-15 a note takes its place.
    //
    // Leaving the gap unexplained was flagged OPEN FOR DANIEL in docs/COPY.md:
    // a player who pressed Save while sitting on Bank 1 saw only "Save to
    // computer" and was never told why the Seven was not on the list. Still
    // not a row and still not disabled — it is a NOTE, in the position the row
    // would have had, so it reads as the reason there are fewer options rather
    // than as a warning about something they did.
    //
    // THE SENTENCE IS NOT A NEW ONE. Daniel had already written it three
    // times; a fourth phrasing would have been a fourth thing to keep in step.
    // BANK1_LOCKED is that one string, and transfer-runner.js now takes its
    // three copies from here rather than holding its own.
    const slotIsWritable = !slot || slot.bank !== 1;
    if (changed && !slotIsWritable) {
      rows.push({ kind: 'note', text: BANK1_LOCKED });
    }
    if (changed && slotIsWritable) {
      rows.push({
        value: 'hold',
        // PRESET, with a ·, because that is what the instrument prints on its
        // own panel and what the other nine places in this app say. "Slot" was
        // the spec's word (docs/save-what-you-hear.md §3, corrected 14 Nov) and
        // it made this flow the only place in the app using it — the modal and
        // the hold screen would say Slot while the library row the save lands
        // in says Preset, which is the confusion this feature exists to remove.
        title: slot
          ? `Overwrite Bank ${slot.bank} · Preset ${slot.preset}`
          : 'Overwrite the preset on your Seven',
        // THE SUB IS GONE (28 Nov 2026): 'Holding the button on the Seven for
        // three seconds is what saves it'. Two decisions were recorded in that
        // wording and both are kept here as a record of what was tried:
        //
        //   NOT "to confirm". It read 'Hold the button on the Seven to
        //   confirm' until 14 Nov 2026. "Confirm" reads as the app having
        //   saved and the player approving, and this row exists because the
        //   opposite is true — there is no store opcode, so the hold is the
        //   only thing that saves anything.
        //
        //   THE HOLD WAS NAMED IN THE ROW rather than hidden behind the click,
        //   which docs/save-what-you-hear.md §3 gives as the reason the line
        //   existed at all: "hey dude, you have to save this on the damn Seven
        //   ... let me show you how!"
        //
        // WHY IT IS SAFE TO LOSE: the instruction is given on the NEXT SCREEN,
        // by modal-panel.js — `Hold for 3 seconds.` beside the panel drawing,
        // with `Your Seven lights will run indicating the sound is saved.`
        // under it — and it stays up for the whole hold. The chooser was
        // previewing it. What the row still must not do is read like a save
        // button, and the title carries that on its own: it says Overwrite,
        // and the word "confirm" appears nowhere on it. A test asserts that.
      });
    }
    rows.push({
      value: 'computer',
      title: 'Save to computer',
      // BOTH SUBS ARE GONE (28 Nov 2026) — this row had two:
      //
      //   alone: 'Adds it to your Patches library. The Seven is untouched'
      //   under `update`: 'Keeps this patch and saves these values as a
      //   separate one'
      //
      // THE CONTRAST WAS THE POINT, and that is the part worth keeping as a
      // record. With `update` above it, both rows write to the computer and
      // the only difference is WHICH FILE, so the second variant existed to
      // name that difference. The words were the ones the dialog this replaced
      // already used, and Daniel had read those.
      //
      // AND THIS IS THE ONE REMOVAL THAT DROPS SOMETHING, said plainly rather
      // than smoothed over: no later screen repeats "the Seven is untouched".
      // What carries the distinction now is the pair of titles — a named file
      // (`Update “Reed Piano”`) against an unnamed destination (`Save to
      // computer`) — and a test pins that they cannot come to read the same,
      // because that pair is the one Daniel could not tell apart in the first
      // place. Removing the line was his call; the exposure is recorded here
      // rather than argued with.
    });
    return rows;
  }

  // The rows as markup, here rather than in audition.js so a UI scenario can
  // render exactly what the player sees instead of a replica of it. A replica
  // cannot fail when the real one breaks, which is the only failure a layout
  // scenario exists to catch (CLAUDE.md, 2026-08-23).
  const esc = (v) =>
    String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // TWO ATTRIBUTES, TWO JOBS, and the second one is not decoration.
  //
  //   data-sv            WHICH destination this row means — read by the caller
  //   data-modal-choice  that clicking it ANSWERS the dialog — read by modal.js
  //
  // This dialog has no affirmative button on purpose, so without the second
  // attribute a row click records the choice and settles nothing: the dialog
  // stays open and the player's click appears to do nothing, which is exactly
  // what Daniel reported on 2026-11-14. Letting modal.js settle on a marked
  // choice means a dialog built out of rows cannot be left unanswerable by a
  // caller that forgot to wire it up.
  // A NOTE IS NOT A ROW, and the markup says so rather than relying on styling
  // to carry it: no button, no data-sv, no data-modal-choice. Clicking it
  // answers nothing because there is nothing on it to answer with — which is
  // the property that matters, since a dialog of buttons with one unclickable
  // button in it would be the worst of both.
  //
  // ONE SPAN PER ROW SINCE 28 NOV 2026. There was a second,
  // `<span class="sv-row-s">`, carrying the sub-head — see saveRows above for
  // whose call that was and what each row said. It is removed rather than left
  // to render an empty element, because `esc(undefined)` prints the literal
  // word "undefined" and a conditional span would be machinery inviting the
  // line back.
  //
  // THE CONSEQUENCE, so nobody meets it as a surprise: a `sub` put back on a
  // row would now be silently dropped here rather than appearing on screen.
  // `test/save-plan.test.js` asserts in both places — that no row carries a
  // `sub` at all, and that this markup emits no `sv-row-s` — so either half of
  // that mutation goes red.
  //
  // AND `.sv-row-s` IN src/index.html IS NOW DEAD CSS, with a comment above it
  // still saying the sentence "is never optional and never truncated", which
  // is no longer true of anything. It is left for its own commit rather than
  // swept into this one: that file was held by another session with an
  // uncommitted change in it on the day this landed, and a pathspec commit
  // cannot take half a file (CLAUDE.md, "`git add -A` IS NOT YOURS TO RUN
  // HERE").
  const rowsHtml = (rows) =>
    '<div class="sv-rows">' + rows.map((r) => (
      r.kind === 'note'
        ? `<p class="sv-note">${esc(r.text)}</p>`
        : `<button type="button" class="sv-row" data-sv="${esc(r.value)}" data-modal-choice>`
          + `<span class="sv-row-t">${esc(r.title)}</span></button>`
    )).join('') + '</div>';

  // WHAT THE SAVE WRITES.
  //
  // Connected -> the instrument's buffer. `readBuffer` returning null means it
  // could not be finished, and the answer is null all the way out: the caller
  // writes nothing and says why.
  //
  // NOT connected -> the app's copy, which is a different save and has to be
  // presented as one. There is nothing to ask, so this is not a failure; it is
  // a file that records the app's view rather than a reading, and the same
  // words meaning two different things depending on a cable is the shape of
  // bug this project keeps finding.
  async function valuesToWrite({ connected, readBuffer, appParams }) {
    if (!connected) return { params: { ...appParams() }, fromInstrument: false };
    const read = await readBuffer();
    if (!read || !read.params) return null;
    return { params: read.params, missing: read.missing || [], fromInstrument: true };
  }

  // THE WHOLE FLOW.
  //
  //   ask()        -> 'update' | 'hold' | 'computer' | 'leave' | null (dismissed)
  //   holdScreen() -> true when "Also save a copy to Patches" was left ticked
  //   write(params, { asNew }) -> true when a patch was written
  //
  // Returns 'saved', 'leave' (discard and go) or 'stay'.
  //
  // DISMISSING MEANS STAY, from both entry points. Discarding is the one move
  // here that cannot be walked back, so it takes a deliberate press — never an
  // Escape, never a stray click on the backdrop.
  // The three destination rows. Anything else — a dismissal, a stray click, a
  // value a future row adds without teaching this function about it — is STAY,
  // which is the answer that writes nothing and loses nothing.
  const DESTINATIONS = ['update', 'hold', 'computer'];

  async function decideSave({
    connected, ask, holdScreen, readBuffer, appParams, write,
  }) {
    const answer = await ask();
    if (answer === 'leave') return 'leave';
    if (!DESTINATIONS.includes(answer)) return 'stay';

    // THE HOLD IS THE PLAYER'S, AND IT MAY NOT HAPPEN. The tick box is the
    // whole protection against that, which is why it is ticked by default:
    // unticked it is a step he would skip in exactly the moment he needs it.
    // Cleared deliberately, there is nothing left for this app to do — the
    // instruction has been read and the keeping is his.
    if (answer === 'hold' && !(await holdScreen())) return 'stay';

    const values = await valuesToWrite({ connected, readBuffer, appParams });
    if (!values) return 'stay';

    // ONLY `update` WRITES AN EXISTING FILE, and it is the row the player
    // pressed rather than something inferred from which view they are in. That
    // inference is what this replaces: `savesAsNew` worked out the destination
    // from the view and then a second dialog asked anyway.
    //
    // A COPY TAKEN AT THE HOLD IS ALWAYS A NEW PATCH, whatever view it was
    // reached from. It exists because the hold may not happen — a record of
    // this moment, taken as insurance — and writing it over whatever file is
    // open would be a second consequence nobody asked for.
    const asNew = answer !== 'update';
    return (await write(values.params, { asNew, missing: values.missing || [] }))
      ? 'saved'
      : 'stay';
  }

  return { saveRows, rowsHtml, valuesToWrite, decideSave, BANK1_LOCKED, BANK1_FOOT };
});
