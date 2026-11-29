# Saving an edited patch — agreed design

Settled with Daniel in chat, 14 Nov 2026. Wireframe of the same flow is in
`out/save-patch-wireframe.html` — open it before writing code; it is the
agreement, this file is the reasoning.

Earlier drafts of this file are superseded. Anything they said about auto-
backups, two on-screen buttons, or saving the old patch is OUT. See §6.

## 1. The problem

He edits a patch, likes it, and goes looking for a way to save it. There is no
such button in the software, and he forgets that. He navigates away hunting
for one and the edits are gone. He lost two patches this way on 13 Nov.

`Save as new patch` exists but he cannot tell in the moment what it means
against "save to the Seven". His words: "They're hard to wrap my head around
in the moment. I found that yesterday with the existing 'save as a new patch'.
What does that mean? I know now but only because I'm working on the software."

That is the design constraint. **The two confusable labels must never appear on
screen at the same time.** They appear together only inside the modal, where
they sit next to each other and explain themselves by contrast.

## 2. WYHIWYG — the rule this is built on

**What You Hear Is What You Get.** If it changed, it counts. No exception
list, no parameter the app decides does not matter.

This settles the volume question: the Seven stores master volume per preset
(that is what the Volume Type global selects, and From Preset is the default),
so a volume change genuinely is part of the patch.

## 3. What gets built

### One button on screen

`Save patch`. ~~It replaces `Save as new patch` in the ON THE SEVEN view.~~
**IN EVERY VIEW as of 29 Nov 2026** — it replaced `Save as new patch` on the
Seven on 14 Nov and on backup records and in setlists now. The label stopped
naming the destination because the DIALOG names it, and in a setlist the
engine column's text track was cutting the long one to "Save as new patc"
(`.save-slot` carries `overflow: hidden`, so it was cut silently).

**The name modal's confirm button is a different control and still reads
`Save as new patch`** — it sits in a dialog with room for it and names the
action being confirmed, which is the one place that wording still earns its
keep.

- **Outlined** when nothing has changed.
- **Solid** when the patch has changes.
- **Clickable in both states.** Outlined is not disabled. Saving an untouched
  slot to the library is a real thing to want and is possible today
  (`audition.js:98` — always available on purpose); do not remove it.

### One modal, TWO QUESTIONS (29 Nov 2026)

~~Opens from the button, and on navigating away from a changed patch~~ — it
still does, but **the rows now depend on which door you came through.** Daniel
decided this after testing the dialog on hardware.

    SAVE PATCH             "where do you want this?"
                           every applicable destination, and you choose

    YOU HAVE UNSAVED       "don't lose this"
    CHANGES                so it offers to put the edit back WHERE IT CAME
                           FROM, plus Discard. The app already knows where
                           that is and should not make you work it out while
                           being interrupted.

**SAVE PATCH, on a patch of your own:**

    SAVE PATCH?

    Overwrite “Reed Piano”
    replaces the patch in your Patches tab

    Overwrite Bank 3 · Preset 5
    overwrites the preset on the Seven

    Save to Patches
    saves a copy to the Patches tab

**THE LEAVE GUARD, by where the edit came from:**

| the edit came from | the guard offers |
| ------------------ | ---------------- |
| a bank slot | `Overwrite Bank N · Preset M` · `Save to Patches` · Discard |
| a patch in Patches | `Overwrite “<patch name>”` · Discard |
| a backup record | `Save to Patches` · Discard |
| a Bank 1 slot | the `BANK1_LOCKED` note · `Save to Patches` · Discard |

**WHY THE BANK CASE KEEPS A SECOND ROW AND THE PATCHES CASE DOES NOT.** This
is the part that looks inconsistent and is not: overwriting a SLOT needs a
three-second hold on the instrument **that may never happen**, and the app
cannot detect whether it did — there is no store opcode and no
acknowledgement. So a computer fallback earns its place beside it. Overwriting
a PATCH is a file write that either happens or errors. **One is a request, the
other is an action.**

**A BACKUP IS A RECORD OF A DAY** and is never rewritten (Daniel, 2026-08-13;
the rule lives in `canUpdate()`), so Save to Patches is the only answer there.

    [ Discard changes ]   — navigate-away only; inverted, light fill on dark text

With nothing changed there is no slot to overwrite, so **the first row is
absent** and only `Save to Patches` is offered. The same is true unplugged and
when the preset is not knowable. **That one-row dialog is expected and Daniel
agreed to it explicitly — do not restore the "missing" row.** The Patches row
is the one that never disappears *from Save patch*, which is what lets it
still save in all three of those states.

