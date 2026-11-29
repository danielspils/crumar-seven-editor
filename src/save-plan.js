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
  // three-second hold does it.
  //
  // ~~So the row can only tell him to hold, which is why the hold is named in
  // the row itself rather than hidden behind a click.~~ NO LONGER TRUE as of
  // 28 Nov 2026. The row carries a sub-head again, and it names the
  // DESTINATION rather than the mechanism — 'overwrites the preset on the
  // Seven', with no mention of holding anything. The instruction is given on
  // the next screen by modal-panel.js, which is where it was all along; the
  // chooser was previewing it. What the row must still never do is read like a
  // save button the app honours, and the title carries that: it says
  // Overwrite, and "confirm" appears nowhere on it. A test asserts that.
  //
  // The slot is named ONLY when it is known. The hold overwrites whichever
  // preset the instrument is sitting on — not the one on screen — so a name
  // printed from a stale belief is an instruction to overwrite something the
  // player did not mean. Worse than naming nothing.
  // EVERY ROW IS A DESTINATION, and there are now at most TWO: the instrument
  // and Patches. ~~The count varies by where you are: two in ON THE SEVEN,
  // three in Patches. Settled by Daniel, 14 Nov 2026.~~ The third row is gone
  // — see below.
  //
  // ---- THE UPDATE ROW IS DELETED (Daniel, 28 Nov 2026) ---------------------
  //
  // `Update “X”` and `Overwrite Bank N · Preset M` READ AS THE SAME THING. One
  // writes a file in Patches, the other writes the instrument's memory, and no
  // wording tried made that legible at a glance. Daniel asked twice, of the
  // built dialog, whether "Update Nada Clav" and "Overwrite Bank 3 · Preset 6"
  // were the same action — which is the question the row was added to answer.
  //
  // THE CONSEQUENCE, because it is a real loss and not an oversight:
  // **THERE IS NO LONGER ANY WAY TO OVERWRITE AN EXISTING LIBRARY PATCH.**
  // Every save makes a copy. That is accepted, not overlooked.
  //
  // WHAT THE ROW WAS FOR, kept because the need was real and may come back in
  // some other shape: the question it asked used to be a SECOND DIALOG.
  // Choosing "save to computer" on one of your own patches opened "write these
  // values into X, or keep it and save them as a separate patch", so an
  // ordinary save met two dialogs in a row. Daniel, 14 Nov 2026: "'update this
  // patch' is the common want in Patches that the modal currently cannot
  // serve." Folding it in was right about the two dialogs and wrong about the
  // row; the second dialog has not come back.
  //
  // Its gating is still worth knowing if anyone rebuilds it: it was offered
  // only where there was a file to update and updating it was allowed — never
  // a bank slot, which has no file behind it, and never a backup record or a
  // Bank 1 donor. Those refusals were the caller's (audition.js `canUpdate`),
  // because they are facts about the library.
  //
  // ---- SUB-HEADS, AGAIN, SAYING SOMETHING ELSE -----------------------------
  //
  // THIS PARTLY REVERSES A COMMIT FROM EARLIER THE SAME DAY, DELIBERATELY, and
  // it is a correction rather than a flip-flop. The distinction is what the
  // second line is FOR:
  //
  //   GONE, a61c7c3, 28 Nov 2026 — sub-heads explaining the MECHANISM.
  //   'Holding the button on the Seven for three seconds is what saves it'.
  //   Daniel: "It's too much to mull over ... and clicking those buttons
  //   brings us to the next steps." Correct: the mechanism is given on the
  //   next screen, so the chooser was previewing it.
  //
  //   BACK, this commit — sub-heads naming the DESTINATION. 'overwrites the
  //   preset on the Seven' / 'saves a copy to the Patches tab'. Daniel: "it's
  //   already so hard to understand what all these choices mean." The titles
  //   alone did not tell him WHERE each row put the sound, which is the one
  //   thing he needed and the one thing the old sentences did not say.
  //
  // So stripping the mechanism did not create this problem; it uncovered it.
  // The removed row is the other half — the pair he could not tell apart is
  // gone, and what is left says where it goes.
  //
  // BOTH SUBS ARE LOWER CASE, as written. They are fragments completing the
  // title, not sentences: "Save to Patches / saves a copy to the Patches tab"
  // reads as one line broken in two. A capital and a full stop would make them
  // two statements, which is the stacked-paragraph weight that went this
  // morning.
  //
  // ---- THE TWO-ROW SHAPE IS EXPECTED, AND SO IS THE ONE-ROW SHAPE ----------
  //
  // On Bank 1, unplugged, or with the slot unknown, the Overwrite row is
  // ABSENT and the dialog is Save to Patches plus Discard. Daniel agreed to
  // that explicitly. **Nobody should restore the "missing" row** — it is
  // missing because the Seven will not take the save, and the Bank 1 case says
  // so in a note.
  //
  // THE PATCHES ROW IS THE ONE THAT NEVER DISAPPEARS, and that is the property
  // that matters: the dialog must still be able to save in all three of those
  // states, so the row that is always available is the one that does not
  // depend on the instrument.
  //
  // ---- ~~THE ROWS ARE THE SAME FROM BOTH DOORS~~ ---------------------------
  //
  // **NO LONGER TRUE as of 29 Nov 2026.** Kept rather than deleted, because
  // the argument it makes is a good one and the next person to meet a
  // `fromNav` branch in here deserves to know it was considered:
  //
  //   ~~`openSaveFlow` serves the Save button and the navigate-away guard.
  //   Only `denyLabel` and `cancelLabel` differ on `fromNav`. There is no
  //   `fromNav` branch in here and there must not be one: the question "where
  //   does this sound go" has the same answer whichever click asked it, and
  //   two row sets is two things to keep in step for no gain.~~
  //
  // WHAT IT GOT WRONG was the premise, not the reasoning: the two doors are
  // not asking the same question. Save patch asks "where do you want this?".
  // The guard asks "don't lose this", and the answer to that is where the edit
  // CAME FROM — which the app already knows and should not make the player
  // work out while being interrupted. Two row sets is two things to keep in
  // step, and that cost is now paid on purpose. The composition at the bottom
  // of `saveRows` is in one place for exactly that reason.
  //
  // THE BANK 1 NOTE IS NOT A SUB-HEAD. `BANK1_LOCKED` is a `kind: 'note'` —
  // the only thing explaining why the Seven is missing from the list, added
  // deliberately on 15 Nov after docs/COPY.md flagged that gap. It stays, and
  // it survived both of today's commits.
  function saveRows({
    changed,
    slot = null,
    canUpdate = false,
    targetName = '',
    fromNav = false,
    fromDevice = false,
  }) {
    // EACH ROW IS DEFINED ONCE AND THE TWO DOORS COMPOSE THEM (29 Nov 2026).
    // The alternative was one sequence of pushes with door clauses added to
    // each condition, and this file has already watched that go wrong
    // elsewhere in the app — "each fix added a clause" is how the arrow-key
    // ownership bug survived two releases. Two copies of a row's copy is the
    // other way to get it wrong, so neither: one definition per row, and the
    // composition at the bottom reads like the table in the brief.
    const slotIsWritable = !slot || slot.bank !== 1;

    // ~~THE UPDATE ROW WAS DELETED 28 Nov 2026~~ — **AND IS BACK, 29 Nov
    // 2026, AFTER DANIEL TESTED THE DIALOG ON HARDWARE.** This is a REVERSAL
    // of part of `37a707a`, and it is a correction built on that commit
    // rather than an undo of it.
    //
    // WHY IT WENT: "Update 'X'" and "Overwrite Bank N · Preset M" read as the
    // same action, and no wording tried made the difference legible at a
    // glance — one writes a file in Patches, the other writes the
    // instrument's memory.
    //
    // WHY THAT REASON NO LONGER HOLDS: the destination sub-heads added in the
    // SAME commit are what makes them legible. The rows now say where the
    // sound goes — "replaces the patch in your Patches tab" against
    // "overwrites the preset on the Seven" — which is the distinction the
    // titles alone could not carry. So the fix for the confusion arrived
    // beside the deletion, and only the deletion turned out to be the part
    // that was not needed.
    //
    // AND THE COST OF LEAVING IT OUT WAS REAL: there was NO WAY TO REPLACE A
    // PATCH. Every save made a copy. That was recorded as an accepted loss
    // rather than an oversight, and a day of using it settled that it was not
    // acceptable.
    //
    // ~~`title: targetName ? 'Update “${targetName}”' : 'Update this patch'`~~
    // IT IS "OVERWRITE" NOW, not "Update", so all three rows name the same
    // act in the same word and differ only in the destination — which is the
    // whole lesson of the deletion. "Update" was the odd one out: it was the
    // only row whose verb did not say that something already there is being
    // replaced.
    //
    // IT IS STILL NAMED, because this dialog is reached from several views and
    // Daniel met the version of this question it replaced while standing in
    // Backups and could not tell which patch was the target (2026-08-22). The
    // unnamed fallback is for a patch with no name, not a choice.
    //
    // AND NOTHING CHANGED STILL MEANS NOTHING TO WRITE BACK — gated on
    // `changed` for the same reason the overwrite row below is: a row
    // offering to update a patch with its own contents is an instruction to
    // do nothing.
    const updateRow = () => ({
      value: 'update',
      title: targetName ? `Overwrite “${targetName}”` : 'Overwrite this patch',
      // NO CONFIRMATION ON THIS ONE (Daniel, 29 Nov 2026): "Discard is the way
      // out, and a confirmation on top of a confirmation is how people stop
      // reading." So this row writes the file when it is pressed. That is
      // safe in a way the row below is not, and the asymmetry is explained
      // where the two doors are composed.
      sub: 'replaces the patch in your Patches tab',
    });
    //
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
    const bank1Note = () => ({ kind: 'note', text: BANK1_LOCKED });
    const holdRow = () => (
      {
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
        // THE SUB NAMES THE DESTINATION, not the mechanism, and the word
        // "overwrites" is doing the work: this row is the only one that costs
        // the player something they already had.
        //
        // TWO EARLIER WORDINGS, kept because each records a decision:
        //
        //   ~~'Hold the button on the Seven to confirm'~~ — until 14 Nov 2026.
        //   NOT "confirm": the word reads as the app having saved and the
        //   player approving, and this row exists because the opposite is true
        //   — there is no store opcode, so the hold is the only thing that
        //   saves anything. That still holds, and is why "confirm" must not
        //   come back on this row in any form.
        //
        //   ~~'Holding the button on the Seven for three seconds is what saves
        //   it'~~ — until a61c7c3, this morning. It named the HOLD in the row
        //   rather than behind the click, which docs/save-what-you-hear.md §3
        //   gave as the reason the line existed: "hey dude, you have to save
        //   this on the damn Seven ... let me show you how!" The instruction
        //   is given on the next screen by modal-panel.js — `Hold for 3
        //   seconds.` beside the panel drawing, with `Your Seven lights will
        //   run indicating the sound is saved.` under it — and it stays up for
        //   the whole hold, so the chooser was previewing it.
        //
        // WHAT THE NEW LINE SAYS THAT NEITHER OF THOSE DID: where the sound
        // ends up. Both old versions described the gesture; the player already
        // knew he had to hold something, and did not know that holding it
        // replaced a preset rather than filing a copy.
        sub: 'overwrites the preset on the Seven',
      }
    );
    const computerRow = () => ({
      value: 'computer',
      // ~~'Save to computer'~~ — until 28 Nov 2026. It named the DEVICE the
      // file lands on; this names the PLACE IN THIS APP it will appear, which
      // is where the player goes looking for it. "Patches" is a tab he can
      // see, and the sub says the word again so the two halves of the row
      // point at the same thing.
      title: 'Save to Patches',
      // ONE SUB, NO LONGER VARYING. It had two until this morning:
      //
      //   alone: ~~'Adds it to your Patches library. The Seven is untouched'~~
      //   under `update`: ~~'Keeps this patch and saves these values as a
      //   separate one'~~
      //
      // THE CONTRAST WAS THE POINT of the second one: with `update` above it,
      // both rows wrote to the computer and only WHICH FILE differed. **There
      // is nothing left to contrast with** — the update row is gone — so the
      // variant is gone with it and this row reads the same in every shape of
      // the dialog. A title or sub that varied by company would be a new
      // version of the confusion that deleted the row.
      //
      // 'a copy' IS THE PART THAT CANNOT BE DROPPED. It is the only place the
      // dialog now says that saving here does not touch the preset on the
      // Seven — the old sub said that outright ("The Seven is untouched") and
      // this says it by saying what the save makes instead.
      sub: 'saves a copy to the Patches tab',
    });

    // ---- THE TWO DOORS ASK DIFFERENT QUESTIONS (29 Nov 2026) -------------
    //
    // ~~"THE ROWS ARE THE SAME FROM BOTH DOORS"~~ was true until today and is
    // the other half of this reversal. `openSaveFlow` serves Save patch and
    // the navigate-away guard, and the instruction was that only `denyLabel`
    // and `cancelLabel` differ. It now differs by door, deliberately, because
    // the doors are not asking the same thing:
    //
    //   SAVE PATCH          "where do you want this?" — every applicable
    //                       destination, and the player chooses.
    //   THE LEAVE GUARD     "don't lose this" — so it offers to put the edit
    //                       back WHERE IT CAME FROM, plus Discard. The app
    //                       already knows where that is and should not make
    //                       the player work it out while being interrupted.
    //
    // WHY THE BANK CASE KEEPS A SECOND ROW AND THE PATCHES CASE DOES NOT.
    // This is the part that looks inconsistent and is not: overwriting a SLOT
    // needs a three-second hold on the instrument THAT MAY NEVER HAPPEN — the
    // app cannot know whether it did, there is no store opcode and no
    // acknowledgement — so a computer fallback earns its place beside it.
    // Overwriting a PATCH is a file write that either happens or errors. One
    // is a request, the other is an action.
    //
    // A BACKUP IS A RECORD OF A DAY and is never rewritten (Daniel,
    // 2026-08-13; the rule is in `canUpdate()`), so Save to Patches is the
    // only answer there.
    //
    // WHY `fromDevice` EXISTS AND `canUpdate` COULD NOT COVER IT. The guard
    // has to tell "the edit came from a bank slot" from "the edit came from a
    // backup record", and both are `canUpdate: false`. `slot` cannot separate
    // them either: it comes from `holdSlot()`, which is gated on the Send PC
    // global alone (`slotIsKnown: () => lastStatus.sendPc === 1`), so it is
    // non-null whenever the instrument is following — whatever the edit was
    // made from. MEASURED IN THE SOURCE, not assumed. So the door needs the
    // app's own answer to "where was I working", which is `lastTouchedDevice`.
    const rows = [];
    if (fromNav && changed) {
      // PUT IT BACK WHERE IT CAME FROM.
      if (canUpdate) {
        // A patch of your own: one row, and no Patches copy. Saving a copy is
        // not "don't lose this", it is a different request, and the player can
        // make it from Save patch once they have stayed.
        rows.push(updateRow());
        return rows;
      }
      if (fromDevice && slot) {
        rows.push(slotIsWritable ? holdRow() : bank1Note());
      }
      // BANK 1, A BACKUP, OR A SLOT THE APP CANNOT NAME all land here with
      // Patches as the only destination — which is why this row is the one
      // that never disappears.
      rows.push(computerRow());
      return rows;
    }

    // SAVE PATCH: every applicable destination.
    if (changed && canUpdate) rows.push(updateRow());
    if (changed) rows.push(slotIsWritable ? holdRow() : bank1Note());
    rows.push(computerRow());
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
  // TWO SPANS PER ROW: the title and the sub-head under it.
  //
  // THE SUB SPAN WAS REMOVED THIS MORNING AND IS BACK, which is worth one line
  // so nobody reads the history as churn: a61c7c3 took the sub-heads out, so
  // the span had nothing to carry and emitting an empty one would have printed
  // the literal word "undefined" (`esc(undefined)` does). The rows carry subs
  // again — different subs, naming the destination rather than the mechanism —
  // so the span is needed again.
  //
  // IT IS UNCONDITIONAL, which is a decision rather than an oversight. Every
  // row that is a BUTTON has a sub; the one row without one is the Bank 1
  // note, and that is a different branch entirely. A conditional span would be
  // machinery standing ready for a row with no second line, and the two-row
  // dialog's whole argument is that each row says where it goes — so a row
  // without a sub is a bug, and it should render the word "undefined" loudly
  // rather than look finished. `test/save-plan.test.js` asserts every button
  // row has one.
  const rowsHtml = (rows) =>
    '<div class="sv-rows">' + rows.map((r) => (
      r.kind === 'note'
        ? `<p class="sv-note">${esc(r.text)}</p>`
        : `<button type="button" class="sv-row" data-sv="${esc(r.value)}" data-modal-choice>`
          + `<span class="sv-row-t">${esc(r.title)}</span>`
          + `<span class="sv-row-s">${esc(r.sub)}</span></button>`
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
  // The destination rows. Anything else — a dismissal, a stray click, a value
  // a future row adds without teaching this function about it — is STAY, which
  // is the answer that writes nothing and loses nothing.
  //
  // `update` IS UNREACHABLE FROM THE ROWS SINCE 28 NOV 2026 and is kept here
  // anyway. It is one word in a list, `asNew` below already answers correctly
  // for every value that can arrive, and the alternative is a flow that
  // silently returns 'stay' if the row is ever rebuilt. Writing an existing
  // file is a capability this layer still has and the chooser no longer
  // offers; the caller's writer is reached from elsewhere too (audition.js
  // exports `saveLiveToLibrary`), so none of it is dead code.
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
