# Crumar Seven Editor

Cross-platform desktop editor for the **Crumar Seven**, a physical-modeling stage
piano. The Seven exposes its full parameter set over class-compliant USB-MIDI
SysEx. There is **no published protocol spec** — this project reverse-engineered
the protocol by interrogating the device directly. The instrument turned out to
be self-describing (ASCII payloads), so it describes its own parameter set.

Cross-platform desktop app (Electron, macOS + Windows). Plain JavaScript.
MIT-licensed and public.

---

## What the app is for

Crumar's own editor works but is bare-bones. This project exists to give the Seven
better UX around four things the stock editor doesn't do well:

- **Backup** — patches survive hardware failure. Today the only path is a thumb
  drive and 24 manual exports.
- **Transfer** — load your patches onto a *different* Seven (e.g. a rented
  instrument on tour).
- **Editing** — a genuinely pleasant editor. Crumar's is one page at a time, with
  no A/B comparison and no undo.
- **Visibility** — show which sample expansions are installed, and flag when a
  patch needs one the unit lacks.

Two hardware realities shape all four features:

- **Sound IDs are not portable, and they are not stable either.** A patch using
  "Venice Grand CB1898" is sound ID 18 on one unit; a Seven with different
  expansions has a different list entirely. **And the same unit renumbers
  itself**: installing Venice Grand C5 on 2026-08-20 moved CB1898 from 18 to 19
  and Venice Upright U1/Felt from [22, 23] to [25, 26], because the table is
  alphabetical and an insert shifts everything after it. So an id is not even a
  durable reference to a sound on the instrument you read it from — a backup
  taken this morning names ids that this afternoon's install has already
  reassigned. The patch format therefore stores the sound **name** and resolves
  it on import, **warning when the target instrument lacks it**. Never persist a
  bare sound ID as a patch's identity (see `soundsNote` in the schema).
- **Storing a preset needs a physical three-second button hold.** The app can load
  a patch into the edit buffer over USB, but the user finishes the save on the
  panel. The UI must **say this plainly** rather than pretend to work around it.

---

## Hard project rules

These are non-negotiable. They exist because we are documenting an undocumented
protocol on hardware whose behavior we can only observe, not look up. Violating
them silently corrupts the ground truth this whole project is built on.

### 1. Target firmware is v1.37 (2022-05-16)

v1.37 is the current release. The newest published **manual documents v1.22**.
Treat **all documentation as stale and unverified** — the manual, forum posts,
web-editor labels, everything. Documentation may suggest what to look for in a
capture; it may never stand in for one.

### 1b. READ `docs/MANUAL.md` BEFORE INVESTIGATING THE INSTRUMENT'S BEHAVIOUR

The official manual (ENG, July 2021, **FW v1.22**), digested in full. It does
not outrank the device — see the order of authority below — but it is free to
read and a hardware session is not.

**It was written because two investigations on 15 Nov 2026 each re-derived a
fact the manual states plainly**, both with the Seven attached and both
costing a session: which parameters the FX2 Delay actually has, and what DEPTH
does in Delay mode (§20.5 answers the second in one sentence — DEPTH varies
feedback and level together, and the two maxima are the ceilings it varies
them within).

It is equally useful for what it does NOT say. Ranges, defaults, units, SysEx
of any kind, and the names of several parameters are simply absent, and the
file records each absence as **not stated** — which is how you know to go to
the instrument rather than back to the PDF.

**Authority is unchanged and the manual is third:** the instrument, then
`schema/seven-1.37.json` (what the device reports about itself), then the
manual, which is fifteen firmware revisions behind. Where they disagree,
assume the firmware moved.

### 2. Protocol facts come from the device: `docs/protocol.md` and `schema/seven-1.37.json`

Both files were derived from **live device interrogation on FW 1.37** — a
stronger source than inference from captures, because the instrument describes
itself. They are the authority on the protocol and the parameter map.

`captures/` holds real recordings — 16 `.jsonl` captures and 9 notes files as
of 2026-09-08 — but is **no longer a precondition** for a protocol fact, since
the device describes itself. (It was empty when this rule was written, and that
parenthetical outlived the fact.)

The spirit of the rule is unchanged: **anything not demonstrated by the device
is marked `UNKNOWN` and never guessed.** "Probably", "likely by analogy", and
"the manual implies" are not evidence. Both files already use this convention —
`valuesUnverified`, `ccUnverified`, `orderUnverified` flags, plus an open-items
list in `docs/protocol.md`. Preserve those flags; clear one only when the device
demonstrates the answer, and never invent a fact to fill a gap.

### 3. No code from the manufacturer's web editor