**THERE ARE NOW TWO WAYS TO GET A ONE-ROW DIALOG and they are different
shapes.** The other is the guard on a patch of your own, where the single row
is the patch overwrite and there is deliberately no Patches copy — saving a
copy is a different request, not "don't lose this". A test asserts the row SET
per door rather than counting rows, because a count cannot tell these apart.

~~**THERE IS NO THIRD ROW, as of 28 Nov 2026.**~~ — **REVERSED 29 Nov 2026.**
The mock above never drew one, but the built dialog grew an `Update “X”` row on
14 Nov to fold a second dialog in (§ below). It was deleted because `Update
“X”` and `Overwrite Bank N · Preset M` read as the same thing, and Daniel
asked twice whether they were the same action. ~~**The consequence: there is no
longer any way to overwrite an existing library patch. Every save makes a
copy.**~~ **That consequence is what reversed it** — it was recorded as an
accepted loss, and a day of using the dialog settled that it was not
acceptable.

**IT IS A CORRECTION BUILT ON THAT COMMIT, NOT AN UNDO OF IT.** The reason the
row went was that the two could not be told apart, and the destination
sub-heads added in **the same commit** are what made them legible. The verb is
the same in all three rows now — `Update` was the odd one out, the only one
whose verb did not say that something already there is replaced. Folding the
second dialog in was still right, and it has not come back.

**NO CONFIRMATION ON THE PATCH OVERWRITE** (Daniel): "Discard is the way out,
and a confirmation on top of a confirmation is how people stop reading."

**THE SECOND LINES HAVE SAID THREE DIFFERENT THINGS, and the current ones name
the DESTINATION.** As drawn here previously:

    ~~Overwrite Bank 3 · Preset 5      holding the button for three seconds is what saves it~~
    ~~Save to computer                 adds it to Patches. The Seven is untouched~~

Daniel took those out that morning — *"It's too much to mull over ... and
clicking those buttons brings us to the next steps."* — and the rows were bare
for one commit. He then asked for lines again, shorter and saying something
else: *"it's already so hard to understand what all these choices mean."*

**That is a correction, not a flip-flop.** The old lines explained the
MECHANISM, which the next screen already gives; removing them uncovered the
fact that the titles alone never said where each row put the sound. The deny
button lost "and leave" in the first of the two commits and was inverted in the
second.

The mock is kept current rather than left describing removed copy, because this
file is the spec the flow was built from and a reader meeting an old drawing
puts the old lines back. Every retired string, and the reasoning behind each,
is kept at its row in `src/save-plan.js` and in `docs/COPY.md`.

**BOTH SUBS ARE LOWER CASE, deliberately.** They are fragments completing the
title, not sentences — "Save to Patches / saves a copy to the Patches tab"
reads as one line broken in two. A capital and a full stop would make them two
statements, which is the stacked-paragraph weight that got the first set
removed.

**This section said "Slot" throughout until 14 Nov 2026, and the spec was
wrong, not the app.** The instrument prints PRESET on its own panel and nine
other places in the app say it; writing "Slot" here put the one dissenting word
into the save flow, where the modal and the hold screen would have disagreed
with the library row the save lands in. Corrected to `Bank 3 · Preset 5`, with
a `·` rather than a slash for the same reason.

Name the real bank and preset in the first row. The hold overwrites whichever
preset the Seven is sitting on; an unnamed preset is an instruction to overwrite
something unknown. If the preset is not knowable at that moment, say so in the
report rather than printing a guess.

### Overwrite → the hold tutorial

The first row **is not a save button and must not read like one.** The app
cannot write a slot on the Seven. Only the three-second hold does. The row can
only tell him to hold and show him how — which is what he asked for: "hey
dude, you have to save this on the damn Seven ... let me show you how!"

~~That is why the hold is named in the row itself, not hidden behind the
click.~~ **No longer true as of 28 Nov 2026.** The hold IS behind the click
now: the row says `Overwrite Bank 3 · Preset 5`, its second line says
`overwrites the preset on the Seven`, and the instruction to hold arrives on
the next screen. Neither line mentions holding anything.

The requirement above is unchanged and is still met — the row must not read
like a save button, and `Overwrite` is what keeps it from doing so, with a test
asserting the word "confirm" appears nowhere on it, on either line. What
changed is only whether the hold is PREVIEWED in the chooser. The half of
"show him how" that this row was carrying has moved to the screen that actually
shows him.

The tutorial screen is REUSE, and it is where the instruction lives now:
`src/modal-panel.js` — `Hold for 3 seconds.` beside the panel drawing, with
`Your Seven lights will run indicating the sound is saved.` under it, and it
stays up for the whole hold. Do not write a second one. (This said
`src/app.js` around 1322-1379; the hold screen moved to modal-panel.js with
the one-panel-drawing change of 2026-08-22.)

On that screen, one control:

    [x] Also save a copy to Patches
        If you walk away without holding the button, the sound is still
        on your computer.

**Ticked by default.** That default is the whole protection — unticked it is a
step he will skip in exactly the moment he needs it. He can untick it.

The copy goes into the normal Patches library, not a separate store. Carry
`origin` with the bank and preset (`library-store.js` already has this
provenance machinery and `origin.bank`), so these copies display as coming
from Bank 3 · Preset 5 rather than appearing unexplained in a curated library.

### Save to Patches → the existing Patches dialog

No new UI. Reach today's save-as-new-patch dialog from the modal.

It does NOT offer to also write the slot. If he picked Patches, he did not want
the slot — his call, and it is right.

**IT IS ALWAYS SAVE-AS-NEW NOW.** The row was `Save to computer` until 28 Nov
2026, and for two weeks of that it sat under an `Update “X”` row that wrote an
existing file in place. With that row deleted, this is the only way a save
reaches the library and it always makes a copy. `saveLiveToLibrary` — the
in-place writer — is still reached from elsewhere and still refuses a backup
record and a Bank 1 donor on its own line.

## 4. What a save reads

Both paths read the full edit buffer off the instrument first and write THAT,
not the app's in-memory copy. Measured around 1.3s, fine for a deliberate save.