**Never copy code from gsidsp.com** (the manufacturer's web editor) or any other
proprietary source. Protocol *observations* — what bytes go over the wire — are
fine to record. Their *implementation* is not ours to take. This repo is
MIT-licensed and public, and must stay clean.

### 4. Every schema entry is version-gated

Assume the parameter map **will differ across firmware versions**, even though
v1.37 has been stable for four years. Every entry in `schema/` is tagged with the
firmware version it was observed under. Never assume a v1.37 observation holds for
any other version, or vice versa.

### 5. Raw hex is never deleted or replaced by a decoded interpretation

Raw captured bytes are immutable ground truth. **A decoded/interpreted view never
overwrites the raw hex** — decoded views live *alongside* the raw bytes, never in
place of them. If a decode is later found wrong, the raw bytes are still there to
re-decode. Preserve the raw, always.

### 7. A test must never write to the real library

**If a check needs real user data to be meaningful, the check is wrong, not
the rule.**

`test/ui/run.js` copies the library to a scratch directory and passes
`SEVEN_LIBRARY_DIR`, so scenarios have always been isolated. `SEVEN_UI_TEST=…
npm start` did not — and on 2026-09-08 a diagnostic run that way renamed the
sound in Daniel's real `nada-clav.sevenlib.json`. It was caught and put back,
but only because that probe happened to print what it had done. A quieter one
would have left a silently edited file, which is exactly the damage the
carousel was removed from the library view for in the first place.

**The hole was that isolation lived in the RUNNER while the hazard lived in
the FLAG.** `SEVEN_UI_TEST` now refuses to start without `SEVEN_LIBRARY_DIR`
and says how to get one, so the mistake cannot be made by accident rather than
being something to remember.

A script that can drive the app can save patches; there is no version of that
which is safe against real data. Take a copy and point at it.

### 6. This app stores no credentials, of any kind, from any source

Not "redact `wfp`". **The class, not the field name.** A password, a key, a
token or a passphrase does not get written to a file, a log, a capture, an
error report or a crash handler, whatever it is called and wherever it came
from. A raw globals dump is never committed to this public repo.

The rule was "always redact `wfp`" until 2026-08-17, and that is exactly what
the semicolon bug walked past. The `0x33` reply is split on `;`, so a Wi-Fi
password *containing* a semicolon broke into a second pair — `wfp=pass;word=secret`
— and the parser's catch-all kept `secret` under a key nobody was watching,
into a snapshot on disk. Every named-field defence was working perfectly. The
field name was never the thing worth defending.

What follows from the class rule:

- **Unknown keys in a `0x33` reply are dropped, not kept** — the value is
  discarded and only the KEY is logged, because a fragment of a password is
  exactly what an unrecognised value might be (`parseGlobals`).
- **A secret that is already on disk gets cleaned up**, not just prevented
  going forward (`src/globals-cleanup.js`).
- **Redaction lives in code**, at the parse layer, so nothing downstream has
  to remember. `.gitignore` is only a backstop.
- When in doubt, mask it. A masked field can be un-masked in the next build; a
  leaked one is in somebody's bug report forever.

**The instrument volunteers this.** The Seven returns its Wi-Fi password, in
the clear, in the ordinary globals reply — unprompted, to anyone on the USB
port. The app never asks for it, never keeps it, and never displays it. That
is the instrument's behaviour, not something this app introduced, and it is
documented in `docs/protocol.md` because someone reading the protocol layer
needs to know before they write a logger.

### 8. Nothing writable ever goes in the install directory

Everything written at runtime goes through `app.getPath('userData')`. On
Windows the install directory may be under `Program Files`, which a normal
user cannot write; on macOS the bundle is replaced wholesale on update. **Two
failure modes, and the second is the expensive one:** a write that is refused
(`Access is denied. (os error 5)`), and a write that SUCCEEDS and is then
deleted by the next auto-update — so the cost returns on **every** update, not
only first run.

Handed over from JP Patches, 5 Dec 2026 (its CLAUDE.md trap #40). That app
created its Python venv at `C:\Program Files\JP Patches\resources\jx3p\.venv`;
first run died for a normal Windows user, who worked it out himself by running
as administrator once. Fixed in JP 0.9.0 by moving it to userData. Where the
write had succeeded, every update deleted the venv and the 30-second stall
before the first Send came back.

**AUDITED 5 Dec 2026 — this repo is clean.** Re-run the audit rather than
trusting the table: grep every write, `mkdir` and subprocess working directory
in `src/` and resolve where its path comes from. `__dirname`,
`process.resourcesPath` and `app.getAppPath()` **are** the install directory.
Dev tooling under `tools/` or `test/` does not count; it is never packaged.

| what gets written                      | where it goes                          |
|----------------------------------------|----------------------------------------|
| library (patches, setlists, backups)   | `userData/Library`                     |
| telemetry, donations, notes-seen       | `userData`                             |
| globals-cleanup, demo-cleanup markers  | `userData`                             |
| slot-check log                         | `userData/slot-checks.log`             |
| seven-midi's pending-restore marker    | `userData`                             |
| patch export, instrument report        | a path the user picks in a save dialog  |
| Capture Window                         | `getPath('desktop')`                   |
| `SEVEN_SHOT`, `SEVEN_REEL`             | dev-only env paths                     |

**Every `__dirname` in `src/` is a READ** — the schema, the factory defaults,
the fixture library, `preload.js`, `index.html`. No write, no `mkdir` and no
subprocess cwd resolves from the install directory, and nothing reads
`process.cwd()` at all.

**THE SHAPE DIFFERS FROM JP's, and that is why this repo cannot acquire the
bug by the same route.** There is no Python, no venv and no subprocess here.
`@julusian/midi` is a native module loaded in-process from `node_modules`,
which ships read-only inside the bundle and is never written to. The two apps
are not equivalent on this point — do not reason from one to the other.

**`electron-builder.yml`'s `files:` allowlist is where such a mistake would
first become visible**, because anything writable in the bundle has to pass
through it. Listed today: `package.json`, `src/`, `schema/`, `data/`,
`assets/`, `fixtures/sample-library.json` — all read at runtime, none written.

One thing the audit turned up that the handoff did not ask about: `nsis:
perMachine: false`, so the Windows installer defaults to a **per-user**
location rather than `Program Files`. That makes failure mode 1 unlikely by
default and **not** impossible, because `allowToChangeInstallationDirectory:
true` lets the user put the app in `Program Files` themselves. Failure mode 2
applies wherever it installs.

---

## Layout

```
docs/        DEVICE.md (manufacturer docs, not evidence), protocol.md (v1.37 spec),
             FEEDBACK.md — one entry per user report, with what it CONFIRMS on
             hardware that is not ours kept separate from what it ASKS FOR
captures/    raw MIDI logs (ground truth, committed) — pc-recall/pc-receive sessions
schema/      seven-<firmware>.json — version-gated parameter maps
tools/       capture-hook.js, probe.js, listen.js (passive wfp-redacting recorder)
assets/      seven-panel.svg — panel artwork, inlined into the DOM for id access
fixtures/    generate.js + sample-library.json — DEMO data only, never evidence
src/         Electron app: main.js, preload.js (the data-source swap point),
             index.html, app.js, renderer.js (pure view), defaults.js,
             view-anim.js (the one arrival/departure vocabulary)
```

**`src/view-anim.js` IS THE APP'S ONE ANIMATION VOCABULARY** (18 Nov 2026),
ported from JUNO-Xtra as BEHAVIOUR rather than as files — the two apps'
markup differs and a copied rule attaches to the wrong thing. Three
consumers: the four top tabs and the bank tabs (`app.js`), the list moves
inside the library (`library-view.js`), and every modal (`modal.js`). It also
absorbed the two separate copies of the `prefers-reduced-motion` expression
that `app.js` and `library-view.js` each carried.

Two things in it are load-bearing rather than decorative:

- **THE REFLOW READ.** Remove the class, READ LAYOUT, add it back. Without
  the read the browser never sees a frame without the class, so adding it is
  not a change and nothing plays — **and the FIRST fade still works**, which
  is why a test that only checks one transition passes with the bug in.
  Every test of it does the move twice.
- **THE MODAL'S LEAVING HALF IS A FIX, not polish.** A modal was reported
  still standing behind the next one (Daniel, 16 Nov 2026). The leaving root
  stops taking pointer events in the same statement that starts it leaving,
  and the removal is guaranteed **by a timer** — `animationend` does not fire
  when an animation is cancelled, and a modal that fails to leave is the bug.

Two fences on the new code, in the spirit of Rule 2:

- **`fixtures/` is never evidence.** `sample-library.json` is generated demo data
  (regenerate with `npm run fixtures`); nothing in it demonstrates anything about
  the device.
- **Parameter defaults now come from the device, per sound** (2026-08-13). The
  schema still stores no default (the `0x15` `value` field was current state, not
  factory state), but **Bank 1 cannot be stored to**, so its eight presets are
  what shipped — the only readable factory numbers on the instrument.
  `tools/extract-factory-defaults.js` derives `schema/factory-defaults-1.37.json`
  from the newest complete Bank 1 backup (eight sounds, 110 params each, every
  modeled engine). Two rules hold: **coverage is partial and stays that way** —
  for a sound Bank 1 lacks, `defaultFor` returns `null` and the row renders
  normally rather than claiming to be stock — and **a factory preset is not a
  neutral default**; these are the positions the factory chose per sound, which
  answers "did I change this?" and nothing more. The old `min(64, max)` guess
  survives only as `seedValue` for `fixtures/`, and is not a default.

## Cataloguing an expansion you do not own

`data/expansions.json` needs the names the INSTRUMENT reports for each sample
set. Those names are what matching runs on, and getting one wrong lists a sound
twice — once as "Installed, not in the catalogue" and once as "Unverified" —
which is what a real user hit in 2026-08-19 for the three sets Daniel had not
installed.

**The expansions are FREE DOWNLOADS from Crumar, not purchases.** Each README
says so in its own first line ("This free wavetable expansion for the Crumar
Seven"). "Available" in the Sounds header means a set this instrument does not
have, not a shopping list.

**So never describe one as bought, purchased, sold or paid for** — in UI copy,
comments, docs or release notes. A future session reads those as fact and
repeats them to users, which misrepresents Crumar. Say downloaded, installed,
or owned. ("Available" is accurate and stays.)

**The name is in the README PDF's page footer.** Every package ships one, and
every page of it carries:

```
Crumar Seven – <DEVICE NAME> - Page N/2
```

The text is stored as subset-font glyph ids, so it needs decoding through the
PDF's ToUnicode CMap — `strings` and Preview's copy-paste both give nothing
useful.

**Two sources that look right and are wrong. Never use either:**

- **The download title on Crumar's page.** It says "Electric Grand 70BXL"; the
  instrument says "Electric Grand 70B XL". It says "Venice upright U1/Felt";
  the instrument says "Venice Upright U1 Felt".
- **The filename.** `VeniceGrandC5.7ex` is unspaced and is not what anything
  displays.

**The `.7ex` payload is opaque.** Encrypted or compressed, high entropy from
byte 0, no header or magic. A search of all 196 MB of one package found zero
occurrences of its own name in ASCII or UTF-16. Do not go looking again.

**One package can supply several sounds**, so a catalogue entry holds a LIST.
`Venice Upright U1/Felt` is the only multi-sound download known — it gives
"Venice Upright U1 Felt" and "Venice Upright U1" — and every other README
describes a single piano.

**Hit rate: 4 for 4, AND THAT IS THE WHOLE SAMPLE** (2026-08-20). Venice Grand
CB1898 was the control, its footer matching a name already known from the
instrument. The other three — Venice Grand C5, Venice Grand CFX, Venice Upright
K8 — were predicted from their footers in writing BEFORE installation and then
confirmed exactly, character for character, against the sound table.

**All four are expansions Daniel owns. The method is unvalidated on any set
nobody here has — which is the only kind it exists for.**

**THE 70BXL CASE IS UNCONFIRMED, and it is the one most likely to break the
method.** Nobody here owns it, so its footer has never been compared against a
device reading, and it cannot be until somebody who has it reports one. It is
also the set with the worst naming record: three published spellings
("Electric Grand 70BXL" on Crumar's download page, "Electric Grand 70 BXL" on
GSi's, "Electric Grand 70B XL" on the instrument).

What IS settled about it is the naming, and only that: **"70BXL" means a
Yamaha CP-70B at full size.** The CP-80 is the 88-note version of the same
instrument and is sonically identical, so XL is a cabinet distinction rather
than a sound one. That resolves what the name refers to. **It does not resolve
the footer-versus-device question**, which is the thing the method actually
claims — whether the string in the PDF footer is character-for-character what
the instrument reports.

So: four checked, one reasoned about. Do not restate this as "generally
reliable". A reader six months from now needs to be able to tell which cases
were verified against hardware and which were inferred, and that distinction is
the only reason this paragraph exists.

**The instrument still outranks the footer.** Where someone owns the expansion,
read the names off their unit and record that as the source; the footer is for
sets nobody here has. The three added on 2026-08-20 are device-sourced for
exactly this reason, even though the footers had already predicted them.

## Status

The protocol is **known**: `docs/protocol.md` and `schema/seven-1.37.json` document
FW 1.37 from live interrogation — frame format, 26 opcodes, 110 parameters, 24
sounds, globals. `0x20` set-parameter and `0x30` set-global are verified. **All
four of the prober's open items are closed** — the last (enum labels) fell on
2026-08-09: the `0x23` reply's 4th field is the device's own display string, so
a value sweep harvested every enum/switch label from the instrument itself
(`captures/enum-label-sweep-2026-08-09-notes.md`; labels now in the schema with
no `valuesUnverified` flags left, including corrections — the Clavi pickup
switches were inverted). Other gaps stay flagged `UNKNOWN` in place (see the
open-items list in `docs/protocol.md`).

The app runs against the real instrument (`npm start`). Two labelled regions:
"On the Seven" — four bank tabs whose slots render the newest **backup** patch
claiming each slot (never fixtures), headed by an honesty label ("as of last
backup · <date>") because the Seven has no read-slot opcode; un-backed-up slots
say so plainly. "On this computer" — the on-disk library with setlists. Plus
the panel strip (inlined SVG, addressable ids), a live connection row, and a
two-column detail view (engine group + effects chain, switch-driven dimming,
default-muted values, FX2-conditional sub-params). **Fixtures no longer reach
the renderer** — `getLibrary` is gone from preload — and as of 2026-08-17 they
do not seed a library either: a new library is EMPTY (see "1.0 shipped demo
patches"). Dev note: Electron must be ≥ a
current major — macOS XProtect flags outdated Electron binaries as malware and
trashes them (this bit us on v31; fixed on v43).

**ON 45.6.1 SINCE 6 Dec 2026** (`f9fd53e`), from 43.8.13 — two majors, ahead
of the 43 line's end of life on **5 Jan 2027**. `package.json` and
`package-lock.json` are still the only Electron pins. The lockfile also moved
`node-abi` 4.33.0 -> 4.43.0, which **this repo does not name**: it is a
transitive of `@electron/rebuild`'s `^4.2.0`, and it is where the rebuild step
looks up a target's ABI, so bumping to a release it has never heard of pulls a
newer one along.

**THE ONE CONSEQUENCE A USER CAN NOTICE: macOS 12 IS GONE.** Electron 44
dropped it, so 45 will not run on Monterey — and **nothing in this repo
declares a minimum**: no `minimumSystemVersion` in `electron-builder.yml`, no
`LSMinimumSystemVersion` anywhere, checked rather than assumed. A Monterey
user updates and the app stops opening with nothing on screen saying why.
**STILL OPEN**, as a decision about the installer and the update feed; it was
deliberately not settled inside a dependency bump.

**THE N-API ARGUMENT HELD A SECOND TIME**, across two majors this time. No
rebuild of `@julusian/midi` was needed, for the reason spelled out in the
superseded 43.8.13 entry further down.
Checked rather than trusted, against the instrument, FW 1.37: `state:
connected`, firmware `CRUMAR Seven v.1.37 Build date: Thu May 12 15:43:17
2022`, 27 sounds; `readBuffer` ok with 110 parameters and **20 distinct
values** — distinctness asserted on purpose, because a dead bridge answering 0
for everything would satisfy "it returned"; `setParam(veq_trb, 20)` echoed 20
and read back 20. The fourth direction, a knob reaching the app, is the entry
immediately below.

Full suite with the Seven attached: **85 passed, 5 failed, 10 skipped**, and
not one failure was the bump. Three of the four `-304` deaths PASS alone
(`boot-status-late`, `header-baselines`, `stack-turn-corridor`), and
`engine-art-slot` SKIPS alone on a precondition it cannot reach on this
machine (`5c31cf6`). The fifth is `slot-row-measure`, the known red by
Daniel's decision. **So `-304` is unchanged across 43.2.0, 43.8.13 and
45.6.1** — three bumps have now neither caused nor cured it.

Packaging: `npm run dist:mac:unsigned` completed, and the ARTIFACT was read
rather than the build's exit code trusted — `Electron Framework.framework`
inside the bundle reports `CFBundleVersion 45.6.1` — and the built app
launches.

### THE UNSOLICITED CC PATH IS CONFIRMED UNDER 45 (6 Dec 2026)

`f9fd53e`'s body says this check is owed. That was true when it was written,
and it is owed no longer.

**WHAT DANIEL ACTUALLY DID, in his own words: "I pressed the knob first to
turn it on", then swept Treble fully down and back up** (CC 13) on the
attached unit. The app's `veq_trb` moved **64 -> 37** with the app having sent
nothing — no `0x20`, no recall, nothing it could be echoing back at itself. So
three things hold under 45: an unsolicited CC arrives, `_handleNonSysex`
routes it, and the app's copy follows the **INSTRUMENT** rather than what the
app last sent. The change also registered as unsaved work
(`.audition-bar.is-live`), which is the half that stops a patch being saved
while quietly disagreeing with the Seven it came from.

**THE PRESS IS RECORDED BECAUSE IT WAS DONE, NOT BECAUSE IT IS UNDERSTOOD.**
Whether the press was NECESSARY for the knob to transmit is **not
established** — this run cannot distinguish "the press armed the encoder" from
"the press was incidental and the sweep alone would have done it", because
only one gesture was performed and only one result came back. Nothing here
should be read as a device fact about pressing. It matters only because the
instruction in `hands-on-panel-cc-follow` tells the next person to sweep and
says nothing about a press, and the 18 Nov attempt failed at 64 -> 64 with the
knob genuinely turned. If a future pass sweeps without pressing and sees
nothing, press and sweep again before concluding anything about the app — and
if that settles it, record the answer in `docs/DEVICE.md` where device facts
live, not here.

**37 IS MID-SWEEP, NOT THE RESTING VALUE.** The probe fires on the FIRST
change, so that is where the knob was when the first CC landed on the way
down, not where it finished. It is evidence the path works, not a reading of
the knob's position.

**WHY IT TOOK THREE ATTEMPTS, AND THE LESSON IS ABOUT THE HANDOFF RATHER THAN
THE APP.** `hands-on-panel-cc-follow` asks through `waitForHuman`, which opens
its 180-second window the moment the scenario reaches it — while `ui.note()`
reaches the terminal only AFTER the app exits. So the first two runs asked for
a knob turn in a message that could not arrive until the window for turning it
had already closed, and both skipped having asked nobody. The probe that
closed this waits on **the value** for ten minutes with no signal step at all,
and announces itself through `dev:prompt`, which prints immediately — note
that `dev:prompt` is gated on `SEVEN_UI_SIGNAL` being set, so that variable is
set for such a run even when nothing waits on a signal. **A request that
cannot be read while it is still true is not a request.**

~~**ON 43.8.13 SINCE 29 Nov 2026**~~ — **SUPERSEDED by 45.6.1 above, 6 Dec
2026.** Kept for the lockfile measurement under it, which outlived the claim.
From 43.2.0 — six patch releases inside the
same major, security and stability only, no API change. The 43 line reaches
end of life on **5 Jan 2027**, and the Electron 45 migration this entry called
"its own job after the release" is that release's successor, `f9fd53e`.
`package.json` kept the caret
(`^43.8.13`); **the stale thing was the LOCKFILE**, which pinned 43.2.0 while
the caret already permitted the newer patch — so Daniel's desk and a clean
clone could build against different Electrons, which is how a bug nobody can
reproduce is born. Those two files are the only Electron pins in the repo;
nothing in CI or `electron-builder.yml` states a version.

**THE NATIVE MODULE DID NOT NEED REBUILDING, AND THE REASON IS WORTH KNOWING
BEFORE ANYONE PANICS ABOUT THE NEXT BUMP.** `@julusian/midi` is **N-API**
(`napi_versions: [7]`, prebuild `node-napi-v7.node`), and N-API is ABI-stable
across Node and Electron versions by construction. Proven rather than argued:
the `midi.node` built on 17 Aug against 43.2.0 loaded, constructed and
enumerated ports under 43.8.13 untouched. That matters because the failure
mode if it were wrong is silent — the app launches fine and finds no MIDI
ports, which looks exactly like an unplugged instrument.

**`npm install` LEFT THE BINARY UNDOWNLOADED AND REPORTED SUCCESS.** After
the bump, `node_modules/electron/` had no `dist/` and no `path.txt` — nothing
could have launched — while npm exited 0. `node install.js` inside the
package fetched it. Worth knowing because a clean clone would then fail at
LAUNCH rather than at install, which sends you looking in the wrong place.

**Verified on hardware the same day**, Seven attached, FW 1.37: the device's
own ports enumerate (`in [0] Crumar Seven` / `out [0] Crumar Seven`), the
full UI suite ran **86 passed, 5 failed, 9 skipped**, and `electron-builder`
completed a universal unsigned build with the module rebuilt per architecture
and lipo'd by `@electron/universal`. The reel rig — `capturePage`,
`executeJavaScript`, the window lifecycle, the APIs nothing else uses — shot
142 frames with 0 skipped.

**NOT ONE OF THOSE 5 FAILURES WAS THE BUMP.** Four were the CoreMIDI `-304`
client refusal documented below, and this run made roughly 100 app launches
in half an hour — well past the ~44 that first produced it. Re-run
individually, `header-baselines` and `transfer-slot-size` PASS, while
`engine-art-slot` and `pedal-position-probe` SKIP on their own preconditions:
`-304` had killed them before they could even evaluate those. The fifth is
`slot-row-measure`, the known red left that way by Daniel's decision. **So
`-304` is unchanged between 43.2.0 and 43.8.13 — the bump neither caused nor
cured it.**

Panel-strip artwork is drawn from hardware photos (2026-08-09): translucent
fluted knobs lit from beneath, glowing with the instrument's **value-encoding**
(green at low → red at high; DESIGN.md), buttons with raised bottom caps and
pyramid-slanted sides, chrome frame, and a brushed-aluminum connection row
edged in keybed-felt red. Two SVG traps are documented in the file itself: CSS
comments inside `<style>` must not contain angle brackets (markup parsing
truncates the stylesheet), and class rules can't cross a `use`-element shadow
boundary — knob state rides on custom properties and inline styles instead.

**There is one panel drawing** (2026-08-22). `src/panel-mini.js` was a second
SVG, built in JS with its own coordinates and its own flatter caps, and it
spent eleven days missing the BANK button because nothing compared the two
copies. Both the destination chooser and the transfer walk's hold screen now
come out of `assets/seven-panel.svg` through `src/modal-panel.js`, cropped by
viewBox and prefixed so 65 ids can live in the same document as the dashboard's.
A control added to the instrument's drawing appears on every view of it without
anyone remembering to. Its 100-line `playSave` — an animation of the store,
with its own CSS — went with it, having never had a caller: the same
zero-consumer shape as the Notes strip, found by the same one-line grep.

**The patch file format is built and in use** (docs/FORMAT.md + src/format/,
tested via `npm test`) — .sevenlib.json, one container for everything, params
keyed by schema key, sound NAME authoritative, per-patch provenance, wfp
serializer guard, non-mutating parse. Every backup patch is one of these files.

**The hardware session of 2026-08-09 closed nearly every protocol question**:
the Seven recalls on incoming Program Change (0-based global slots, all four
banks); every recall broadcasts an unsolicited `0x45` + the 22 fixed panel CCs;
the edit buffer follows the recall (read-back verified) — **backup can be
fully unattended**. With the Send PC global ON (glb index 3, pinned by a
captured write), panel recalls also emit `Cn <slot>` — slot-identified
hardware following. `0x70` STRING and `0x72` ACTION were observed passively
(string 4 = firmware string; ACTION 0x0A = storage query); ACTION's write
space stays observe-only, always. The USB editor's own sync is plain 0x22
sweeps — our backup read pattern is the reference behavior. See protocol.md;
raw evidence in `captures/`; recorder is `tools/listen.js`, browser tap in
`tools/capture-hook.js`. **`0x46` set-sound was captured 2026-08-09 — every
named opcode has now been observed**: one binary byte, confirmed by `0x45` +
a `0x47` name reply, no CC burst, and engine params survive the change
(read-back verified) — Transfer/audition can send sound-then-params.
**Real MIDI is in the app** (`src/seven-midi.js`, main process; renderer talks
through the `sevenAPI.midi` seam in preload): mandatory STRING-4 liveness probe
(500ms, one reopen retry, hard fail — the wedge defence), wfp redacted in the
parse layer (raw `0x33` frames never leave `_onMessage`), glb-3 pending-restore
marker written to userData BEFORE any Send PC change (restored on disconnect
and on next connect after a dead session), persistent `0x45`/`0x47`/PC
listener, per-connection sound table (24 sounds, fingerprint + date) read via
per-id `0x42` enumeration. Reply matchers validate echoed ids — macOS delivers
device replies to every client on the port, so opcode-only matching can be
satisfied by the manufacturer editor's traffic. Live-tested end-to-end
(connect 380ms; Connect/Disconnect wired in the connection row).
**The app asks the instrument whether it knows it** (2026-08-14). Connect reads
the device's OWN parameter table — `0x10` for the count, then `0x14` per id —
and compares count, ids and keys against `schema/seven-1.37.json`. It does not
compare the firmware string: a version number is a proxy, and this instrument
describes itself, which is how the schema was built in the first place. A match
proceeds silently. A mismatch, or a table that could not be read completely,
**blocks every write addressed by a schema parameter id** (`0x20`: audition,
live edits, transfer, factory-defaults seeding) at the seam in
`setParamValue`, and says exactly what differs — "this instrument reports 104
parameters; the app knows 110". Reads stay fully open, and so do writes
addressed by an identity the DEVICE gave us (`0x46` by resolved name, Program
Change). The rule is whose ID space a write uses, not reads versus writes:
reading a wrong id yields a wrong number in a file we can re-read; writing one
alters a stranger's instrument on an assumption we never checked
(`src/param-compat.js`). Backup now takes its parameter count and key order
from that table rather than a hardcoded 110.

When the gate is closed, the banner offers **"Report this instrument"**
(`src/instrument-report.js`): it saves the device's own description — the
firmware string, the sound table, and the WHOLE `0x15` parameter line for
every id (`id | group | key | label | cc | max | value | flag`) — reveals the
file, and opens the app repo's issue page. Every field is kept because the
point of the report is to be enough to write `schema/seven-<firmware>.json`
for a firmware nobody here has, and group/cc/flag are half of a schema entry;
`value` is the value at read time, never a factory default. **What the report
diagnoses is stated inside it**: a FIRMWARE whose parameter set differs from
this build's schema — not the instrument's OS, and not which expansions are
installed, since expansions change the SOUND table and sounds are already
resolved against the connected unit's own list. It takes no globals argument
at all, so Rule 6 cannot be violated by forgetting to mask something.

**Sample expansions** (`data/expansions.json` + `src/expansions.js`): a
read-only modal listing what EXISTS (Crumar's published catalogue — titles,
dates, ZIP download sizes, labelled as such) against what is INSTALLED (the
connected unit's sound table, which wins). Three groups on the device's id
ranges: modeled 0–7, included samples 8–15, expansions 16+. Matching is by the
names the DEVICE reports, not the download titles — the page says "Electric
Grand 70BXL", the instrument says "Electric Grand 70B XL". Expansions nobody
here owns carry `sounds: null` and read UNVERIFIED, never missing. Storage is
one verbatim line, since ACTION `0x0A` returns a figure it does not label.
Offline it opens with the catalogue and no installed/missing state at all.
**Verified against the instrument 2026-08-15**: 8 modeled, 8 included, 7
installed, 3 unverified, nothing unaccounted for, storage read as "4.0GB" over
the wire.

**Backup works end-to-end** (`src/backup-runner.js`): confirm-every-run
dialog stating where the instrument is left; PC 0..31 each gated on the
unsolicited `0x45` (1500ms timeout aborts the whole run — never skip a slot);
110 verified `0x22` reads per slot with two re-requests for dropped replies
(the device drops the odd reply under a fast burst); dedupe by
hash(sound+params) per slot; four dated setlists (same-day re-run replaces,
cancel/abort labels them "(partial)"); record-only globals snapshot
(`globals-YYYY-MM-DD.json`, wfp redacted upstream); working Cancel that
finishes the slot in flight; prior-slot restore when Send PC is on (the
device echoes received PCs, so the runner knows the prior slot). First real
run: **32/32 in 48s** (~3,600 round trips); re-run 47s, "32 unchanged, 0
new"; cancel verified at 13/32.

**A run shows itself on the Seven's own 32 buttons** (2026-11-13,
`buildGrid`/`paintBackup` in `src/modal-panel.js`, opened from `app.js`).
48 seconds of ~3,600 round trips used to report through one line in the
connection row, which is easy to miss when you are watching the
instrument — so the app looked idle for most of a minute. Four bank rows
of eight light as the run reaches each slot, with the sound name, the
count and the elapsed time under them. The shape is the JUNO-X editor's
Crumar picker, ported by LOOK: these rows are crops of
`assets/seven-panel.svg` like every other panel view here, so a control
added to the instrument's drawing appears in all 32 without anyone
remembering to. No code crossed between the repos and there is no shared
dependency.

Four things it must keep doing:

- **THE RUNNER IS NOT INVOLVED.** Everything is derived from the feed that
  already existed: `backup-progress` fires when slot n STARTS being read,
  so n-1 is the last one finished and n-1 (0-based) is the one in hand.
  Cancel and the never-skip-a-slot guarantee are hardware-verified and
  were not opened to build this.
- **A LIT BUTTON MEANS THE RUN REACHED THAT SLOT**, not that anything was
  written. A typical run is mostly "unchanged" — 30 of 32 on 2026-11-13 —
  and a cell staying dark because nothing needed writing would read as a
  failure. **Dark never means done.** New-versus-unchanged stays where it
  already lives, in the completion dialog's count. A light retracts
  exactly once and only on a failure: the slot in flight when a run aborts
  was lit and never saved, so it goes out when the final count arrives.
- **THE COMPLETION DIALOG IS A SEPARATE MOMENT.** The grid is the DURING
  view; "Backup completato!" is the AFTER view, and Daniel has confirmed
  he wants that Castelfidardo nod kept. The tempting next simplification
  is to fold the summary into the progress dialog and save a swap; a test
  in `source-wiring.test.js` fails rather than leaving that as a comment
  somebody reads afterwards.
- **NOTHING INVENTS A LIT COLOUR**, which is the whole light/dark answer
  here — see "Both palettes, always" in DESIGN.md and the chevron that
  spent weeks invisible. The light is the drawing's own `.led.on`
  (#ff3b30), literal in both themes for the same reason the panel strip is
  (DESIGN.md, "What is NOT themed"). Measured in a rendered window rather
  than eyeballed: lit rgb(255,59,48) and unlit rgb(125,43,38) in BOTH, with
  the furniture around the picture following the theme
  (rgb(139,139,147) dark / rgb(106,99,85) light). The per-row `.panel-bg`
  is the part that would have bitten — cropping to the sections drops it,
  and the drawing's white legends then land on the dialog's own
  background, invisible on dark.

**THE GRID LIGHTS BY SLOT, NOT BY COUNT (29 Nov 2026, `a53a162`) — AND IT HAS
BEEN THROUGH A REAL 32-SLOT RUN SINCE.** `paintBackup` took `saved`, a count,
and compared it against a slot index in the same expression:

```js
led.classList.toggle('on', i < saved || i === current)
```

The two agree only because the runner walks 0..31 in order and never skips, so
the defect was invisible — and would have stayed invisible until something
skipped, retried out of order or resumed, at which point it lights the wrong
boxes **confidently**. Daniel found it on 16 Nov as the reason Bank 1 caching
was dropped; it is wrong on its own merits either way. `done` is now the SET of
slot indices the run has reached. **The runner did not change**: the progress
event already carries `n`, so `app.js` accumulates the set from events it was
already receiving.

**VERIFIED ON HARDWARE: Daniel ran a full 32-slot backup after `a53a162`
landed and reported it worked perfectly.** Recorded here because the
alternative is this sitting on a "still unverified" list for weeks — it was
listed as unexercised for exactly one report, for no reason other than that
nobody had said.

**Mutation-proved, and the result is the interesting part:** reading the set
back as a count leaves all four pre-existing tests GREEN and turns only the
three new ones red. Every test that existed described a contiguous run from
slot 0 — the one shape where a count and a set agree — which is how this sat
in a hardware-verified view for a fortnight.

Each row carries its own id namespace (`bk1-`, `bk2-`, …). Four copies of
the drawing is four copies of every id, and a duplicate does not fail
loudly: `url(#cap-grad)` resolves DOCUMENT-WIDE to whichever came first,
so rows 2-4 would silently paint from row 1 and look right until one row
needed to differ. Mutation-proved — drop the prefix argument and four
tests fail.

Covered by `test/modal-panel.test.js` (16) and wiring assertions in
`test/source-wiring.test.js`, both automatic, plus
`test/ui/scenarios/backup-grid.js` for the picture and the two themes. The
scenario needs no instrument and skips for nothing: the real run needs a
Seven and 48 seconds, the picture does not.

**WATCHED THROUGH A REAL 32-SLOT RUN** on Daniel's unit, FW 1.37,
2026-11-13, who reported it worked. The library corroborates rather than
resting on the report: four setlists dated 2026-11-13, eight slots each,
none carrying the ", failed" suffix the runner adds to a partial run, plus
that day's `globals-2026-11-13.json` — which is only written when nothing
aborted. So 32/32. The full UI suite ran green with the Seven connected
the same day: **43 passed, 0 failed, 3 skipped**, the three being
preconditions a plain run cannot satisfy (`donation-ask` needs
`SEVEN_RESET_DONATIONS`, `offline-state` needs `SEVEN_NO_DEVICE`,
`transfer-hold-roundtrip` needs `SEVEN_WRITE_BANK` because it writes to
the instrument).

### THE HARDWARE PASS OF 29 Nov 2026 — what it settled, and what it did not

**WRITTEN DOWN THE SAME DAY ON PURPOSE.** The backup grid sat on an
"unverified" list for one report after Daniel had already run it, for no
reason other than that nobody had said — so this is the record, taken at the
time, rather than something to re-derive later.

**VERIFIED ATTACHED, Daniel's unit, FW 1.37:**

| what | result |
| ---- | ------ |
| a full 32-slot backup through the new grid wiring (`a53a162`) | worked |
| the save flow, from both doors | worked |
| the Bank 1 two-row case | worked |
| Send to Seven | worked |
| light mode, including B3's `--text-dim` | reads right |
| the carousel at full opacity | no change wanted |

The full UI suite the same day, with the Seven attached, ran **86 passed, 5
failed, 9 skipped** — and none of the five was a defect: four were the
CoreMIDI `-304` client refusal over roughly 100 launches (two of them PASS
when re-run alone and two SKIP on their own preconditions, which `-304` had
killed them before they could evaluate), and the fifth is `slot-row-measure`,
the known red left that way by decision.

**STILL UNVERIFIED ON HARDWARE, and this half is the point of writing the
other half down:**

- **the save chooser's two library-origin guard cases** — `Overwrite
  “<name>”` reached from the leave guard on a patch of your own, and the
  backup-record case. Both are new on 29 Nov and both skip without an
  instrument; the bank-slot case IS covered, and it is the one guard case
  whose rows did not move, so the suite's green says less here than it looks.
- **`switch-patch-guard`'s three inverted assertions** — the sub's exact
  text, its rendered height, and the real dialog carrying `is-save`. Green
  against the same `rowsHtml` in `save-flow`, so probably right; not proven.
- **the narrow pane at ~520px** — item 18's fix and the chevron collapse are
  measured in a rendered window, which is not the same as somebody dragging
  the divider.
- **`boot-loader.js` and `boot-status-late.js` CABLE OUT** — the half the
  gating of `57c9e63` was written for. The attached half is proven and the
  cable-out half is not, which is the wrong way round for a change about the
  cable being out.

**BANK 1 IS BACKED UP LIKE ANY OTHER, and should stay that way.** It comes
up because the bank is locked, and the lock is on WRITING: the Seven
refuses a store into Bank 1, and the app blocks it as a destination in
four places. Reading it is a different question, and the answer is that
Bank 1 is the only place the factory's own numbers are readable —
`tools/extract-factory-defaults.js` derives
`schema/factory-defaults-1.37.json` from the newest Bank 1 SETLIST, which
is what the detail view's at-default muting reads. Skip the bank in the
backup and that file's source dries up. It is also 8 slots of 32 that
write nothing, since a bank that cannot be stored to dedupes to
"unchanged" on every run after the first.

**Expansion visibility is done** (the
Visibility goal): the connection row's "24 sounds" chip opens the connected
unit's own sound table — modeled and GSP-01 sampled columns with unit-specific
ids, plus the table fingerprint and read time that backups reference.
Daniel's own 32 presets are backed up and the seeded demo patches were
trashed — the library is real data only.

## 1.5.7 SHIPPED (2026-12-05)

**github.com/danielspils/crumar-seven-editor/releases/tag/v1.5.7** — the
four-tab navigation, the save flow, the boot loader and the On-the-Seven
freshness work. 183 commits, merged to main with **`--no-ff` though a
fast-forward was available** (`081f7fc`): the release wants to be one object,
so `git log --first-parent main` reads one line per release instead of 183,
and a fast-forward leaves nowhere to record what ships known-unfixed. Tag
`v1.5.7` is lightweight, matching v1.5.5 and v1.5.6. The release body is
`docs/release-notes/v1.5.7.md` — Daniel's words, byte-identical to the
published blog post with the Jekyll front matter stripped. `package.json` and
`package-lock.json` are the only version pins; everything else derives.

**THE MUTATION RITUAL RAN 10, CAUGHT 7, MISSED 3 — AND THE THREE ARE ACCEPTED,
NOT FIXED.** Daniel's call, 5 Dec. All three are `app.js`'s backup-progress
wiring and each survives `npm test` green: the retract decided by `ev.ok`, the
feed never adding the slot to `backupReached`, and the cap lighting `ev.n`
instead of `ev.n - 1`. They misdraw the progress picture during a run that
cancels or skips; nothing they touch is written to the instrument or to disk,
which is why they ship recorded rather than held. Table, the two extra
mutations that found the edges of the hole, and the CSS lesson beside them are
under "MUTATION TESTING IS THE RELEASE RITUAL".

**WHAT WAS VERIFIED, AND HOW — ON THE DOWNLOADED ARTIFACTS, NOT ON THE
WORKFLOW'S GREEN.** Four green jobs say the build ran. They say nothing about
what is inside the files.

- **"Is it published" was read from the API** —
  `api.github.com/repos/.../releases/latest`: tag v1.5.7, draft false,
  prerelease false, published 19:32:28Z. **NOT the HTML releases page.** On
  1.5.6 that page served a cached logged-out view naming the PREVIOUS version
  for about forty minutes after publish, and it was called a real absence
  twice in one hour. A fresh 200 is not proof of current state.
- **dmg**: `spctl` accepted, `source=Notarized Developer ID`; `stapler
  validate` passed. The `.app` inside reports 1.5.7, hardened runtime
  (CodeDirectory flags `0x10000`), authority chain to Apple Root CA, secure
  timestamp, TeamIdentifier U3C3294MXK.
- **Universal**: `lipo -archs` on **all 16 Mach-O files** in the bundle — every
  one `x86_64 arm64`, zero single-arch. `bin/` and `prebuilds/` are absent, so
  the `mac.files` exclusions held.
- **exe**: current message digest == calculated; Subject `CN=Daniel Spils,
  O=Daniel Spils, L=Seattle`; countersignature from Microsoft Public RSA
  Timestamping CA 2020. **The certificate is valid Dec 3 – Dec 6 ONLY** —
  Azure Trusted Signing issues three-day certs, and the countersignature
  inside that window is what keeps the signature valid after it lapses.
  Reading "expired" off that cert next week is expected and is not a broken
  artifact. Chain-to-root could NOT be verified on this Mac: Microsoft's
  code-signing roots are not in `/etc/ssl/cert.pem`. That is a property of the
  checking machine, not of the exe — say which.
- **Feeds**: both name 1.5.7. The zip's sha512 was recomputed from the
  download and matches `latest-mac.yml` exactly — that is the file the macOS
  updater actually reads.
- **Body**: the published body diffed against `git show
  v1.5.7:docs/release-notes/v1.5.7.md` — identical but for one trailing blank
  line GitHub appends. 7 em dashes and both `7→11` arrows intact. The workflow
  reading the file is not the same as the body being right.

**TWO THINGS THE GREEN WOULD NEVER HAVE SHOWN, both checked against previous
releases before being called findings:**

- **EIGHT assets is this project's steady state, not ten** — dmg, mac zip,
  exe, three blockmaps, two feeds. 1.5.6, 1.5.5 and 1.5.4 each published eight
  as well. Written down because the 1.5.7 brief expected ten, and a
  missing-asset hunt on a sound release was a live possibility.
- **`latest-mac.yml`'s dmg entry has been stale by 2341 bytes in every release
  since at least 1.5.4.** `scripts/staple-dmg.js` adds the ticket AFTER
  electron-builder writes the yml, so the recorded dmg size and sha512 are the
  pre-staple ones. Structural, not a 1.5.7 regression, and harmless while
  macOS auto-update reads the top-level `path`/`sha512`, which name the ZIP —
  and that one matches byte for byte. It bites the day anything verifies the
  dmg against that hash.

**The updater checks at LAUNCH ONLY**, so testing it means quitting and
reopening the installed build — a running app never notices a release. Daniel
was handed that step on publish day; it is the third time that path would have
run for real.

## 1.0.0 shipped (2026-08-17)

Public, signed, notarized, auto-updating:
**github.com/danielspils/crumar-seven-editor/releases/tag/v1.0.0**, linked from
thissevengoestoeleven.com. First outside downloads arrived the same day.

**Packaging** (`electron-builder.yml`, in YAML so every non-obvious line can
carry a comment). macOS universal dmg + zip, Windows NSIS x64. Four things
that cost time and are written down where they bit:

- **Windows signing does NOT use `azureSignOptions`.** electron-builder's
  built-in Azure path runs `Install-Module` inside a captured-pipe PowerShell
  and deadlocks on GitHub runners — three JP Patches runs died that way.
  `scripts/win-sign.js` calls `Invoke-TrustedSigning` directly. `publisherName`
  lives INSIDE `signtoolOptions` in electron-builder 26.
- **The DMG needs its own signature, notarization and staple.** 1.0.0's first
  attempt shipped a perfect app inside a disk image Gatekeeper rejected
  outright. `scripts/staple-dmg.js` does it and then ASKS Gatekeeper, failing
  the build if the answer is no — reading `spctl`'s verdict from **stderr**,
  which is where it writes.
- **Universal + native module.** macOS flags any x86_64-only Mach-O in the
  bundle. `@julusian/midi` ships single-arch copies under `bin/` and
  `prebuilds/` that NOTHING loads (`pkg-prebuilds` resolves build/Release
  first), so they are excluded in `mac.files`. `x64ArchFiles` is a trap: it
  makes the build pass by shipping exactly what macOS objects to.
- **One release per version, enforced.** Both platform jobs build with
  `--publish never` and upload artifacts; a final job creates ONE release from
  both after checking latest.yml, latest-mac.yml, the dmg, the mac zip and the
  exe are all present. Two concurrent publishers raced and produced FOUR
  drafts on one tag before this shape.

`files` is derived from what the app reads at runtime, not assumed —
`fixtures/sample-library.json` is the trap, since main.js reads it and a build
without it installs and then fails on first launch.

**The app is named "This Seven Goes to Eleven"** — `productName` in
package.json, which moves the userData folder. `migrateLegacyLibrary()` copies
an existing library across on first run, copy never move (verified on the real
62-file library).

**Auto-update** is JP's UX: silent launch check, background download, one
dialog when ready, silent apply on quit if declined, background failures
swallowed. Help ▸ Check for Updates is the only path that ever speaks.

**The icon** is the panel's own encoder: `#knob-glass` and `#pwr-icon` lifted
from `assets/seven-panel.svg`, lit green by app.js's own `updateKnobLit()`
values at hue 120, with SEVEN and 11 in the panel's label face converted to
outlines. TWO drawings — below 128px the words are dropped and the tile goes
to the knob, because at 32px lettering is grey noise. Rebuild with
`python3 tools/build-icons.py`. A double hyphen inside an XML comment is
illegal and made the whole SVG fail to decode as an image; the comments there
say so.

## 1.0 shipped demo patches, and that was the worst bug of the day

A new library arrived holding 32 fixture patches and a five-slot "Stage
Setlist (demo)". **Measured against the real transfer runner**: a new owner who
had backed up nothing could send "Sunset Rhodes" to Bank 2 Preset 1 — one
sound change, 110 parameter writes — and be told by the app to hold the preset
for three seconds, storing fiction over a preset they had no copy of. Two of
the 32 named sounds no Seven has ever had ("Steinway D Berlin", "Fazioli
F308"), and **the first user report of 1.0.0** was somebody hunting Crumar's
site for a download that cannot exist.

Three changes came out of it:

1. **Nothing is seeded.** A new library is empty and lands on the Backups
   tab's own empty state, which already said what to do. `SEVEN_SEED_DEMO=1`
   brings the fixtures back for screenshots.
2. **`src/demo-cleanup.js` removes them on update**, once per install, for
   everyone — told, not asked, with a one-time notice carrying the REAL count.
   Only EXACT matches against the shipped fixture go: edit a value, rename it,
   or put it in a setlist of your own and it stays. Removal goes through the
   Trash. A library that cannot be read is left alone.
3. **The flat Patches list warns again.** It suppressed the whole badge to be
   rid of the Model/Sample pill and took "⚠ Not installed" with it — so a
   patch this instrument cannot play looked ordinary, and selecting it
   appeared to do nothing. That is precisely what the user reported.

## Interrupted writes (2026-08-17)

Every write in `library-store.js` goes through `writeAtomic` — temp file,
fsync, rename. A plain `writeFileSync` truncates first, and `setlists.json`
holds EVERY setlist in one file: truncated, it read back as zero setlists
where there had been one, silently. Patch files survived only because they are
one file each. `patch-order.json` had the same shape.

## Two conventions for a refused write, and which one is the target (2026-08-18)

A main-process handler that either does the thing or doesn't answers in one of
two shapes, and the app currently uses both. **The target is THROWING**, via
`throwIfRefused` in `src/ipc-result.js`, applied at the preload seam.

The reason is not taste. `{ ok: false, error }` is a union whose success half
is a bare value — `rename` answers with a filename — so **the failure half is
a perfectly truthy result that reads as success**, and every caller that
forgets to check proceeds on it. Four of the five name-carrying call sites
forgot. The one that cost something was the undo of a rename: the store
refused, the renderer stored `{ ok: false, … }` as if it were a filename, the
undo closure returned normally, and the toast said **"Undid: rename to …"**
while nothing had happened. A thrown error is the only shape a caller cannot
ignore by accident — forget it and the action stops loudly.

- **`library.rename` throws.** So does anything added from here.
- **`library.duplicate` still returns the union** and is the next to move. Its
  one refusable call site checks, but says nothing when refused — a refused
  duplicate is indistinguishable from a cancelled one.
- **`library.generateFromSound` returns `{ ok: true, … }` / `{ ok: false, error }`**
  and is the one place that handles its own union correctly (`app.js`, checks
  `made.ok`, toasts `made.error`). It should migrate when it is next touched,
  and it is not urgent precisely because it is handled. **The thing to avoid is
  a THIRD shape**, not the second one sitting there correctly used.
- **A CANCELLATION IS NOT A REFUSAL.** `{ ok: false, cancelled: true }` is a
  file dialog saying somebody pressed Cancel. `throwIfRefused` passes it
  through — an error in front of a person who chose not to do something is
  worse than no message at all.

**`contextBridge` strips custom properties off a thrown Error.** Measured, not
assumed: `err.code` arrives `undefined` in the renderer with no own keys at
all, even though the seam sets it. Only `message` survives. So the message has
to carry the meaning — a renderer cannot branch on an error code from the main
process, and code that looks like it does is dead. The store's own sentence
("There's already a patch called “Alpha”.") is what the user ends up reading,
which is a reason to write those sentences for a person rather than for a log.

## A feature that was never wired up, and looked shipped for ten days (2026-08-20)

The Notes strip — a one-line pointer at the newest post on the website — did not
appear when a post went live. The reason was not the feed, the cache, or the
parse. **Nothing in the renderer ever called it.**

`ipcMain.handle('notes:latest')` and `sevenAPI.notes.latest` both existed and
both worked; running the handler's own regexes against the live feed returned
the right title and URL. There was simply no consumer, and there never had
been — `git log --all -S "sevenAPI.notes" -- src/app.js` is empty, so no
renderer half was lost in a merge. It was absent from the v1.3.0 tag too.

**Two things made it invisible for ten days:**

1. **The plumbing arrived as a side-carry.** It went in on 2026-08-10 in
   `8c40831` — *"Modeled reads blue, Sampled green"* — a commit about badge
   colours that also touched `main.js`, `preload.js` and `index.html`. Nobody
   returns to a badge commit to check whether its unrelated passenger got
   connected. **A capability added inside a commit about something else is a
   capability nobody remembers to finish.** Land plumbing in its own commit,
   with its consumer, or not yet.
2. **THE TELL IS A PRELOAD SURFACE WITH ZERO CALLERS.** `sevenAPI.notes.latest`
   was exposed, documented, and called from nowhere — and that is greppable in
   one line. Anything on `sevenAPI` that nothing calls is either dead or
   unfinished, and both are worth knowing:

   ```
   grep -c "sevenAPI\.<name>" src/*.js       # 0 means nobody is using it
   ```

**And the failure looked exactly like the idle state.** The strip is absent most
days because there is usually no new post, so "broken" and "nothing to say" were
one observable — the same shape as the Buttondown subscribe form and the
download report. Seven distinct paths all returned a bare `{ ok: false }`.

Every one of them now returns its own reason and logs it in the main process
(`[notes] no strip: …`) — never to the user, who opened the app to back up
presets and should not learn that a blog was unreachable. The parse lives in
`src/notes-feed.js` and the seen-state in `src/notes-seen.js`, both pure with
injected paths, so `npm test` can reach every refusal.

`SEVEN_RESET_NOTES` and `SEVEN_NOTES_DEBUG` are permanent, for the same reason
`SEVEN_RESET_DONATIONS` is: the state is one-directional, so without them the
feature can be seen exactly once per published post and no change to it could
be verified.

## A test that SKIPS on failure is worse than no test (2026-08-20)

The first version of `test/ui/scenarios/notes-strip.js` skipped whenever the
feed returned `{ ok: false }`. That meant **a 404, or a feed whose shape had
changed, would have gone green** — rebuilding precisely the property that let
the original bug hide, inside the test written to catch it. A skip reads as
"fine, not applicable" and nobody looks again.

Now only genuine unreachability skips:

```js
if (!latest.ok && /^feed unreachable/.test(latest.reason)) { note(); return; }
if (!latest.ok) { check(false, latest.reason); }   // everything else FAILS
```

**The general rule: a scenario may skip only for a precondition it cannot
control — no instrument attached, no network — and never for a result the
feature is responsible for.** When writing the skip, say which of the two it is.

**A DECLARATION THAT TURNS AN ASSERTION INTO SCENERY IS A DELETED TEST WEARING
SETUP'S CLOTHES.** Setup and sabotage look identical in a diff — both are a line
near the top of a test that changes the world it runs in — and only one of them
leaves the assertions meaning anything. The example that produced the rule:
`notes-strip.js` ends by asserting a dismissal was recorded, and
`SEVEN_NOTES_DEBUG` suspends exactly that check, so declaring it would have left
a green test asserting nothing at all. The runner REFUSES that flag by name
rather than trusting anyone to notice (`FORBIDDEN_ENV` in `test/ui/run.js`).
Before adding any setup line, ask which assertions it disarms.

**And a precondition a scenario CAN control, it arranges itself** (2026-08-21).
`notes-strip.js` dismisses the post it tests — the half most worth asserting,
since an unrecorded dismissal means the strip returns forever — and dismissal
is permanent. So it consumed the state it needed, passed exactly once, and
every run afterwards failed with "already dismissed · run with
SEVEN_RESET_NOTES=1". Correct, loud, and useless: CI never reads a failure and
re-runs, and neither does a person in a hurry.

A scenario now declares its launch state in its own source, and the runner
applies it:

```js
// @env SEVEN_RESET_NOTES=1
```

`SEVEN_`-prefixed names only, never inherited from the runner's own
environment — the state must be CHOSEN by the scenario and visible to anyone
reading it, not whatever the desk happens to have set. **`SEVEN_NOTES_DEBUG` is
refused by name**, because it suspends the seen check that scenario ends by
asserting: a declaration that turns a real assertion into scenery is a deleted
test wearing setup's clothes. A bad declaration fails that scenario alone
rather than crashing the run.

Related: prove a test fails for the reason you think. Deleting the consumer
reproduced the original bug and the scenario named it exactly ("the feed offered
X and nothing rendered — is the renderer half wired up?"). And an end-to-end
test cannot reach shapes the real world never serves: the mutation deleting the
title guard PASSED against the live feed, because the site always has titles.
That case only exists in `test/notes-feed.test.js`.

## A wrong conclusion recorded as settled (2026-08-20)

The arrow keys broke twice in two releases, and the second break was defended
by a comment written during the first fix.

The question is "which region do the arrows drive". It was answered by
`lastTouched`, a flag set when something was SELECTED — and both bugs were
states that set no selection. Each fix added a clause. 1.3.0's clause was never
true (opening a backup run is not selecting). 1.4.0's never reset (once a patch
had been clicked, left/right were swallowed for as long as the library stayed
open, and up/down kept driving the library's selection — AUDITIONING a
different patch on the instrument on every press — while the list on screen
never moved).

**A remembered flag cannot answer "where am I working now", because nothing
that happens on screen updates it.** Ownership of an input event is now derived
at press time from `document.activeElement.closest('#library, #bank-region')`
(`focusedRegion` in app.js). Focus is read from the DOM when the key is
pressed, and clicking anywhere else changes it — no clause to forget.

REGION level, not row: the lists re-render on every refresh, which destroys
focus on a child, so a row-level answer goes ambiguous immediately after each
refresh. The container survives its children being replaced. And a CLOSED
library owns nothing, also derived — `#library-head` is inside `#library`, so
the click that collapses the tray leaves focus in a region with nothing on
screen to drive.

`lastTouched` still exists and is still correct for the detail panel: both
regions hold a selection at once, the panel must show one, and "the thing you
last chose" genuinely is not derivable from the screen. **It must never again
decide who owns an input event**, and its declaration says so.

**The part worth more than the fix.** During the first fix, a measurement
established that with the library open the only reachable thing in
`#bank-region` is the collapsed strip, and that clicking it closes the library.
The measurement was right. The conclusion drawn from it — "so no gesture
reaches the bank region while a library list is live" — was wrong: a backup run
left open BEHIND the closed tray still answered both arrow axes. That
conclusion was written into a test file as settled, and a listener was deleted
on the strength of it.

**A wrong conclusion recorded as settled is worse than no comment, because it
stops the next person from looking.** A comment may record what was MEASURED
freely. When it records what was INFERRED from the measurement, say so, and say
what would falsify it.

Two scenarios now, because the two ways back to On the Seven are two different
DOM states: `arrow-ownership.js` closes the library, `arrow-ownership-open.js`
leaves a backup run open behind it and reproduces Daniel's gesture from the
release. The first passed green through the whole of the second bug.

## CURRENT STATE MUST NOT STAND IN FOR RECORDED FACT (2026-08-21)

A rule, not a note — it is the single root of every bug found in the sweep of
2026-08-20/21, and of the user reports that started it.

**The schema is not the instrument. Today's connection is not the connection a
file was made on. When something cannot be known, record its ABSENCE rather
than filling the gap with what happens to be in front of you.**

Where it had already gone wrong, in order of how permanent the damage was:

- **A copy rebuilt its provenance from the current connection.** Duplicating a
  patch while disconnected replaced the originating instrument with the
  schema's, producing a file whose own `soundList` lacked the sound the patch is
  made of. Measured: a Venice Grand CFX patch became a copy that resolved its
  own sound as `unavailable`.
- **A patch made offline named a phantom instrument** — the schema's 24 sounds
  and firmware `"1.37"` recorded as the unit it came from, when there was no
  unit. On an owner with expansions it is flatly false; their Seven reports 27.
- **A copy inherited the original's creation date**, so a patch made seconds ago
  read "Created 40 days ago". The correct value was in the same file one level
  up the whole time.
- **"⚠ Not installed" offline** compared a patch's sound against the SCHEMA and
  told a user his own installed expansion was missing (Rich Olivieri,
  2026-08-20). `src/expansions.js` had already got this right — offline it
  reports `status: 'unknown'` for every row and claims nothing — and the lesson
  did not travel to `library-store.js`, `library-view.js` or `renderer.js`.
  **FIXED IN 1.5.1** (2026-08-23), not in 1.4.0 and not in 1.5.0: `missing` is
  now `null` when nothing is connected — unknown, and deliberately not `false`,
  which would claim the sound IS present — the badge and the setlist `(!)` both
  require strictly `true`, and the library says once at region level why it
  cannot answer. Covered by `test/ui/scenarios/offline-no-badge.js`.

Two corollaries worth stating separately, because each was violated on its own:

- **`source.soundList` answers "what did the instrument this was made on
  have" — never "is this installed".** It is not a fallback for a missing
  device: it describes a different instrument at a different time, and using it
  to assert something about the unit in front of the user is the same error one
  step removed. Do not rediscover this as a clever idea.
- **A claim about hardware needs hardware.** "Installed", "missing", "not
  installed" and "available" are all claims about an instrument. Offline the
  app states what it knows about the FILE and says nothing about any
  instrument — with ONE line per region explaining why, never a marker per row,
  because the uncertainty is a property of the view and not of each patch.

**Its mirror is the section below — A RECORDED FACT MUST NOT STAND IN FOR
CURRENT STATE. Read both; the next bug of this family can arrive from either
side.**

**The general tell: a fallback whose fallback value is "whatever is loaded right
now".** `a || b` where `b` is current state is almost always this bug. It reads
as robustness and behaves as fabrication — and when it is written to a file, no
later code can tell it from a real reading.

## A RECORDED FACT MUST NOT STAND IN FOR CURRENT STATE (2026-08-21)

**The counterpart to the rule above, and the same failure running the other
way.** That one fills a gap in the record with whatever is loaded right now.
This one answers a question about right now with something written down once.
Both produce a confident statement nobody checked; they differ only in which
direction the staleness points. **Read them together** — a value is wrong here
either because it was copied when it should have been asked, or asked when it
should have been kept.

**First instance: `APP_TAG`.** `src/library-store.js` carried the literal
`'crumar-seven-editor 0.0.0'`, written into `source.app` of every patch file the
app has ever created. It was ACCURATE on 2026-08-09, the day it was typed —
package.json really did say `0.0.0` then — and it froze while everything else
moved. **All 54 files in Daniel's library record `0.0.0`**, so "which version
wrote this" is unanswerable for anything made before 2026-08-21, and no
migration can recover it.

Note what was NOT wrong: package.json has been the single source all along.
electron-builder stamps its `${version}`, CI's release guard compares the git
tag against it, and `app.getVersion()` reads it — verified against the SHIPPED
1.4.0 artifact rather than a stale local build (Info.plist and the asar's own
`package.json` both `1.4.0`). Nothing was missing. One copy had simply stopped
tracking.

**Second instance: "17 uncovered click-router branches."** That number came out
of an audit, was written down, and was then carried across weeks — into plans,
into a QA tier, into this file's own next-steps — as a current fact that nobody
re-derived. Re-measured on 2026-08-21 from the source: **53 distinct
selector-branches inside click listeners, of which 6 are uncovered by any
suite.** Three that had been counted as uncovered were already covered by
`library-view-picker.test.js` and `library-view-search.test.js` — the automatic
suite, at that. Where 17 came from cannot be reconstructed, so it is retired
rather than corrected.

This one is the rule applied to OUR OWN PROCESS rather than to code. A count is
a measurement, and a measurement has a date. Quoting one without re-taking it is
the same act as reading a cached value where a live read belongs — and it is
harder to catch, because a number in a plan has no test that can fail. **When a
figure is carried forward, say when it was measured; when it is used to decide
work, re-measure it first.**

**The tell is a literal, or a cached value, standing where a live read belongs.**
A version, a count, a date, a device's own answer. Ask whether the thing can
change while the app runs — if it can, storing it is a decision that needs a
reason written beside it.

Two things that follow, both learned the hard way here:

- **A test asserting the literal is the bug wearing a badge.**
  `assert(tag === 'crumar-seven-editor 1.4.0')` passes today and rots at 1.4.1.
  Assert that the value MATCHES THE SOURCE, whatever the source currently says.
- **When the default and the injection resolve to the same place, a test can
  pass while the wiring is gone.** `library-store.js` defaults to
  `require('../package.json').version` and `main.js` injects
  `app.getVersion()` — identical in dev, and different in exactly the case that
  matters. So a second test asserts the WIRING by reading `main.js` as text
  (it cannot be required — it pulls in Electron; same approach as
  `css-hazards.test.js`). Mutation-checked: delete the injection and it fails.

## AN UNDETECTABLE RISK IS NOT A DEMONSTRATED ONE (2026-08-22)

The third rule of this family, and the one that got furthest before anybody
noticed — because it reached USERS rather than a file.

The transfer summary told people: *"Sampled sounds may differ slightly if this
Seven has a different version of the sample set."* It shipped in `a2a12a1`
along with a `docs/DEVICE.md` section stating the same thing as an established
device fact.

The only evidence ever offered, in both places, was this: **there is no version
field anywhere in the protocol** — not in the sound spec, not in the globals,
not in the STRING space. That is a true and useful observation, and it
establishes that the app **could not detect** a version difference. It says
nothing about whether one can exist. **Absence of a version field is equally
consistent with there being no versions at all.**

Nothing else grounded it. No capture, no manual note, no vendor page, no user
report, and nothing in the app ever branched on a version — the string was the
only place the idea existed in running code. Crumar publishes ten downloads
supplying eleven sounds, one version each, and the owner had never heard of a
set being re-issued.

**The sharpest part is that the commit knew better.** Its own message says:
*"NO DETECTION, no per-patch warning, no version guessing — there is no signal
to work from, and a warning built on nothing teaches people to ignore
warnings."* It then shipped a sentence asserting the thing it had no signal
for. **The discipline covered the mechanism and skipped the premise.**

So: when you find you cannot detect something, you have learned about your
own instruments, not about the world. Before writing the hedge, ask what
establishes that the risk is real — and if the answer is "it would be
undetectable if it were", there is nothing to hedge about. A hedge is a claim.
It needs the same evidence any other claim needs.

Its siblings: **CURRENT STATE MUST NOT STAND IN FOR RECORDED FACT** and **A
RECORDED FACT MUST NOT STAND IN FOR CURRENT STATE**. All three are the same
failure — a confident statement nobody checked — and this one is the reminder
that the check applies to prose as much as to code.

## A CAUSE THAT WAS NEVER ESTABLISHED, ONLY MADE IMPOSSIBLE (2026-08-23)

A bank restore reported **"Bank 3 already matched — nothing needed storing"**
for eight slots, wrote nothing, and said it had succeeded. Seven of the eight
held a DIFFERENT SOUND and differed in 17 to 37 of 110 parameters. The app's
own list said so in the same window.

**The cause was never found.** What follows is what was ruled out, what was
closed, and what is still open — recorded this way on purpose, because the
tempting thing is to file it under whichever plausible story is nearest.

**It is session-dependent.** On a fresh app, the restore, a single send to a
chosen preset, and the row Send button all behaved perfectly — confirmed on
hardware. The failure came from a long session with many runs in it. *"Restart
the app first"* is not a fix and is not documented as one.

**Disproven, with measurements, and not to be re-checked:**

- the single send is not planned as an inverted bank walk (`startSlot(3, 1)`
  plans one write at index 0 and seven skips — pinned by a test)
- the modal cannot name one setlist and send another (the index is a STORE
  index; `list()` hands the view the raw `readSetlists()` array)
- the row Send button uses the row, not the selection
- **a read answered by the echo of an earlier write.** This was my own
  hypothesis and it was wrong: three auditions, 330 buffer writes, then a
  re-read of the same slot came back identical to the baseline, with ZERO
  surplus `PARAM_VALUE` frames. Instrumented and measured, not argued.

**Two paths WERE found that could produce a wrong "already held", and both are
closed** — but neither was demonstrated to have fired:

1. **the `0x45` never arriving.** `_currentSoundId` is a remembered broadcast,
   and when the lookup failed the sound check SILENTLY VANISHED rather than
   failing, leaving a parameters-only comparison.
2. **a short parameter table.** The guard asked only that the PATCH was not
   shorter than the table, which protects against a partial patch and not at
   all against a partial table — so fewer ids quietly meant fewer comparisons,
   and a slot could be called a match on six parameters.

Those are the pair the failure needs: one takes out the sound check, the other
takes out the parameter check, and the observed failure required both.

**What replaced them is a rule rather than a patch: SKIPPING REQUIRES POSITIVE
EVIDENCE.** Every input on that path must now PROVE a match; every way of
failing to establish one means "cannot confirm", and cannot confirm means
hold. Saying "already held" wrongly skips a preset somebody asked to be
written; saying "not held" wrongly costs a three-second hold that changes
nothing. The two mistakes are nowhere near each other in cost.

**And it now leaves a trace.** `src/slot-check-log.js` writes one line per slot
to `slot-checks.log` in userData — the sound id and whether the lookup
resolved, the table size the DEVICE reported beside the patch's own, how many
parameters were compared, the verdict, and which input refused. Not one of
those facts was recoverable after the fact, and any one of them would have
ended the search in a minute. Capped, always on: a debug mode somebody has to
enable is off on the day it matters.

**STILL OPEN, and not explained by any of the above: how "Bank 1 setlist
(2026-08-13)" came to be in Bank 3**, preset for preset and in order. Daniel
did not send it. Both closed paths only cause slots to be SKIPPED — neither
writes anything. An unexplained write to somebody's instrument stays an open
question rather than being filed under the nearest story.

## THE INSTRUMENT WENT SILENT UNDER HEAVY READ TRAFFIC (2026-09-08)

OBSERVED, NOT DIAGNOSED, and recorded that way on purpose.

During the buffer-persistence test the Seven stopped making sound. Every
parameter still read correctly over SysEx — `veq_vol` 81, the expression pedal
on FX 2 Rate rather than Volume, all 110 values identical to the record taken
before the test. So it was not a parameter state, and nothing the app had
written explained it. A power cycle restored the audio.

WHAT PRECEDED IT, in order: a 32-slot full read (~3,600 round trips), a
power cycle, a 110-parameter read, then an 8-slot Bank 3 sweep (8 Program
Changes and ~880 reads) inside a couple of minutes. The silence was noticed
after that.

WHAT IS NOT ESTABLISHED: that the traffic caused it. AND A SECOND RUN THE SAME
DAY FAILED TO REPRODUCE IT — the whole test was repeated on the same slot with
comparable traffic (a fresh 110-parameter baseline, a sound change, three
parameter writes, a hand recall and another 110-parameter read) and the
instrument stayed audible throughout. So "heavy reads silence the Seven" is not
merely unproven, it is contradicted by the one attempt at repetition.

That makes it a single unexplained occurrence with something else in it, and
the honest description is that we do not know what. Do not carry it forward as
a property of read traffic; the next person meeting it should start from
scratch rather than from this paragraph's suspicion.

WHY IT MATTERS ANYWAY: a backup run is ~3,600 round trips, which is the same
order as what preceded this. If heavy reads can leave the instrument silent
until power-cycled, a user could meet it after a backup and reasonably blame
the app for breaking their piano. Nobody has reported it.

ITS SIBLING is the sweep that was observed stopping at slot 12 with the
instrument attached and was never diagnosed, because the feature was being
removed anyway. Two unexplained instrument states under sustained MIDI
traffic, a fortnight apart, both cleared without understanding them.

**It does not undermine the readings it happened during.** Parameter reads are
SysEx and answered correctly throughout; audio output is a different
subsystem. The buffer-persistence result stands on values that were read,
echoed and compared, not on anything heard.

If it happens again, the thing to capture BEFORE power-cycling is whether the
device still answers `0x70` STRING 4 and whether a fresh recall restores audio
without a power cycle. Both are one command and neither survives a reboot.

## CoreMIDI REFUSES A CLIENT PART-WAY THROUGH A FULL UI RUN (2026-11-14)

OBSERVED, NOT DIAGNOSED. A third unexplained MIDI-layer state, and the first
one that is about the HOST rather than the instrument.

Three scenarios in a 44-scenario run died with:

```
MidiInCore::initialize: error creating OS-X MIDI client object (-304).
libc++abi: terminating due to uncaught exception of type RtMidiError
```

exit code 1, in the MIDI layer, before the renderer ran — so the app produced
no `[ui-test]` line and the runner could only say the app had not reported.

**It is not the scenarios and not any one branch.** Three runs the same
afternoon hit three different sets: `hold-fake-button` + `switch-patch-guard`,
then `backup-grid` + `engine-art-slot` + `modal-buttons`, then `backup-grid` +
`engine-art-slot` + `hands-on-panel-cc-follow`. Several of those have not been touched
in months. Every one of them PASSES when run on its own, immediately
afterwards, with the instrument attached — checked for `backup-grid` and
`engine-art-slot`.

**What it correlates with is ~44 app launches in a few minutes**, each creating
and discarding a CoreMIDI client. CLAUDE.md's 2026-11-13 full run was 43/0/3
with no sign of it, and so was the run before this branch, so it is new as of
today's working session rather than a property of the suite.

**WHAT IS NOT ESTABLISHED:** that the launch rate causes it. Nothing was
instrumented, no client count was read, and the error code was not traced to a
CoreMIDI constant (-304 is not one of the documented `kMIDI*` values).

**It cannot be caught in JS.** RtMidi throws a C++ `RtMidiError` out of
`MidiInCore::initialize` and nothing catches it, so the process aborts — a
try/catch around `connect()` would not have seen it, which is worth knowing
before anyone goes looking for a missing guard in `seven-midi.js`.

So a full-suite red of two or three scenarios with "the app died before
reporting" is worth re-running the named scenarios individually before
believing it. If it becomes routine, the thing to capture is whether a pause
between launches clears it and what `MIDIClientCreate` actually returned.

## A -f PATTERN KILLS WHATEVER SHARES THE STRING (2026-11-18)

`test/ui/run.js` refused to start while the editor held the instrument and
told the reader how to free it:

```
Quit it first (or run: pkill -f "crumar-seven-editor"), then run this again.
```

**That line kills a Claude Code session working in this repo.** `pkill -f`
matches the whole COMMAND LINE, and a session's command line carries the repo
name inside a permission rule (`Read(//Users/…/crumar-seven-editor/…)`). It
was in the runner's own output, so the obvious thing to do with it was to run
it.

**The irony is that `test/ui/app-running.js` already knew better.** That module
exists because the old detector scanned `ps -Ao command` for the repo name and
matched shells that merely mentioned it — so it was rewritten to match the
EXECUTABLE path from `ps -Ao comm=`, which a process cannot spell however it
likes. The careful detection then printed a loose pattern for the reader to
run: the looseness was removed from the code and handed to the human.

**IT NAMES THE PROCESS IT FOUND.** The runner had to detect the app to print
the message at all, so `appRunningPids()` returns the pids and the refusal
says `kill <pid>`. A pid matches one process. A pattern matches whatever
happens to share the string, and what shares it changes over time — nobody
adding a permission rule to a session was thinking about this message.

**AND THE TWO BROAD PATTERNS ARE GONE TOO** (Daniel's call, same day).
`.claude/settings.json` allowed `Bash(pkill -f MacOS/Electron)` and the
permission-habits example below ran `pkill -f Electron`. Neither was built from
the repo name, so neither was the bug above — but both matched **every Electron
app running from a dev checkout**, which on this machine is the JUNO-Xtra,
JP Patches and Hammond M-solo editors as well as this one. Freeing one MIDI
port took down three other projects mid-work.

**THERE IS NO NARROWER PATTERN, AND THAT IS THE FINDING.** The app's main
process is `<repo>/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`.
Every segment of that except the repo directory is shared by every Electron dev
checkout — and the repo directory is the one thing a pattern must not match,
because that is the bug above. So the pattern cannot be narrowed; it has to be
replaced by logic that finds a pid.

`scripts/quit-editor.sh` does that, and the rule is its name:
`Bash(./scripts/quit-editor.sh)`. Same trade `dev-offline.sh` already makes —
one script, one rule. It resolves the repo from its own location so another
checkout can never match, mirrors app-running.js's two conditions (under this
repo, and ending in `/Contents/MacOS/Electron` so helpers are excluded), takes
`--list` to report without changing anything, and says that it cannot tell
whether a sibling session is mid-run rather than implying it checked.

**SIGTERM, AND NEVER `kill -9`.** This app writes to the instrument and to the
library. A transfer walk interrupted between the recall and the store leaves a
preset half-written on hardware that no local cleanup can undo, so the script
waits five seconds and then asks a human to look rather than reaching for a
bigger hammer.

## A MEASUREMENT THAT IS WRONG FOR ONE OF THE TWO THINGS IT COMPARES (2026-11-18)

Third member of the family above, and the one that hid the longest.

`one-header-line.js` asserted that the two column titles sit on the same
baseline as the word tabs. It was green for weeks. Daniel could see they
were below the row, and he was right by **4.6px**.

**The formula centred the line box in the element's RECT:**

```js
r.top + (r.height - lineHeight) / 2 + (L - (A + D)) / 2 + A
```

which is only correct when the padding is **symmetric**. `.top-tab` carries
`padding: 0 0 7px` and a 2px bottom border — all of it BELOW the text — so
the term added 4.5px that is not there and reported every tab's baseline
4.5px low. `.col-title` has no padding, so ITS number was right. **Comparing
the two made a 4.7px gap read as 0.2.**

**NEITHER SIDE WAS OBVIOUSLY WRONG, which is what makes this worth its own
heading.** A fixture that cannot express the thing under test (above) is
visible once you ask what the fake would have to DO. A test that asserts the
buggy behaviour (below) is visible once you ask which of two things it pins.
This one looks correct in every way at the call site: real elements, real
font metrics, a plausible formula, a number that agreed with a comment.

**IT TOOK A SECOND SET OF MEASUREMENTS DOWN THE SAME WIRE.** The defect was
found by measuring all FIVE baselines on that row rather than one tab against
one title: the three tabs came out 4.5px below the logo's strut, which is the
element the flex row is actually baseline-aligned against, and a 4.5px gap
between things the browser is aligning is not a layout fault — it is an
arithmetic one.

**AND IT HAD ALREADY CORRUPTED A DECISION.** `#detail`'s `padding-top` was
swept with this formula to land the titles on the tabs' line, and RE-SWEPT
with it after `.top-tab`'s invalid font shorthand was fixed — "the number did
NOT have to change" was measured twice by the same broken instrument. It was
33.5px; it is 28.9px.

The transferable part: **when a comparison depends on a derived quantity,
derive it for BOTH sides from first principles at least once.** The formula
was right for the element it was written against and wrong for the one it was
later pointed at, and nothing in a green run can tell you which.

## A FIXTURE THAT CANNOT EXPRESS THE THING UNDER TEST (2026-08-23)

Second instance, so it gets a name: **a test is only as honest as the fake it
runs against.**

`fakeMidi` hardcoded `soundId: 0` in its recall burst. `fakeWithSlot` had
always accepted a `burstSoundId` parameter and it did NOTHING — so no test
could reach the runner's sound comparison at all, and two tests written
specifically to check it passed while asserting nothing.

The first instance is CLOSED (2026-09-08): `FakeSeven.readParamValue` returned
64 for every id regardless of a parameter's max, and is now
`(p.id * 7) % (p.max + 1)` — distinct per parameter, inside each one's range.

Both have the same shape: the fixture is incapable of producing the state the
test claims to check, so the test passes for a reason that has nothing to do
with the code. Coverage cannot see it. Mutation testing catches it only if the
mutation happens to be in the part the fixture can express.

**When writing a test against a fake, ask what the fake would have to DO for
this test to fail.** If the answer is "nothing it can do", the test is
scenery. The cheap check: set the fixture's input to something absurd and
confirm the test fails.

## A RULE IN THIS FILE IS NOT A RECORD THAT IT WAS DONE (2026-08-23)

The fourth member of the family above, and the first one where the thing that
went wrong was **reading this file**.

The entry immediately above ends "…which are the modules that must now follow
it". That is an INTENTION. It was read as a record of a completed fix, and the
claim "with your Seven disconnected, patches are no longer wrongly flagged"
went into the **published 1.5.0 release notes** — for a fix that was not in
1.5.0. It had to be cut from the release body afterwards and shipped as 1.5.1.

What had actually shipped was everything AROUND the fix, which is what made it
convincing: `SEVEN_NO_DEVICE` so the offline state could be tested at all, the
Model/Sample pill removal, and this rule. The infrastructure and the intention,
written up thoroughly, with the fix itself missing from the middle.

**The tell was available and not looked at.** `test/library-store.test.js` still
asserted `offline.missing === true`, commented "unknown to this build while
nothing is attached" — the bug, written down as an expectation. A fix cannot
land while the test that contradicts it is green, so a surviving test of the old
behaviour is proof the fix did NOT land.

So, before repeating a claim from this file:

- **A rule says what should be true, not what is.** Sections here are written in
  the imperative — "must", "never", "now follows" — because they are rules. None
  of that is evidence that any code obeys them.
- **Check the code, or the test, before repeating it to a user.** One grep.
  `git log -S` on the behaviour, or read the assertion that would have to have
  changed.
- **And it applies hardest to release notes**, which are the one place a wrong
  claim reaches somebody who cannot check it. The user this one named is the
  person who reported the bug.

Its siblings: **CURRENT STATE MUST NOT STAND IN FOR RECORDED FACT**, **A
RECORDED FACT MUST NOT STAND IN FOR CURRENT STATE**, and **AN UNDETECTABLE RISK
IS NOT A DEMONSTRATED ONE**. All four are a confident statement nobody checked.
This one is the reminder that this file is a source like any other, and gets
checked like any other.

### HOW TO RETIRE AN ENTRY: STRIKE THE CLAIM, KEEP THE MEASUREMENT (2026-11-16)

The convention this file had been using without stating, made explicit after
the audit of 16 Nov found five headings reading as open when the work was done.

**Strike the claim through, name the commit that settled it, and keep the
evidence under it.** Do not delete the entry.

- **A deleted entry cannot be told from one that was never written.** The next
  reader meets silence and has no way to know whether a thing was fixed,
  decided against, or simply forgotten — which is how a closed question gets
  re-opened and a session spent re-deriving an answer that already existed.
- **The measurement usually outlives the claim**, and is the part worth
  keeping. `.top-tab`'s entry is the example: the claim ("NOT fixed —
  Daniel's call") was a day stale, but the measurement under it — the parsed
  rule carrying no `font-size` at all, the tabs computing to 400 13.333px —
  is why anyone believes the diagnosis at all.
- **SAY WHEN THE ANSWER CONTRADICTED THE ENTRY'S OWN PREDICTION.** That entry
  said two things "must be re-derived when it is fixed" and implied they would
  move. Re-derived, the baseline moved **0.2px** — because the nav row is
  baseline-aligned to the LOGO, whose height is a fixed 28.2px drawing rather
  than type, so the word tabs were always aligning to it and not the reverse.
  An entry retired without that would leave the wrong model of the layout
  standing while looking tidy.
- **A struck entry is how a later audit tells a fixed thing from a forgotten
  one.** That is the whole point: the record of the decision is the deliverable,
  not the tidiness of the file.

### A DELETE COMMIT IS NOT THE STATE OF THE BRANCH (2026-12-05)

**When an audit is about to say a thing is GONE, grep the source before
reporting it.** The 1.5.7 release-note audit reported "there is no longer any
way to overwrite an existing library patch", citing `37a707a` — which did
delete the `Update “X”` row, and recorded the loss in its own message. But
`0722fa2`, three commits later, BROUGHT IT BACK as `Overwrite “<name>”`:
`updateRow()` in `src/save-plan.js`, pushed from both doors, and tested on the
instrument by Daniel on 4 Dec. The claim was true for a few hours of branch
history and false in the shipped code. One grep would have caught it.

An audit that walks commits in isolation reports **the state of a moment, not
the state of the branch** — and 183 commits is long enough for a thing to be
removed, reconsidered and restored with neither commit mentioning the other.
`git log` establishes what happened; only the code establishes what is true
now. It bites hardest on a claimed REMOVAL, because that is the one line in a
release note that sends a reader hunting for a feature that is still there.

Same shape as the audit of 20 Nov, which found eight list entries describing
work that had since landed. There the stale record was a document; here it was
a commit. Neither is current state.

## THE APP MEASURES ITSELF, SO DEVELOPMENT MUST NOT COUNT (2026-08-25)

The daily ping shipped with `src/telemetry.js` deciding and `main.js` sending
(`PING_URL`, deferred 10s after `whenReady`). Within hours of the relay going
up, thissevengoestoeleven.com/metrics reported **"Versions running: 2"** and
the second one was **1.5.3 — a version nobody had**.

`npm start` and every UI scenario launch the same app against the same
production endpoint, and any scenario alive past ten seconds checks in. So
development was inflating the figures, and the VERSION BREAKDOWN — the half
the release note promises the user — was naming builds that had never shipped.

**Wrong in the one direction that discredits a number: upward, in the author's
favour, from the author's own machine.** A metric that counts its own author's
testing is not a metric, and nobody outside can tell by looking.

The gate lives in `telemetry.js` with the rest of the decision, so it is
testable without an endpoint, and it **reports its reason** — a quiet false
would be indistinguishable from a broken ping, which is the shape this project
keeps getting caught by.

**`packaged` DEFAULTS TO TRUE, deliberately, and the asymmetry is the whole
argument.** A caller that forgets the option pings from a dev build: visible,
one stray row, fixable. Defaulting the other way means a forgotten option
silently stops telemetry in the SHIPPED app — which looks exactly like nobody
using it, and nothing would ever say otherwise. **When a default has to be
wrong sometimes, make it wrong in the direction that announces itself.**

That default is also why a unit test cannot prove the wiring: in dev, the
default and a correct injection agree. `test/source-wiring.test.js` reads
`main.js` and asserts it passes the real `app.isPackaged`. **Mutation-checked:
delete the option and all 15 unit tests still pass while the wiring test alone
fails.** Identical in shape to the APP_TAG lesson, applied before it cost
anything this time.

`SEVEN_PING_DEV=1` is the deliberate way to reach the real endpoint, and only
that exact value — **presence is not consent**, so a stray empty or
truthy-looking value stays shut. Two properties easy to break later: a dev run
that declines does NOT consume the day (so the shipped app on the same machine
still checks in), and **opting out beats the override** — a debugging flag must
never overrule a person saying no.

**The general rule, and it is not only about telemetry:** anything the app
reports about the world will be produced by the test suite too, because the
suite runs the app. Before shipping a counter, a log upload, a crash report or
an email, ask what the suite does to it.

## The exit code was fine; the pipe was not (2026-08-25)

Recorded because it produced a confident wrong claim about this repo, not
because the code needed changing.

`npm run test:ui | tail -40` reports **the exit status of `tail`**, which is
always 0. Two runs were read that way — one that refused to start and one with
three failures — and both looked like a runner that exits 0 on failure. It
does not: `run.js` exits **1** on any failure and **2** when it refuses to
start because the app is holding the instrument. Verified unpiped.

**A pipeline's status belongs to its last command.** Redirect to a file and
read `$?`, or the shell will quietly answer a different question than the one
asked — and "the test runner has a false-green bug" is a much more interesting
answer than "I piped it", which is exactly why it was believed.

## A test that asserts the buggy behaviour DEFENDS it (2026-08-20)

Fourth time this shape has cost something here, so it gets its own heading. A
test that pins down what the code currently does — rather than what it should
do — does not merely fail to catch the bug. **It fights the fix**, because
correcting the code turns the suite red and the next person reads that as
evidence they are wrong.

The instances, in order of what they cost:

- `wfp` redaction: the fake instrument returned `wfp: '[wfp redacted]'` itself,
  so the test asserted a string the fixture hard-coded, and Rule 6's primary
  defence could be deleted with the suite green. **CLOSED** — the fake now
  hands over a real password and the parser has to do the work. Mutation-proved
  2026-09-08: four tests fail without the redaction.
- `test/ui/scenarios/notes-strip.js` skipped on `{ ok: false }`, so a 404 would
  have gone green — rebuilding the exact property that let the original bug
  hide, inside the test written to catch it.
- `arrow-ownership.js` closed the library before pressing anything, and so
  tested the one path that worked.
- `test/library-store.test.js:924` asserted `missing === true` while nothing was
  attached, commented "unknown to this build while nothing is attached" — the
  offline "⚠ Not installed" bug stated as an intention. **CLOSED 2026-08-23**,
  inverted in the same commit as the code, as it had to be. It was also the
  evidence that the fix had never landed: it was still green three days and two
  releases later, which is only possible if nothing had contradicted it.

When writing a test, say which of two things it pins: **behaviour somebody
decided on**, or **behaviour that happens to be there now**. The second kind
needs a reason in the comment or it should not be written.

## A TEST THE CODE CANNOT FAIL IS A RECORD, NOT A TEST (2026-11-18)

Daniel's rule, and it will recur, because this project answers questions by
asking the instrument and the answers arrive wearing a scenario's clothes.

**A scenario that establishes a fact about the INSTRUMENT goes behind a probe
flag. A scenario that asserts what THIS APP does stays in the regression
pass.**

The test is one question: *could any change to this repo make it fail?* If the
answer is no, it is a record. It will pass forever, it cannot catch anything,
and in this project it is not free — it costs a person standing at the panel
on every device pass, which is the scarcest thing the suite spends.

**The two that produced the rule**, both gated behind `SEVEN_PEDAL_PROBE=1`:

- `pedal-position-probe.js` established that the destination parameter is
  **not modulated** — `veq_vol` read 127 with the pedal up and 127 held down —
  so the pedal's effect cannot be read back at all.
- `pedal-cc-scaling.js` established that **CC 11 carries the raw position** and
  ignores `exp_mn`/`exp_mx`, proven with the range narrowed to 40/80 so that
  raw and scaled could not produce the same numbers.

Both are facts about FW 1.37. No edit to this app can make either false, and
between them they cost two more hands-on steps per pass — the device pass went
from four to six in a single afternoon, which is how the rule got written.

**`hands-on-pedal-live-mark.js` STAYED IN, and the contrast is the whole distinction.**
It asserts what the app does with that CC: the mark appears only once the pedal
has spoken, it lands where the last message said, it takes no press, and the
sweep costs one render. It caught a real bug within an hour of being written —
the mark could never be *born*, because the render that draws it was suppressed
for every message including the first.

**THE ANSWER IS THE DELIVERABLE, NOT THE SCENARIO.** A probe that is gated and
forgotten has lost nothing only if its finding is written down somewhere a
reader will meet it — `docs/DEVICE.md` here, with the command to re-run it. The
scenario then exists for the one event that makes the question live again: a
firmware update. Gate it, record the answer, and say how to re-run.

**THE TELL, when the header does not say "INVESTIGATION":** `ui.check(true, …)`.
An assertion that cannot fail is a note with a tick on it, and it inflates the
green count. Two in the suite as of this date, both deliberate reports rather
than mistakes, and **neither is moved — Daniel asked for them reported, not
changed**:

- `save-slot-spacing.js:123` records which of the picture and the text rows is
  taller. Either answer passes.
- `amp-switch-read.js:139` records whether the pill followed the instrument.
  Either answer passes.

Two others are legitimate: `notes-strip.js:75` sits after a guard that returns
on failure, so the tick means "we got here", and `hands-on-signal-hook.js:24` is the
harness self-test, where reaching the line IS the result.

**ONE CANDIDATE WAS FOUND AND LEFT IN PLACE, with the argument both ways,
because the answer is genuinely not clear.** `param-read-cost.js` times one
parameter read over the wire and asserts `med < 100ms` and `med < all/4`.
Those are mostly properties of the instrument and the USB bridge — but a change
to the read path *could* breach them, so the code can fail it, which puts it
the right side of the line by a narrow margin. It also needs no hand, so it
costs seconds rather than a person. Recorded here so the next reader does not
have to re-derive the argument. The three other scenarios whose headers call
themselves investigations — `amp-switch-read.js`, `fx2-delay-map.js` and
`fx2-delay-display.js` — all compare the app against the device, so the app can
fail all three, and all three stay.

## Two coordinate conventions, one seam apart (2026-08-20)

`midi.recall(bank, preset)` is **0-BASED** — it sends `bank * 8 + preset` as a
global program number. The transfer runner is **1-BASED** —
`(bank - 1) * 8 + slotIndex`. Both describe "bank and preset" and they are one
IPC call apart.

`recall(3, 1)` therefore lands on **Bank 4, preset 2**, not Bank 3 preset 1.
That happened while verifying a store: the instrument was moved to a slot
nobody asked for, what Daniel played was a different bank entirely, and the
mismatch read as "the restore corrupted my preset" for several minutes. The
store itself had gone to the right place all along.

Before reading a slot back, work out the program number explicitly and say
which convention you are using. A read that lands on the wrong slot does not
fail — it returns somebody else's patch, confidently.

## The instrument does not store patch names (2026-08-20)

The Seven holds 110 parameters and a sound. A NAME exists only in the
`.sevenlib.json` on the computer, which is why the format makes the sound name
authoritative and the patch name provenance.

So "is Bank 3 preset 1 Kitchen Dishes Delay or Tine Piano?" can have no answer
from the hardware, and the question cost real time. Both files existed,
captured from Bank 3 preset 1 and Bank 4 preset 1 — and they differ in **0 of
110 parameters**. One set of values, two names, and nothing playable tells them
apart.

When someone reports a slot holding the wrong patch, compare PARAMETERS, not
names. The runner already does this and says it in one line:
"Preset 1 already holds this patch" is a verified 110-parameter read, and it is
better evidence than any sampling of five values by hand.

## Still open from the QA pass

In Daniel's order, items 3 and 4 of five:

- ~~**`wfp` has no real test.**~~ **CLOSED.** `test/seven-midi-globals.test.js`
  drives the real `parseGlobals` against replies carrying an actual password,
  and `backup-runner.test.js`'s fake now returns `wfp=hunter2-correct-horse`
  rather than the redacted string it used to hand back. MUTATION-PROVED
  2026-09-08: change `out.wfp = WFP_REDACTED` to `out.wfp = val` and FOUR tests
  fail, including "a real password does not survive parseGlobals", "a password
  containing an = is still gone" and "wfp appearing twice leaves nothing
  behind".
- ~~**The fixture ignores each parameter's max**~~ **CLOSED.** `deviceValue` is
  `(p.id * 7) % (p.max + 1)` — a different value per parameter, inside each
  one's range, with the fixtures derived from the same function so the two
  cannot drift apart.
- **Hardware, when the Seven is next plugged in**: the mismatch gate has still
  never met a real mismatched unit (`SEVEN_FORCE_MISMATCH` needs a device,
  since it synthesises the verdict during connect), and unplugging mid-transfer
  and mid-connect is unexercised. Mid-backup IS exercised and is graceful:
  completed slots kept, the run labelled "failed", nothing corrupted.
- **Test-layer gap**, ranked by cost and RE-MEASURED 2026-09-08 (the previous
  figures were from mid-August and every one had drifted — 3348 for app.js
  against 4309 today): `app.js` (4309 lines, a handful of UI scenarios),
  `main.js` (1234, no unit tests; some wiring asserted as text by
  source-wiring.test.js), `audition.js` (1044, none), `seven-midi.js` (947,
  param table only), `modal.js`, `preload.js`, `undo.js`. The pattern holds:
  the further from a pure function, the less coverage — and the bugs found by
  hand are in that half. A count is a measurement and has a date; re-take it
  before using it to decide work.

## THIS THREAD IS NOT THE ONLY WRITER (2026-09-08)

Both repos are worked on by more than one Claude session. On 2026-09-08 the
local site checkout was **8 commits behind**, and three of those were
substantive work from a session on 3–4 September that this thread knew nothing
about. The relay had also been purged by that session — so a task list here
that said "purge the dev pings" was describing work already done.

**PULL BEFORE YOU JUDGE STATE, and never report local state as current state.**
A stale checkout does not look stale; it looks like the truth. Everything in
this file, every "still open" item and every count, is a claim about a
repository that somebody else may have moved since.

Two tells worth knowing:

- **`git log --format=%an` will not identify the other session.** Every commit
  here is authored `Daniel Spils`, because a Claude session commits as him. The
  distinguishing mark is the `Co-Authored-By: Claude` trailer plus the DATE —
  and a gap in this thread's own dates is the real signal.
- **A bot commit is not another writer.** Of those 8 commits, 5 were
  `github-actions[bot]` doing the daily metrics refresh. Counting those as
  human work overstates the problem; the question is always which commits carry
  a decision.

The cost when it goes wrong is not a conflict — git catches those. It is
DUPLICATED OR CONTRADICTORY WORK: two sessions each purging half a KV store, or
one re-fixing what the other fixed with different reasoning, leaving two
explanations in the history for one change.

**And a second cost, found on 2026-11-13 — see the section below.** The
checkout is shared, so one session's `git add -A` commits another's
unfinished work under a message about something else entirely.

## `git add -A` IS NOT YOURS TO RUN HERE (2026-11-13)

The working tree belongs to every session at once, and `git add -A` /
`git commit -a` stage whatever is in it — including the half-finished
work of a session that is still typing.

`bc0f56c` says **"Record the channel fix's hardware verification"** and was
meant to be docs-only. It carries `docs/DEVICE.md` (+32) and, with no
mention anywhere in its 23-line message, **312 added lines of the backup
grid** (326 changed, counting the 14 it removed):
`src/app.js`, `src/index.html` and `src/modal-panel.js`, from another
session that was mid-build in the same checkout. It was pushed before
anyone noticed. The grid's own commit is `6068870`, which carries the
tests, three later corrections, and a pointer back.

**Nothing was lost, and it was deliberately not rewritten.** The other
session still had the tree open, and `main` was already public: a
force-push to tidy a message is not worth a second session's working
state. The history says what it says and the next commit explains it.

Why this is worse than it sounds, and not merely untidy:

- **IT REBUILDS THE EXACT HAZARD THIS FILE ALREADY HAS A SECTION ABOUT.**
  "A capability added inside a commit about something else is a capability
  nobody remembers to finish" was written after the Notes strip arrived as
  a passenger in a commit about badge colours and sat unwired for ten
  days. This is the same shape arriving from the other direction — not
  carelessness inside one session, but one session's sweep catching
  another's work.
- **`git log -S` and `git blame` now answer wrongly.** Somebody tracing
  when the grid landed gets a commit about MIDI channels. The message is
  the only index this project has, and it was silently made false.
- **It is invisible from the sweeping side.** The session that ran it was
  reviewing a docs diff; the passengers never appeared in anything it
  read.

So: **commit with an explicit pathspec.** `git add <paths>` and
`git commit --only <paths>`, named from a `git status --short` you have
actually looked at. If `git status` surprises you — files you did not
touch, or your own changes already gone — stop and find out which session
owns them before committing anything.

Two related reflexes, same cause:

- **`git status` reporting a clean tree is not proof your edits are
  unsaved-free.** They may be committed already, by somebody else. The
  tell on 2026-11-13 was a clean `git status` with the edits plainly on
  disk, which reads as "nothing changed" and means the opposite.
- **Before stopping the app or running `npm run test:ui`** — which
  refuses while the editor holds the instrument — check for a live sibling
  session first (the desktop app can list them). That editor may be
  somebody's hardware session mid-run. **Stop it by pid, never by `pkill -f`
  on a pattern:** the runner's refusal prints `kill <pid>` for the process it
  actually found. See "A -f PATTERN KILLS WHATEVER SHARES THE STRING" below. The grid's scenario was run in an
  isolated second instance instead (`SEVEN_NO_DEVICE=1` plus a scratch
  `SEVEN_LIBRARY_DIR`), which needed nothing killed.

## The website (this-seven-goes-to-eleven)

Download buttons resolve the newest release's actual .dmg/.exe at runtime
(`assets/js/download.js`) — no version is written anywhere; buttons ship
pointing at /releases/latest so they work with JS off. The header's MAC and PC
buttons were never wired at all until 2026-08-17. SVG anchors need
`setAttribute('href')`; assigning `.href` fails silently. A SmartScreen note
sits under the PC button. `/metrics/` reads `docs/metrics/data.json` and counts
INSTALLERS only — latest.yml is the updater checking in. GoatCounter is live at
`thissevengoestoeleven.goatcounter.com`; page views and downloads are never
added together. The daily download-report email works and sends.

**The donation ask is built** (`src/donations.js` + the modal in app.js), per
docs/DONATIONS.md: three triggers, fires on DISMISSAL of a completion summary,
two showings ever at least 7 days apart, then never automatically. "I already
donated" and "Don't ask again" are permanent. Help ▸ Support this app never
counts as a showing. Daniel's revised copy, no numbers in the ask.

## How to check your work

Two suites and a way to drive the real app. **Use them before reporting
anything as working** — most of the mistakes this project has produced were
confident reasoning about code that a ten-second measurement would have
contradicted.

```
npm test          # unit suites (node:test)
npm run test:ui   # scenarios in test/ui/scenarios/, driving a real window
npm start         # the app; keep an instance running while working
```

**How long the suites take, measured 2026-08-21** — because the alternative is
everyone forming a theory:

```
npm test         ~6s     373 pass
npm run test:ui  204s     23 passed, 0 failed, 3 skipped  (Seven CONNECTED)
```

An attached instrument does NOT make the UI suite slow. A run once timed out at
ten minutes and that was recorded in a commit message as "the full suite now
exceeds ten minutes with the instrument attached" — **wrong, and it was one
observation turned into a property.** A device-attached run had completed
earlier in the same session, which was the counter-evidence sitting in the
scrollback. The stall was almost certainly the machine sleeping mid-suite.

**What the wrong belief cost:** a full-suite run was skipped before a commit on
the strength of it, and the suite would have answered in three and a half
minutes. That is the part worth remembering — a made-up cost is paid in the
checks you stop running.

Retimed with any real change to the suite. A number with a date beats a claim,
either way round.

### Test cadence for the rest of the 1.5.0 release (2026-08-23)

Running the full UI suite after every small change was costing more than it
caught. Daniel's amendment:

- **Every commit, no exceptions:** `npm test` (unit + lint — seconds, not
  optional), plus **the UI scenarios that cover what was touched**.
- **Before changing any user-facing string:** grep the whole repo for it
  first. If a scenario asserts it, that scenario is part of what was touched
  and runs with the rest.
- **Once, at the end of the batch, before the RC is built:** the full UI
  suite, **with the Seven plugged in**. That run is the proof; everything
  before it is a filter.
- **If a targeted run goes red for an unexpected reason, stop treating the
  change as small and run the full suite.** The cadence is an efficiency, not
  a licence to assume scope.

The rest of the working agreement stands: one item, one commit, pushed, read
the whole diff before committing, report and stop.

**Only `npm test` runs by itself.** Its glob is `test/*.test.js`, which never
descends into `test/ui/` — so no scenario is in the default suite or in CI,
and a scenario is a guard only while somebody remembers to type the second
command. When a change is covered by both, say which half is automatic; two
tests where one of them only fires on request is one test and a good
intention.

**`SEVEN_UI_TEST=<file.js> npm start` runs a script inside the running
renderer and prints what it found.** This is the important one. It is how a
layout question gets an answer instead of an opinion:

```js
// /tmp/probe.js — then: SEVEN_UI_TEST=/tmp/probe.js npm start
(async () => {
  if (!(await ui.requireDevice())) return { skipped: 'no instrument attached' };
  await ui.openLibrary();
  const bar = document.querySelector('.params .param .param-bar');
  ui.note('bar left ' + Math.round(bar.getBoundingClientRect().left));
})()
```

`ui` gives you `$`, `$$`, `sleep`, `note`, `check`, `waitFor`, `waitEl`,
`click`, `openLibrary`, `selectBankPreset`, `requireDevice` (see
`test/ui/harness.js`). The window is real, so `getBoundingClientRect`,
`getComputedStyle`, `getAnimations` and friends all work.

**`SEVEN_FORCE_MISMATCH` forces the write gate CLOSED**, which is the only way
to see the mismatch banner and the "Report this instrument" path on an
instrument the app recognises. That path exists solely for someone whose Seven
this project has never met, so it cannot otherwise be reached on this hardware
at all — and it needs re-checking after any change to the banner, the report
builder, or the report IPC.

```
SEVEN_FORCE_MISMATCH=1 npm start        # gate closed; real firmware named
SEVEN_FORCE_MISMATCH=1.22 npm start     # …and the banner says 1.22
SEVEN_FORCE_MISMATCH=nofw npm start     # …with an unreadable firmware string
```

**`SEVEN_NO_REVEAL=1` records where the folder button WOULD have opened,
instead of opening it.** Revealing spawns a real Finder window that a test
cannot un-open, but a flag that merely suppressed the call would give a test
passing because nothing happened — and "nothing happened" is
indistinguishable from "the wrong folder was revealed", which is the only
failure worth catching here. Both branches answer `{ revealed, path }`.
Contract measured before it was used: with the flag, `revealed:false` and
Finder window count 0 → 0; without it, `revealed:true` and 0 → 1, the front
window named after the library folder.

**`contextBridge` DEEP-FREEZES the exposed API.** Measured 2026-08-21:
`sevenAPI` and `sevenAPI.library` both report `Object.isFrozen === true`, and
assigning over a method silently does nothing. **So a UI scenario cannot wrap
an IPC call to observe that it happened** — which is why a click whose handler
discards its result has to be covered in two pieces: the scenario for the
gesture and the destination, and `test/source-wiring.test.js` for the fact that
the button is wired to the call at all. Same reason the error-shape rule exists
(only `message` survives a thrown Error across the bridge): the bridge is a
harder boundary than it looks.

**`SEVEN_NO_DEVICE=1` forces the app OFFLINE**, which until 2026-08-21 was the
one state this project could not test.

```
SEVEN_NO_DEVICE=1 npm start
SEVEN_NO_DEVICE=1 npm run test:ui offline-state
```

**Ten of seventeen scenarios do not call `requireDevice()`, so they run in
whatever state the desk is in — and on the only desk here the Seven is always
plugged in.** Every automated run this repo has ever done was a CONNECTED run.
That is not a gap in one test; it is a whole half of the app that no test had
ever looked at, and it is how three disconnected-state bugs reached a user
inside two days: the expansion double-listing, the 10-versus-11 heading, and
"⚠ Not installed" on a sound the owner has installed.

**A state nobody chooses is a state nobody tests.** `SEVEN_FORCE_MISMATCH`
cannot stand in — it needs a device, since it synthesises its verdict during
connect.

The flag lies at ONE place, `_findPort` in `seven-midi.js`, so `connect()` fails
through the genuine no-port path and everything downstream is the same code a
user without an instrument runs. A flag that synthesised "disconnected" further
up would be testing the flag.

**`SEVEN_UI_SIGNAL=<file>`** lets a UI test wait for a HUMAN step. Several of
this project's tests need one — a three-second panel hold, a listening
judgement — and a fixed sleep is not a test. The script polls
`window.sevenAPI.devSignal()`; whoever is driving writes the file when the
person has done their part. Unset, the call returns null and nothing polls.

**`SEVEN_SEED_DEMO=1`** puts the 32 fixture patches and the demo setlist into
a NEW library folder. Nothing is seeded without it — see "1.0 shipped demo
patches" below for why — so this is how a screenshot or a manual UI session
gets content. Tests call `store.seedDemoLibrary()` instead, which says the
same thing out loud.

**`SEVEN_RESET_DONATIONS=1`** clears the donation prompt's state — shown
count, last shown date, never-ask flag — so the next qualifying trigger is
showing 1 again. It is the only way to see the ask at all after the first two,
and `npm run test:ui donation-ask` needs it. Permanent, for the same reason as the flag below: that state
is one-directional and slow, so without a reset the second showing is seven
days away and "I already donated" is a dead end. Every change to the copy or
the trigger logic needs it (docs/DONATIONS.md).

`SEVEN_FORCE_MISMATCH` synthesises **only the verdict** — six fewer parameters than the instrument
really reported. What was read from the device is left untouched, so a report
saved under the flag still carries this unit's genuine table, and everything
downstream of the verdict is the real code path. Unset, it does nothing;
`npm test` asserts that.

**MUTATION TESTING IS THE RELEASE RITUAL** (2026-08-17). Coverage counts
measure nothing; removing a behaviour and seeing whether the suite notices
measures something. The first sweep ran 13 mutations, 10 caught, 3 missed —
record that count each release. The three misses are what a coverage
percentage would never have shown:

- `wfp` redaction in the 0x33 parser could be deleted with the suite green,
  because the fake instrument returned `wfp: '[wfp redacted]'` ITSELF.
  **CLOSED** — re-run 2026-09-08 and it now fails four tests.
- The row-level "⚠ Not installed" badge could be deleted with the suite green.
  Fixed and covered.
- `FakeSeven.readParamValue` returned 64 for every id regardless of a
  parameter's max. **CLOSED** — it is `(p.id * 7) % (p.max + 1)` now.

Run one with: break a behaviour, `npm test`, restore. A test that passes with
the thing under test removed is testing nothing.

**1.5.6 (2026-11-14): 4 mutations, 4 caught, 0 missed.** The release's own new
code, not a sweep of the whole app:

| mutation | result |
|---|---|
| the channel gate at the top of `_handleNonSysex` removed | 2 fail |
| `_deviceChannel` accepts 16, so TX OFF becomes a 17th channel | 1 fail |
| `readParamWithRetry` attempts 3 -> 1 | 2 fail |
| `readBuffer`'s post-read `requireLive` removed | 1 fail |

The last one is the one worth noting: it is the check that the instrument is
STILL there after the final reply, and a suite that passed without it would
have let a half-read patch be saved under a name. It was written with a test
beside it, which is why it fails rather than passes quietly.

**1.5.7 (2026-12-05): 10 mutations, 7 caught, 3 MISSED — and the three misses
are one hole.** Aimed where the branch's 183 commits landed, and deliberately
NOT a re-run of the sweeps the commits already carry (the grid's own 7, the
new-install flag's 6, the narrow pane's 2, the save doors' 3). Those passed
once; this went at the seams they left.

| mutation | result |
|---|---|
| the nav door's `return rows` after `updateRow()` removed | 2 fail |
| Save patch's overwrite row loses its `changed` gate | 1 fail |
| the pill's raw guard becomes `Number(attr)` | 1 fail |
| `first` rides along on `decide()`'s opted-out return | 1 fail |
| `recordPing`'s `first === true` loosened to `first` | 1 fail |
| `.car-step` keeps `max-width: 100%` and gains `min-width: 20px` | npm test **GREEN**, scenario 3 RED |
| boot-loader's `if (attached)` forced true | cable-out RED, npm test blind |
| the retract decided by `ev.ok` | **GREEN — MISS** |
| the feed never adds the slot to `backupReached` | **GREEN — MISS** |
| the cap lights `ev.n` instead of `ev.n - 1` | **GREEN — MISS** |

**ALL THREE MISSES ARE `app.js`'s BACKUP-PROGRESS WIRING, and nothing covers
it behaviourally.** The pieces each side of it are covered well, which is why
the gap is invisible: `modal-panel.test.js` drives `paintBackup` as a pure
function with a set handed to it, `source-wiring.test.js` pins the STRING
`done: backupReached` at three call sites, and `backup-grid.js` builds and
paints its own grid rather than the app's. So which slot the app puts in the
set, whether it accumulates at all, and which one it takes back out are
answered by no assertion anywhere. `ev.ok` surviving is the sharpest of the
three: the comment beside that line says "`ev.ok` CANNOT STAND IN FOR THIS",
names the cancel-versus-timeout case that distinguishes them, and no test
makes it so — a documented distinction with nothing holding it.

**AND THE CSS MISS IS A LESSON ABOUT THE GUARD, NOT ABOUT THE RULE.**
`css-hazards.test.js` asserts that `max-width: 100%` is PRESENT in
`.car-step`'s body — so a `min-width: 20px` added beside it leaves every
assertion green while putting the 20px floor straight back. A text match
cannot see a declaration it was not told about. Only
`save-patch-survives-narrow` at 520px caught it, with the same three red lines
the original fix recorded, which is the scenario earning its place.

Some habits that this project earned the hard way:

- **Measure, don't eyeball.** "It lines up" is worth nothing; "626 = 626" is
  evidence. Alignment, animation timing, and anything about a scroll or a
  fade all have numbers you can read.
- **Reproduce before fixing.** A fix for a bug you never observed usually
  fixes something that was not broken, and hides the one that was.
- **A failing check is not automatically the code's fault.** A bad regex or a
  wrong test fixture has faked both a pass and a failure here.
- **Say what you verified.** Distinguish "measured", "tested", and "believe".

## Next

Two of the four goals are live (Backup, Visibility). The remaining arc is
**editing and sending**, in this order — every protocol primitive it needs is
already verified, so this is app work, not reverse-engineering:

1. ~~**Task 8 — Audition.**~~ **DONE.** `src/patch-sender.js` sends a patch to
   the edit buffer: sound first (`0x46`), then every parameter (`0x20`), each
   write verified against the `0x23` the device echoes back. The sound is
   resolved by NAME against the connected unit's own table and the send is
   REFUSED if that unit lacks it — a guessed id would load the wrong sound
   silently. Values are clamped to the schema max, dropped replies retried
   three times, and a value the device wouldn't take is reported rather than
   ignored. A patch with no params is legal: that's the "sound only" case.
   Nothing is stored — the UI says the panel hold is the only way to keep it.
   Covered by `test/patch-sender.test.js` against a fake instrument (9 tests).
2. ~~**Live editing core**~~ **DONE.** Detail controls are interactive while a
   patch is LIVE — and a patch is live only after an Audition, because that is
   the one moment the app knows the edit buffer holds what is on screen.
   Editing anything else would change whatever the Seven happens to be
   playing. Each bar drag, tab press, segment click and dropdown change sends
   one `0x20` and stores the value the device ECHOED, so the panel shows what
   the instrument did rather than what was asked. Drags coalesce (one write in
   flight, latest value queued). Disconnecting ends the session but never
   discards unsaved edits: the bar stays with a Save button. "Save to library"
   writes the working copy back to the patch file and moves both `captured`
   and `verified` to now — those values came back from the instrument itself.
   Verified on hardware 2026-08-11: `rho_atk` 64 → 32 echoed, 41 live rows,
   0 after disconnect.
3. ~~**Task 10 — Sound selection UI**~~ **DONE.** The instrument picture is a
   DEPTH STACK since 18 Nov 2026 — it was a side-peek wheel until then, and
   the difference matters to anyone reading older entries in this file.

   **The shape:** the current sound front and centre, the next two behind it
   offset up and to the right, scaled down and dimmed. Bare at rest (the two
   behind at opacity 0, chevrons at 22%); the stack opens on hover. The
   chevrons are the only way to turn it. Clicking the FRONT CARD loads it,
   with a filled green LOAD chip as the affordance — on the card, so nothing
   below it moves. A caption appears only while the front card differs from
   the loaded sound: `Combo Piano · 15 of 24`.

   **Choosing sends `0x46` and drops straight into playing it.** Unchanged
   from the wheel, and so is the rest: it NEVER rewrites a file; five of
   Daniel's backup records were silently renamed by what he thought was
   auditioning (2026-08-12), and a file is edited by asking to edit it.

   **OFFLINE IT IS A BROWSER, NOT A CONTROL.** The wheel refused to render
   without a connection, because `soundList` falls back to the schema's 24 —
   this build's list, not the player's instrument. It renders now, because
   Daniel demonstrates the app without a Seven to hand, and the two
   objections are answered rather than overruled: turning works and picking
   does not (no chip, no selection state, no heading renaming itself), and
   every card wears the unverified fade the stale bank rows use.

   **WHAT THE CHANGE DELETED**, all of it machinery for peeks drawn OUTSIDE
   `.engine-stage`: the `--peek` spread and its two media queries, the
   clearance ceiling swept per window width, the document-level `pointermove`
   test that decided whether the wheel was open — **which is where the modal
   click-through came from** — five scenarios and one unit test. The
   measurements are kept beside the deletions in `src/index.html`; they were
   never wrong, their subject is gone. The entries further down this file
   about peeks, the 1031/1088 thresholds and `carousel-peeks.js` are history
   now, and are left in place as the record of how those numbers were
   derived.
4. ~~**Task 9 — Transfer**~~ **DONE.** Walks a setlist's slots, pre-selecting
   the bank so a three-second hold cannot land in the wrong one, and
   auto-advancing: a store announces nothing of its own, but the recall burst
   after it carries what was just written, so a changed fingerprint is the
   store. Bank 1 blocked outright — and that matches the hardware: the Seven does not accept a store into Bank 1 at all (owner-confirmed 2026-08-13). Auditioning a sound there is still allowed, since it stores nothing.
5. **A/B compare and undo** — edit-buffer snapshots; the two things the
   manufacturer's editor lacks. Undo exists for library acts; the edit-buffer
   half is what's left.

### ESLint with `no-undef` runs on `npm test` (2026-08-22)

**Four undefined-reference bugs shipped in a single day**, all in renderer
files with no unit coverage, all invisible to `node --check` (which parses but
does not resolve) and to both suites:

| what | how it failed |
| ---- | ------------- |
| `renderBanks()` | called, defined nowhere — killed the slot-read repaint AND the row re-render |
| `sendToSeven` | callback never supplied, so the row control clicked into silence |
| `answer` | read outside the block its `const` lives in — threw on every save from Patches |
| `maybeOfferSendPc` | definition deleted by an unrelated commit — threw on every connect, taking the write-gate banner with it |

Three were found by Daniel clicking around. The fourth by a linter, in under a
minute.

**The pattern behind all four, which is why this is a tool and not a habit:**
scripted edits verified by checking that the intended change happened rather
than that nothing else did. `maybeOfferSendPc` was destroyed by a deletion that
sliced a source range and took a passenger; the sweep it was removing was
confirmed gone, and nothing confirmed what else went with it. **A linter is the
only thing in reach that checks the second question automatically.**

```
npm test   ->  npm run lint && node --test "test/*.test.js"
```

A violation FAILS the run, and the unit tests never start.

**WHAT IT GUARANTEES:** a name that does not exist is caught before it ships —
in `src/`, `test/`, `tools/`, `scripts/` and `fixtures/`.

**WHAT IT DOES NOT:**

- **A function that exists and is never CALLED.** That was the Notes strip — a
  complete, working, tested capability with no consumer for ten days — and
  `no-undef` is blind to it by construction. It will happen again. The check
  for that is still manual and still one line:
  `grep -c "sevenAPI\.<name>" src/*.js`.
- **Anything about behaviour.** It resolves names; it does not know what they
  do.
- **Style.** Every other rule is off deliberately. A linter that reformats is a
  linter people turn off, and nothing here should ever make somebody change
  code that already works.

**Globals are ENUMERATED, not suppressed** (`eslint.config.mjs`), by file
group: browser for the renderer, Node for the main process, both for the UMD
modules that are `<script>`-loaded and `require()`d — with the reason written
beside them. A throwaway config for the one-off run produced five false
positives (`self`, `CSS`, `AbortSignal`) purely by omission, and a tool that
cries wolf is one people learn to skim.

`test/source-wiring.test.js` still carries hand-rolled guards for the two
branches that have already broken — the slot read and the connect path. They
are narrower than the linter and catch one thing it cannot: that a specific
consumer still exists.

### Working without prompts (2026-11-15)

Daniel was clicking "Once" / "Always" constantly in this project and almost
never in his JUNO-X one. The cause was not the permission rules and it was not
the permission mode. **It was the shape of the commands this project's work
produces**, and most of it is ours to fix.

MEASURED, in `~/.claude/settings.local.json`: 1,944 allow entries, of which
**87% are exact one-off strings with no wildcard** — 291 of them over 120
characters, 378 naming a specific absolute path. Each one was captured by an
"Always" click on a command that can never occur again. Meanwhile the JUNO-X
project has **zero** entries and far fewer prompts, because that work is
mostly file edits, which `acceptEdits` mode never asks about.

**A compound command cannot match any rule.** This is the whole finding.

```
cd ~/crumar-seven-editor && S=/tmp/x && cat > "$S/p.js" <<'EOF' … EOF
./scripts/quit-editor.sh; SEVEN_NO_DEVICE=1 … npm start > "$S/l.log" 2>&1; python3 - <<'PY' … PY
```

Nothing in a permission file can ever match that, so adding rules does not
help. Six habits, which between them remove most of the asking:

> The first segment of that line read `pkill -f Electron` when this was
> written, and it had a **second** problem that took until 18 Nov 2026 to
> notice: it matches every Electron app running from a dev checkout, so it
> took down the JUNO-Xtra, JP Patches and Hammond M-solo editors along with
> this one. `./scripts/quit-editor.sh` is in its place — see
> "A -f PATTERN KILLS WHATEVER SHARES THE STRING" above.

- **Write scratch scripts with the Write tool**, never `cat > file <<'EOF'`.
- **Read logs and source with the Read tool**, never `sed -n '10,40p'`.
- **Run scripts by path** — `node /path/to/probe.js` — never `node -e '…'` or
  `python3 - <<'PY'`.
- **One command per call, with absolute paths.** No `cd X && …` chains; a
  single simple command is the only thing a rule can match.
- **Launch the app with `./scripts/dev-offline.sh`**, not an env-var prefix.
  `SEVEN_NO_DEVICE=1 npm start` can never match a rule for `npm start`.
- **Never `rm -rf "$VAR"`.** That trips Claude Code's own dangerous-delete
  check, which fires BEFORE permissions are consulted — no rule can silence
  it. Use a literal path, or `mktemp -d`, which returns a directory that is
  new by construction and needs nothing deleted.

**Two different things get called "a prompt" and only one is fixable with a
rule.** A permission prompt ("Once / Always") is fixable. A Claude Code safety
refusal — the dangerous-`rm` check is the one this project keeps hitting — is
not, at any permission level. When reporting that something was refused, say
which of the two it was.

The five rules that cover what is genuinely left, after the habits above:
`Bash(npm test)`, `Bash(npm run lint)`, `Bash(npm run test:ui *)`,
`Bash(./scripts/quit-editor.sh)`, `Bash(./scripts/dev-offline.sh *)`.

**Deliberately NOT rules: `node`, `python3`, `npx`, or any shell.** A wildcard
on an interpreter is a blank cheque for arbitrary code. If a script is worth
running often, give it a name in `scripts/` and allow that name.

#### THIS REPO CARRIES ITS OWN PERMISSION RULES (2026-11-16)

`.claude/settings.json`, committed. Twenty-two entries: the test runners, the
read-only git subcommands, `grep`/`rg`/`ls`/`wc`/`ps`, `npm start` and
`./scripts/quit-editor.sh`, which frees the instrument. Nothing that writes to
the instrument or the library, no interpreter, no push, **and no process
matcher** — the rule was `Bash(pkill -f MacOS/Electron)` until 18 Nov 2026 and
matched every Electron app on the machine running from a dev checkout. It is in the repo rather than in somebody's
user settings so it applies to every session here and survives a clean-up.

**A COMMAND GETS A RULE ONLY IF IT IS BARE AND WILL RECUR.** Not a path, not a
redirect, not a pipe, not an `&&` chain — those can never match any rule, so
an entry for one is a line that does nothing. That is not a theory: the
user-level file holds **1,944 entries, 87% of them exact one-off strings**, 291
over 120 characters and 378 naming an absolute path. Every one was captured by
an "Always" click on a command that can never occur again.

**SO THE HABIT IS THE LARGER HALF, AND IT IS CLAUDE'S TO KEEP.** The shell
already starts in this repo: `cd ~/crumar-seven-editor && npm test` turns a
rule-matchable command into a compound one that nothing can ever allow, and so
does `npm test 2>&1 | tail -8`. Run it bare and read the output — the harness
persists a long one to a file and gives you the path. Measured 2026-11-16:
**1 of the last 120 calls matched a rule**, and the cause was almost entirely
self-inflicted prefixes and pipes.

**WHAT DANIEL SHOULD DO INSTEAD OF CLICKING "ALWAYS": say so.** Tell Claude
the prompts are piling up. The fix is to rewrite the command bare and then give
THAT a rule — which costs one approval and holds forever, against an "Always"
click that buys one unrepeatable string and leaves the next one asking.

Session permission MODE is the other lever and it is a different thing: Auto
decides per call instead of asking. It is the user's to set, and bypass mode
is off for this account by policy.

### A REPORTED WORKING STATE OUTRANKS A MEASURED IMPROVEMENT (2026-11-15)

**THE WHEEL THIS IS ABOUT NO LONGER EXISTS** — it was replaced by a depth
stack on 18 Nov 2026 (see Task 10 above). The entry stays because the lesson
is about how the work went, not about peeks, and because the "little overlap"
it ends with is precisely what the stack was chosen to remove: a picture that
draws outside its own cell.

Daniel, after a day of carousel work: **"It used to work great except for a
little overlap."** That sentence was worth more than every measurement taken
after it, and it took five commits to hear.

What happened, in one line each:

```
76b2b6b  the working state: wheel 128px, overflow visible, both peeks drawn,
         hero centre 710 at rest AND awake. One flaw — while TURNING, the
         right peek runs 55px past the column, over the parameter rows.
fc940cd  Daniel's grid layout, plus two sizing decisions nobody asked for:
         the picture grew into a fixed 187x118 box (+46%) and the box clipped.
         The clip was aimed at the overlap. It hid the peeks, and the peeks
         ARE the control, so the wheel stopped turning.
87499c5  un-clip at rest to make it turn again        <- fixing fc940cd
23e072f  centre the wheel so the right peek fits      <- fixing fc940cd
5103955  un-centre: it jumped 93.5px and ate clicks   <- fixing 23e072f
d91980b  shrink the hero so the peeks fit a 187 box   <- fixing fc940cd
```

**One of five addressed anything Daniel had reported.** The other four were
repairs to the repair. The revert restored `76b2b6b`'s geometry exactly —
rest x646..774 w128 centre 710, awake 638.3..781.7, peeks at 570.5..665.2 and
754.8..849.5 — and the original flaw with it, which he has now priced against
shrinking the resting artwork by a quarter and kept.

**THE TELL, and it is the transferable part:** each fix was aimed at a symptom
the previous one introduced. When the thing you are fixing did not exist
yesterday, you are not fixing the bug — you are paying for the last fix. Stop
and ask what the last known-good state was.

Three habits that follow:

- **A user's "it used to work" is data, not nostalgia.** Find the commit and
  RUN it before theorising. A throwaway worktree with `node_modules`
  symlinked takes two minutes and settles what the commit messages cannot:
  here it produced the exact numbers above, including the fact that the
  picture was 128px and not 187.
- **Don't stack techniques blind.** Clipping, centring and scaling were each
  defensible. Applied one on top of another without looking in between, they
  produced three bugs that none of them had alone.
- **A test written around a fix dies with the fix.** `carousel-peeks.js` was
  rewritten three times in a day because each version asserted the geometry of
  whichever attempt was current. What survived is only what holds in the
  working state: the hero's centre does not move, both peeks are REACHABLE,
  and a click on Save patch reaches Save patch.

One of those three had to be strengthened before it meant anything: "both
peeks are drawn" passed with the clip reinstated, because
`getBoundingClientRect` reports the laid-out box whether or not a pixel is
painted and `opacity` belongs to the element rather than to what survives an
ancestor's `overflow`. Asking whether a press at the peek's centre lands on
the peek fails, correctly, on both.

**`carousel-peeks.js` WAS DELETED WITH THE WHEEL on 18 Nov 2026**, along with
`carousel-narrow`, `carousel-no-peek`, `carousel-ceiling` and
`modal-blocks-carousel`. **Its sharpest idea survived and was generalised:**
`carousel-stack.js` asks `document.elementFromPoint` what answers at the
centre of EVERY interactive control in the pane, rather than at Save patch
alone. That is the press test above, pointed at everything instead of at the
one control the clearance ceiling was swept against.

### Smaller things still open

Kept here because they otherwise live only in a chat that ends.

**THIS IS THE SECOND PUNCH LIST, AND THE OTHER ONE IS `docs/next-1.5.7.md`.**
It lived at `out/next-1.5.7.md` — inside the gitignored build scratch, so
never committed and never pushed — until 18 Nov 2026.
Read both. Neither referenced the other until 16 Nov 2026, and that is the
root cause of the audit taken that day: `docs/next-1.5.7.md` had five headings
reading as open when the work was done, and this list held at least one item
— the search count — that was **logged FOR 1.5.7 and does not appear in the
1.5.7 file at all**. Two lists means the one nobody is reading is the one
that rots.

**WHICH LIST A THING BELONGS ON.** This one is for standing facts about the
repo that outlive a release: a hazard, a known gap, a thing that will bite
somebody again. `docs/next-1.5.7.md` is for the work of ONE release and dies
with it. An item that is "fix this before shipping" goes there; an item that
is "this has always been true and will be after the release" stays here. An
item that is both — the search count is — goes on the release list **and
keeps a line here saying so**.

**AND A FIXED ITEM GETS STRUCK, NOT DELETED**, with the commit that fixed it.
The `.top-tab` entry below sat here saying "NOT fixed" for a day after
`022e615` fixed it, which is this file being the thing CLAUDE.md warns about
in "A RULE IN THIS FILE IS NOT A RECORD THAT IT WAS DONE".

- ~~**THE SEARCH COUNT NEVER REFRESHES WHILE YOU TYPE**~~ — on any tab. Logged for
  1.5.7 (Daniel, 2026-11-15); deliberately NOT fixed in the four-tab branch,
  which is visual-only, because the fix is in the shared search paint path.

  **CLOSED 28 Nov 2026 BY DELETION, NOT BY A FIX, and the entry was wrong about
  the branch from the day it was written.** `974d949` removed the `counts:`
  handler and `d497105` removed the bar's own "3 of 12" — and `d497105` landed
  **15 Nov at 13:31, the same day this item was filed**, saying "THE COUNT IS
  GONE, '9 patches' and the '3 of 12' both". So "deliberately NOT fixed in the
  four-tab branch, which is visual-only" was false as typed: that branch had
  just deleted the feature. **The bug is still real on `main`** — the element
  is at `index.html:3013` and the handler at `app.js:2788` — and there is
  nothing on `four-tab-nav-wip` to refresh. `countLabel()` does not exist at
  all any more, and the argument-evaluation staleness it named is structurally
  impossible now (`renderList` sets the hits, `renderBody` builds the list
  before the bar). Full measurements, the dead plumbing left behind, and why
  restoring the count is a product decision rather than a fix:
  `docs/next-1.5.7.md` §9a.

  **THE TRANSFERABLE PART IS NOT ABOUT COUNTS.** This is the two-list hazard
  biting from a third direction. The 16 Nov audit was built to catch an item
  that was done and still read as open; this one read as open, as DEFERRED,
  and as deferred *for a stated reason that was already untrue* — and the
  reason was about a branch, which is the one kind of claim a reader cannot
  check by looking at the item. **When an item is deferred because of where
  the work lives, name the commit or the file that makes that true**, or the
  deferral outlives its own premise and nobody can tell.

  **ALSO ON THE RELEASE LIST NOW — `docs/next-1.5.7.md` item 9a** (16 Nov
  2026). It was logged FOR 1.5.7 and lived only here for a day, which is the
  single clearest thing the audit of 16 Nov went looking for. The full
  reasoning stays below; the release list carries the work.

  The count ("3 of 12") is drawn into `.lib-bar` by `renderBody`, and it only
  appears WHILE a search is narrowing something — that was the point of it
  (2f727c5). But typing does not call `render()`: the input handler repaints
  `.lib-list` alone, on purpose, because a full render replaces the field being
  typed in and takes the caret with it. The bar is never touched, so the one
  number whose whole job is to answer "how much did that hide?" is stale from
  the keystroke before, or absent.

  It is also why `countLabel()` reads a render behind: it is evaluated as an
  ARGUMENT to `renderBody`, so it reports the hits the PREVIOUS render left on
  `state`. Both halves want fixing together, and the fix has to keep the caret.

- ~~**`.top-tab`'s font shorthand is invalid**~~ **FIXED the same day it was
  found — `022e615`, 2026-11-15.** This entry said "NOT fixed — Daniel's
  call" for a day after it had been fixed, and the 16 Nov audit found it. It
  is kept, struck through, because the measurement under it is the useful
  part and because this is what the audit was looking for.

  **BOTH THINGS THAT RESTED ON THE BROKEN NUMBER WERE RE-DERIVED** in that
  commit, and the answer was not what this entry predicted:

  - **The 33.5px baseline offset did NOT have to change.** The word tab went
    from 400 13.333px to 700 17px/18.7px and its baseline moved **0.2px**, in
    both themes. That is not luck: the nav row is baseline-aligned and its
    baseline is set by the LOGO, whose height comes from a fixed 28.2px
    drawing rather than from type — the word tabs were always aligning to it,
    not the reverse. `one-header-line.js` went green on the new numbers
    without being touched.
  - **The bank tabs now land as the mock drew them**: 14/700 against a real
    17/700, where the day before they were 14/700 against an accidental
    13.333/400 and looked larger and bolder than the row above them. Nothing
    in that commit changed; it simply lands correctly.

  **And a guard went in so it cannot come back:** `css-hazards.test.js` fails
  on any `font:` shorthand that MIXES `inherit` with other values — that
  exact shape, not every use of `inherit`, because condemning the ~30 correct
  `font: inherit` lines in this file is how a check becomes one people skim.
  Two rules were wrong, `.top-tab` and `.top-strut`, and they were wrong
  TOGETHER — the strut carries a word tab's metrics on purpose, so the logo
  kept lining up while both sat at the default. That is why nothing ever
  looked broken enough to chase.

  The original finding, kept for the measurement:

  ```css
  .top-tab { font: 700 17px/1.1 inherit; font-family: inherit; }
  ```

  The `font` shorthand's last value must be a font-FAMILY, and `inherit` is not
  a family token there, so the whole declaration is invalid and is dropped —
  the 17px and the 700 with it. `font-family: inherit` on the next line still
  applies, which is why the family looks right and nothing ever looked broken
  enough to chase.

  MEASURED, not inferred: the parsed rule in the CSSOM contains no `font-size`
  and no `font-weight` at all; `font: 700 17px/1.1 inherit` parses to `""`
  while the same declaration ending in `sans-serif` parses fine; the tabs
  compute to **400 13.333px**, the UA button default; and the valid shorthand
  applied inline takes them straight to 17px/700.

  So the type ladder's top rung had never been on screen. Two things rested
  on the broken number and were re-derived when it was fixed — see above for
  what the re-derivation actually found.

- **UI STATE LEAKS BETWEEN SCENARIOS, and it cost two days of calling two
  tests "flaky"** (settled 2026-08-22). The runner copies a fresh LIBRARY per
  scenario. It does NOT reset userData — and whether the library tray is open
  is persisted in `localStorage` (`LIB_OPEN_KEY`), which lives there. So a
  scenario that leaves the tray open hands it to every scenario after it, and
  to every run after that.

  With the tray open, "On the Seven" is a collapsed strip: its bank tabs and
  slot rows are genuinely not on screen. `bank-tab-arrows.js` and
  `save-button-contexts.js` both click one, and both failed inside a full run
  while passing alone.

  **Proven both directions rather than argued:** run `arrow-ownership-open.js`
  — which leaves the tray open on purpose — and `bank-tab-arrows.js` fails;
  run `arrow-ownership.js`, which closes it, and the same scenario passes.
  Both now call `ui.closeLibrary()` first and both pass under the adversarial
  ordering.

  **Two wrong answers were given first, and both were shaped like an answer.**
  "Flaky" is a description standing where a cause belongs, and it survived
  because the failures were real, repeatable and inconvenient. Then "a
  first-layout race" — plausible, since a full run makes paint slower — which
  a measurement killed in one step: the element was still unreachable after
  **8000ms**, and no layout takes eight seconds.

  The general rule is the one `@env` already encodes: **a scenario's starting
  state must be CHOSEN, not inherited.** `@env` covers the environment;
  nothing covers persisted UI state, so a scenario that depends on it arranges
  it itself. The remaining hazard is that this is per-scenario discipline — a
  runner that reset userData between scenarios would make it structural, and
  that is worth doing before the next state gets persisted.

- **Connect → open to the active patch.** Connecting leaves you on whatever
  was last selected rather than what the Seven is actually playing. A first
  attempt was reverted (2026-08-13) because it recalled without ending the
  live session first, which discarded edits silently. Any second attempt has
  to end the session before it moves the instrument.
- **~5px jump at the start of the tray swap.** `#split-divider` flips
  `display` and sits outside `#bank-region`, so it steps rather than sliding
  with everything else. Folding it into the region would fix it, at the cost
  of putting a drag handle inside the thing it resizes.
- **`src/main.js` has no tests, and now holds things worth testing.** It is
  the largest file here and carries the auto-updater wiring, the library
  migration, the donation IPC and the menu. Two pieces are worth extracting
  the way `src/donations.js` was — pure logic, injected paths, no Electron —
  so they can be pinned down:
  - **`migrateLegacyLibrary()`** copies a user's whole library across the
    folder rename 1.0.0 made necessary. Verified once by hand (62 files
    across, original untouched) and guarded by nothing since. A later edit
    could turn the copy into a move, or let it overwrite a destination that
    already has files. Highest-consequence untested function in the repo: the
    failure mode is somebody's patches. Worth asserting: an existing
    destination is never touched, a missing source is a no-op, the source
    survives, and a failure cannot stop the app opening.
  - **The updater's silence rules.** Background failures must stay silent and
    only Help ▸ Check for Updates may speak. Today that is four
    `if (!manualUpdateCheck) return` lines nobody checks, and the way it
    breaks is a dialog appearing on a festival stage with no wifi.
- **Nothing asserts WHERE the donation ask fires from.** `test/ui/scenarios/
  donation-ask.js` covers the modal's shape and `test/donations.test.js`
  covers the rules, but neither proves `maybeAsk()` runs after a summary is
  dismissed rather than over it, or that a cancelled run never reaches it.
  Those are three call sites in `src/app.js` and the rule they encode is the
  one most easily lost in a refactor (docs/DONATIONS.md).
- **The dim overlay's text sits on top of the parameter rows.** Caught in a
  screenshot for the 1.5.1 Notes post (2026-08-23), so it is what the feature
  looks like in the shipped build. `.panel-reach` centres itself over the whole
  two-column block, and on a tall panel that lands "select patch / to refresh
  sound engine & effects chain" across the parameter list with the arrow beside
  the Type dropdown — the dimmed content reads through the text and the line is
  hard to make out. Two candidate fixes, both small: a scrim behind the text so
  it has its own ground, or anchor it near the TOP of the columns instead of the
  vertical centre. Queued for 1.5.2 (Daniel).

- **Arrow-key navigation does not work on Windows** (Daniel, 2026-08-23, on the
  1.5.0 RC). Not a regression — 1.4.0 is the same. DIAGNOSED, NOT CONFIRMED:
  ownership is `document.activeElement.closest('#library, #bank-region')`, and
  Chromium follows the macOS convention that clicking a `<button>` does not
  focus it. Library rows ARE buttons, so on Windows focus lands on the row, and
  `render()` replaces `el.innerHTML` on the next refresh — destroying it and
  dropping focus to `<body>`, at which point the arrows go to the OTHER region.
  Not dropped: handed over. Settle it with the capture-phase probe recorded in
  the session, which distinguishes "the handler never fires" from "the gate
  declined" — those are different bugs and the fixes are nowhere near each
  other.

  **THE FOUR-TAB REDESIGN PLAUSIBLY REMOVES ITS CAUSE, AND THAT IS NOT THE SAME
  AS FIXING IT** (2026-11-14). Ownership there stops being derived from which
  of two regions holds focus and becomes "which tab is selected", because the
  redesign puts one navigable list on screen at a time. If the diagnosis above
  is right, the Windows failure cannot happen in that shape: nothing depends on
  a `<button>` taking focus, so Chromium's macOS-convention behaviour and the
  re-render that destroyed focus both stop mattering.
  **DO NOT RECORD IT AS FIXED.** It has never been reproduced on a PC, the
  diagnosis is still DIAGNOSED, NOT CONFIRMED, and a cause removed by accident
  is exactly the kind of thing this file has twice been wrong about — "a cause
  that was never established, only made impossible". It needs a real Windows
  check, and the UI suite has still never run on Windows at all.

- **THE UI SUITE HAS NEVER RUN ON WINDOWS, not once.** CI runs `npm test` on
  ubuntu and no job anywhere runs `test:ui`. Every scenario this project trusts
  has been proven on exactly one platform, which is how the arrow bug above
  reached a release candidate. Worth fixing independently of that bug: the
  runner spawns `npx electron .` and has no macOS dependency of its own.

- ~~**Whether the app's own parameter writes can persist into a SLOT**~~
  **ELIMINATED (2026-09-08), on hardware, twice.** This was the last known
  mechanism that could write eight presets without eight physical holds, and
  the standing candidate for how "Bank 1 setlist (2026-08-13)" came to be in
  Bank 3.

  Method: all 32 slots read to a file first and verified by reading it back
  (110 params each, 0 unread) — a backup nobody has read is not a backup. Then
  on Bank 3 preset 8, with Daniel at the panel: a different sound by `0x46`
  and three parameters at extremes, NO store hold, then leave the slot by hand
  and return, then a full power cycle.

  RUN 1 sent Tine Piano with rho_atk=1, rev_lv=127, fx1_dp=2.
  RUN 2 sent Combo Piano with rho_atk=119, rev_lv=3, fx1_dp=126 — deliberately
  the opposite extremes, so "it reverted" could not be an artifact of the
  values chosen.

  Every write was ECHOED by the instrument at the time, so all of them reached
  the edit buffer; Daniel heard the Combo Piano playing. Not one survived
  leaving the slot. Zero of 110 parameters differed from the baseline at either
  reading, in either run, and a re-read of all eight Bank 3 slots found nothing
  altered anywhere in the bank. A power cycle changed nothing further.

  **So the edit buffer does not leak into storage, and a three-second hold is
  genuinely required.** Nothing was restored afterwards because nothing had
  changed.

  **BANK 3 REMAINS UNEXPLAINED.** This closes a mechanism, not the question,
  and no second theory was reached for to fill the gap. What is now firmer is
  the shape of what is left: whatever wrote those eight presets, it was not the
  app's parameter writes persisting.

- **Connect an unverified expansion row to the unrecognised sounds below it —
  in COPY, not by matching.** When an entry has `sounds: null` the owner sees
  the same sample set twice: once as "Unverified", once as
  "Installed, not in the catalogue". Both statements are true and the app
  cannot join them, because the only link is the title and titles demonstrably
  lie — the 70B XL has three published spellings ("Electric Grand 70BXL" on
  Crumar's download page, "Electric Grand 70 BXL" on GSi's product page,
  "Electric Grand 70B XL" on the instrument). A line on the unverified row
  saying it *may* be one of the unrecognised sounds listed below would connect
  them honestly without claiming a match. Parked deliberately 2026-08-20; do
  not build matching for it.
- **Do the sample player's parameters do anything?** Whether "Piano Harp",
  "Rel. Smp. Level" and "Ped. Smp. Level" bite on a given sample set is
  unknown, and the v1.22 manual does not cover it (Rule 1). A sweep of each
  of the eight `pno_rom` parameters to its extremes, reading back the `0x23`
  echo, would at least separate "the write is refused" from "it takes and
  you cannot hear it" — which is a real answer either way, and the only kind
  this project accepts.

- **PICKUP COMPRESS TAKES, AND DANIEL CANNOT HEAR IT** (measured 2026-11-15).
  The same question as above, asked of a MODELED parameter, and answered.

  Daniel: every other CP80 parameter works, `egp_pucm` does not. Three causes
  were possible and they have nothing in common — the write is refused, the
  write is accepted and ignored by the instrument, or the app never sends it.

  SWEPT ON HARDWARE with an Electric Grand loaded and a live session, each
  value written and then read back, against TWO controls from the same group
  so that "the write did not take" could be told from "the method is wrong":

  ```
  egp_pucm  Pickup Compress    set 0/64/127 -> echo 0/64/127 -> read 0/64/127
  egp_rell  Release Length     set 0/64/127 -> echo 0/64/127 -> read 0/64/127
  egp_dyna  Dynamics           set 0/64/127 -> echo 0/64/127 -> read 0/64/127
  ```

  Pickup Compress behaves EXACTLY like the two controls. The device echoes
  every value and reads it back. So the app sends it, the instrument accepts
  it, and it survives — which eliminates "refused" and "never sent" and leaves
  only **it takes and you cannot hear it**.

  WHAT THAT DOES NOT SETTLE, and must not be written up as if it did: whether
  the parameter is inert on this firmware, inert on this sound, or audible
  only under a condition nobody has identified. Nothing here establishes any
  of those, and the app is not at fault in any of them.

  **THE DISPLAY STRING MOVES — AND IT PROVES LESS THAN WE EXPECTED IT TO**
  (measured the same day, straight after). The `0x23` reply's 4th field is the
  device's own display string, which is how the enum labels were harvested on
  2026-08-09. Read directly off the wire, reusing probe.js's `Seven` class:

  ```
  22|egp_pucm|0|000     23|egp_rell|0|000     28|egp_dyna|0|000
  22|egp_pucm|64|064    23|egp_rell|64|064    28|egp_dyna|64|064
  22|egp_pucm|127|127   23|egp_rell|127|127   28|egp_dyna|127|127
  ```

  The field tracks the value for Pickup Compress exactly as it does for both
  controls. So the instrument stores it, formats it, and reports it back.

  **BUT FOR A CONTINUOUS PARAMETER THE DISPLAY IS JUST `%03d` OF THE VALUE**,
  and a stub would format its stored number the same way. That is the whole
  catch: the enum sweep of 2026-08-09 got real evidence from this field
  because an enum's display is a LABEL — "Default e.piano" — which only
  something consuming the value can produce. A zero-padded number is produced
  by the formatter alone. So this test discriminates for enums and does NOT
  discriminate for 0..127 parameters, which is worth knowing before anyone
  reaches for it again.

  WHAT IS NOW RULED OUT: the app not sending it, the write being refused, the
  value not being stored, and the parameter being absent from the device's own
  table. WHAT REMAINS OPEN, with nothing here favouring any of them: inert on
  this firmware, inert on this sound, or audible only under some condition
  nobody has identified. The next real evidence has to come from listening,
  not from the protocol.

  ONE INCIDENT WORTH RECORDING, because it is a trap with teeth. The id
  encoding is THREE bytes — `0x00, (id>>7)&0x7F, id&0x7F` — and a two-byte
  little-endian version of it is not a silent no-op: the instrument read the
  malformed frame as addressing **id 0** and answered with a `0x23` about
  `rho_tp`. Nothing was altered (checked afterwards: `rho_tp` 8, "Default
  e.piano", which is this patch's own value, and a `0x20` touches only the
  edit buffer) — but a wrong id encoding will quietly address a DIFFERENT
  parameter rather than failing. Copy `idBytes` from probe.js; do not
  re-derive it.

### There are no modes (settled 2026-08-12)

Audition mode is gone as a concept, not renamed. A patch is live the moment it
is selected, because selecting it loads it — so the controls are always live
and there is no state to explain. What replaced the mode is one rule about
consequences: **navigating away discards.** The library file is left exactly as
it was; in exchange the instrument goes back to playing whatever is on screen.
The only visible state is a dot and a Save button once something has actually
changed.

Daniel lived with it and confirmed it (2026-08-12). Two softenings were
deliberately deferred "until they bite": a warning before discarding, and a
"Load sound" button for library patches.

### The warning bit, and is no longer deferred (14 Nov 2026)

Daniel lost two patches on 13 Nov 2026 the same way twice: he edited a slot,
went looking for a way to save it, and the hunting itself was the navigation
that threw the work away. "I forget that I can't save a slot that I've been
editing to that same slot."

So **navigating away from a CHANGED patch now asks** — `audition.confirmLeave()`,
called before any selection state moves, from both doors (the library row and
the bank slot). Discarding is still available and still discards; it is now a
named button rather than a side effect of a click somewhere else.

**The 2026-08-12 reasoning is not overturned, it is honoured.** The toll that
decision refused to pay was on BROWSING, and browsing still costs nothing: with
nothing changed, `confirmLeave` answers true without drawing anything.
`test/ui/scenarios/switch-patch-guard.js` pins both halves, in that order.

### A GUARD THAT CAME BACK AFTER IT WAS ANSWERED (14 Nov 2026)

Answering the leave guard with "Save to computer" — name it, read "Saved to
Patches", press Done — put the guard back on screen. So the row the guard exists
to offer was a dead end, in the feature built because Daniel lost two patches
hunting for a save control.

**It was not the first guard, undismissed.** That one is closed by
`openSaveFlow`'s own `finally`, and these dialogs are independent overlays
rather than one card being replaced — the only `replace()` in this flow is the
hold screen, which is the same dialog turned into its next step and was never
involved. It was a SECOND guard, created by the save itself: `announceSaved`
takes the player to the new file (`revealPatch` → `selectLibraryEntry`), and
that door asks `confirmLeave` like any other.

**The reason it had something to ask about is correct and must stay correct.**
Saving a COPY deliberately leaves the session dirty — the new file records this
moment, the open patch is still edited, and saving to the computer stores
nothing on the Seven. So the drift is real. **The dirty flag is not cleared**;
clearing one to quiet a dialog is how a restored value stayed dirty once
already. What is skipped is the ASKING.

Two wires, because the bug has two halves and neither covers the other:

- **The arrival does not ask** — `selectLibraryEntry(entry, { answered: true })`
  from `revealPatch`. This is the half that made the **Save button** raise a
  leave guard, with no navigation anywhere in the gesture.
- **From the guard there is no arrival** — `announceSaved`'s `reveal`, passed
  `!fromNav`. The click being held up is already a request to be somewhere else,
  so landing on the new file and being moved off it again is a flash plus a
  second 1.3s instrument send for one gesture. The Save button keeps its arrival
  (2026-08-23); there is nowhere else the player was heading from there.

`test/ui/scenarios/leave-guard-resolves.js` drives all three paths on hardware —
Save to computer from the guard, Overwrite from the guard, and the Save button —
and its sharpest assertion is a COUNT: while "Saved to Patches" is up it must be
the only dialog on screen. That is what reproduced the bug before anything was
changed (`dialogs on screen: You have unsaved changes | Saved to Patches`). Two
assertions in `source-wiring.test.js` are the half that runs by itself.

**4 mutations, 4 caught.** Each half independently: removing `answered`, or
`revealPatch` not passing it, fails 3 assertions on the Save-button path and
leaves the other two paths green; forcing `reveal: true`, or `announceSaved`
ignoring the option, fails the two "did not detour through Patches" assertions
and leaves the dialog counts green. A fifth mutation caught a test rather than
the code: a bare `/reveal: !fromNav/` passed with one of the two call sites
broken, because the other still matched.

**Still a dead end, by decision rather than by accident:** clearing the hold
screen's tick box and pressing Done returns `'stay'`, so from the guard the
navigation is refused. Nothing was written to disk and the app cannot know
whether the three-second hold happened — there is no store opcode and no
acknowledgement — so holding the player in place is the choice that keeps the
work. Worth revisiting only with a decision about what Done means on that
screen.

### Storing, and what it is no longer the only way to do

**Storing to a preset is always a physical three-second panel hold** — no store
opcode exists, and the UI says so plainly rather than pretending to work around
it.

**But the hold is no longer the only way to KEEP a sound.** Save reads the whole
edit buffer off the instrument and writes that to a file, which can be sent back
any time — so the hold keeps a sound *in that preset on the instrument*, which is
a different and optional thing. UI copy must not present it as the only way to
keep work (`docs/save-what-you-hear.md` §4). The sentence that did —
"Nothing is kept until you hold the button on the Seven" — was false in the
direction that loses work: it told the player the computer was not an option.

### WYHIWYG: a save asks the instrument (14 Nov 2026)

Daniel: "What I'm hearing is what I want to save .. so it shouldn't matter if
it's partly programmed in the app and partly on the Seven."

Save used to write the app's own copy of the patch. That copy is a **belief** —
the values the app sent, plus whatever panel moves it managed to follow — and a
belief is not what is sounding. A save now reads the full edit buffer off the
instrument (`src/param-read.js` → `readBuffer`) and writes **that**.

**MEASURED ON HARDWARE 2026-11-14**, five consecutive reads on Daniel's unit,
FW 1.37, timed in the main process around `readBuffer` alone rather than around
the IPC round trip: **min 1353ms · median 1363ms · max 1372ms**, 110 parameters
and **0 missing every time**. Wall time came back within 1-2ms of the
device-side figure, so the bridge is noise. The spread is 19ms across five
runs, and no reply was dropped in any of them — so this sample contains no
re-request, and a run that needs one should be expected to cost more.

The estimate this replaces was "around 1.3s", written before anyone measured,
and it was right. Recorded with its date anyway, because a figure carried
forward without one is the shape this project has already been wrong about
twice ("A RECORDED FACT MUST NOT STAND IN FOR CURRENT STATE"). Re-take it if
the read pattern changes.

That cost is why the read happens after the player has chosen, never while a
dialog is opening and never on the way out of a patch.

### THE BOOT CONNECTION TAKES ~2.1 SECONDS (measured 2026-11-15)

**Nobody had measured this, and the 1363ms above is NOT it.** That figure is
`readBuffer` — 110 parameter reads — a different sequence that was being
quoted for the connection because it was the only number on record.

`midi.connect()` covers: find the port, open it, the mandatory STRING-4
liveness probe, the device's OWN parameter table (`0x10` for the count then
`0x14` per id), the sound table (`0x42` per id), and the globals.

MEASURED on Daniel's unit, FW 1.37, 27 sounds installed, five consecutive
connects each preceded by a disconnect and a 900ms settle:

```
run 1  1765ms      min     1765ms
run 2  2072ms      median  2072ms
run 3  2079ms      max     2091ms
run 4  2068ms      spread   327ms
run 5  2091ms
```

Timed around the IPC call rather than inside the main process, deliberately:
the bridge is part of what a person waits through.

**The first connect was the fastest by ~300ms and the other four clustered
within 23ms of each other.** That is one observation, not a property — n=1 for
the first — and it is recorded without a theory attached rather than filed
under the nearest story.

**The sound table scales with what is installed.** 27 sounds here; a unit with
no expansions reads 24, one with all of them more. So this figure belongs to
THIS instrument, and a bare Seven should be expected to come in slightly
under it.

This is the number the boot loader exists for: two seconds is long enough that
a blank window reads as a broken app.

Two rules, both mutation-proven in `test/save-plan.test.js`:

- **What is written is what was read**, never the app's copy, whenever there is
  an instrument to ask.
- **A read that did not finish writes nothing.** Not a shorter patch, not a
  blend of fresh and stale values. Daniel moves the one USB cable between this
  app and his JUNO-X rig, so losing the instrument mid-read is ordinary — and a
  file holding sixty read values and fifty remembered ones is worse than no
  file, because nothing afterwards can tell it from a real one.

With nothing connected the save writes what the app has, which is fine and is
**said on screen**. The same words meaning two different things depending on a
cable is the shape of bug this project keeps finding.