Daniel, explicitly: "IF, by chance, I've also made changes on the physical
Seven (that the software won't know about) I am 100% fine saving the patch that
is in the buffer memory ... because that is what I'm hearing."

With no Seven connected there is nothing to read, so the save writes what the
app has — and must SAY so. A save that quietly means two different things
depending on a cable is the shape of bug this project keeps finding.

**1.3 seconds needs a spinner**, and the modal itself must open instantly. The
read happens after he picks an option, never on the navigate-away path.

**The read list comes from the device, not the schema.** `midi.paramTable` is
read off the instrument at connect, deliberately (`backup-runner.js:117`). If a
unit reports FEWER parameters than the schema carries, those keys are simply
absent from the buffer read. Save must NAME them rather than quietly writing
the app's stale value into them. Units do differ — that is why the fingerprint
and `compareParamTables` exist.

## 5. What marks a patch changed

**Everything counts. There is no exclusion list.** Settled by Daniel,
14 Nov 2026, and it is WYHIWYG applied to the trigger as well as the save.

Compare against the baseline — `audition.js` already has `liveEdit.baseline`
and `changedKeys()`, and `drift.js` already does the comparison. Use them
rather than inventing a second mechanism. A comparison also means a knob swept
away and back is not a change, which a touched-set would get wrong.

Not drift against a FILE. ON THE SEVEN has no file behind a slot, so a
file-drift signal can never fire in the place he actually lost work.

### The findings file recommended an exception list. Overruled.

`out/save-what-you-hear-findings.md` §5 recommends firing only on `pno_*`
drift and ignoring drift confined to `efx_*` / `pdl_*`, on the grounds that the
followed parameters are all performance controls.

Two reasons it does not stand:

1. It would also ignore effects edits made IN THE SOFTWARE. Turn up reverb on
   the computer and walk away and the change is real, wanted, and silently
   dropped from the trigger.
2. The premise is narrower than it looked. The app follows every panel control
   that changes the sound — 24 by CC, 6 polled (the Clavi tabs). The 80 it does
   not follow have no control on the instrument at all (`docs/DEVICE.md` §12).
   So there is no class of physical change the app misses, and nothing for an
   exception list to protect against except the nuisance of the button going
   solid when a knob is nudged mid-song.

The cost of "everything counts" is that nuisance. The cost of the alternative
is the app deciding which of the things he hears do not count. He has chosen
the nuisance, twice.

## 5b. Send CC — borrow it on, put it back on exit

Settled by Daniel, 14 Nov 2026.

`glb[2]` is **Send CC**: "emit CC when a control moves". Off, the panel sends
nothing and the app cannot follow a knob, so the button would stay outlined
while he turns one. Nothing is lost either way — the save reads the whole buffer.

- Borrow it on entering ON THE SEVEN. Restore it on LEAVING THE TAB, not on app
  quit, because the one USB port moves between this app and his JUNO-X rig.
- A crash or a yanked cable goes through the marker that already exists:
  `seven-midi.js:400` repairs a stranded Send PC borrow on the next connect
  (`_restorePendingMarker`). Use the same mechanism. Do not add a second one.
- If the borrow fails, say so once in the save modal and carry on. A failed
  borrow never blocks a save.

**Do not build more than this.** A stranded Send CC means his knobs send CC into
the JUNO-X until he recalls a scene or power-cycles it. CC moves live state only
and writes nothing to the X's memory, so it is temporary and harmless. Daniel,
14 Nov: "low risk item that we shouldn't over-design for." No warning system, no
reconciliation UI, no second marker.

## 6. Deliberately out of scope

**Saving the old patch before an overwrite.** A bank-slot recall broadcasts only
22 panel CCs, not all 110, so `liveEdit.baseline` is partial for a bank slot.
Writing it out as "the patch that was in 3:5" would file an incomplete patch as
a complete one. Making it real needs a full read on every recall — about 1.3s
of silence each time he browses. Full device backup already covers the case.
Daniel: "I'm fine with leaving this out."

**A separate auto-backup store.** Replaced by the tick box. One place for saved
patches, nothing written that he did not see.

**Watching the sound engines.** The app follows only `efx_*` from the panel.
Engine parameters have no front-panel control at all, so they cannot change
without the manufacturer's browser editor running alongside this app. See
`docs/DEVICE.md` §12. Do not build machinery to watch them.

**The `exp_fn` / `exp_mx` CC collision.** Both are assigned CC 1 and `ccMap` is
keyed by CC number, so `exp_fn` is overwritten and never followed. A real
pre-existing defect, found by the findings run, and NOT part of this task — it
needs its own fix. Do not patch it here and do not let it block.

**Do NOT count parameters while writing this.** The `pdl_exp` group's CC data is
wrong — same DEVICE.md section — and any "N of 110" figure inherits it.

## 7. One read loop, not three

Superseded by `out/save-what-you-hear-findings.md` §4, which is right and is
accepted as written.

The two existing loops are not the same loop. `backup-runner.js:185-194`
collects every id and throws if one is unreadable. `transfer-runner.js:815-847`
compares and early-exits at the first parameter that differs — on a slot that
differs at parameter 2 it reads 2, not 110. Forcing them into one loop would
cost the transfer ~1.3s on every slot it was about to reject anyway: worst case
40 seconds added to a 32-slot transfer.

The duplication is the RETRY, not the loop. So:

- extract `readParamWithRetry(id)` — the actual duplicated four lines
- add `readBuffer()` on top of it — the full collect loop
- `backup-runner` and the new Save both call `readBuffer()`
- `transfer-runner` calls `readParamWithRetry` and keeps its early exit

## 8. Guards

Each of these mutation-proven:

- Fails if the modal does not open on navigating away from a changed patch.
- Fails if it opens on navigating away from an unchanged one.
- Fails if the overwrite row is present with nothing changed.
- Fails if the overwrite row is absent when there are changes.
- Fails if the tick box defaults to unticked.
- Fails if a save writes the app's copy while connected. Make the fake return a
  buffer that DIFFERS from the app's state and assert the saved file carries the
  instrument's values. A fixture where the two agree cannot catch this.
- **Fails if answering the guard leaves a dialog on screen** (added 14 Nov
  2026, after it did). The guard exists so he can leave safely; answering it
  with "Save to computer" put a copy on disk and then asked again, because the
  save's own arrival at the new file is a library selection and that door asks
  too. Two assertions: nothing is behind the "Saved to Patches" confirmation
  when it is dismissed, and the navigation the guard was holding up goes
  through. The dirty flag is NOT cleared to achieve either — saving to the
  computer does not store anything on the Seven, so the drift is correct.
- **Fails if a save writes a PARTIAL buffer read.** Daniel unplugs the USB
  constantly — the cable moves between this app and his JUNO-X rig — so losing
  the instrument part-way through the 1.3s read is a normal event, not an edge
  case. A patch file holding 60 fresh values and 50 stale ones, saved under a
  name, is worse than no file: nothing afterwards can tell it from a real one.
  The read either completes or the save fails and says why. Make the fake drop
  the connection mid-read and assert NO file was written.

## 9. Report back

- What marks a patch changed, and how you tested it.
- Whether the slot is knowable at modal time.
- The measured cost of the buffer read on his machine, not the estimate above.
- Anything in §3 the existing code made awkward, before working around it.
