# MTA Sign

A 64×32 LED matrix behind wood veneer that shows live arrivals for the **L train
(Lorimer St)** and the **B48 bus**. Between arrivals, a pixel cat wanders by. You can
send messages and change settings from your phone.

```
MTA feeds ──► Firebase cloud functions ──► ESP32-S3 LED matrix
              /transit  arrivals (every 30 s)
              /sign     settings + commands (every 5 s)
              /app      phone control panel  ◄── you
```

| Folder | What it is |
| --- | --- |
| `functions/` | Cloud code: schedule rules, MTA feed merging, settings, and the web app |
| `firmware/mta_sign/` | Arduino sketch for the Waveshare ESP32-S3-RGB-Matrix |
| `tools/sim/` | Preview tool that renders the sign's real drawing code to GIFs |
| `.github/workflows/` | Automatic tests, firmware builds, and cloud deploys |

## Schedule (editable in the app)

The **Schedule** card in Settings lists time periods as one-line summaries, for
example "Weekdays · 6 AM – 10 AM · L to Manhattan · B48 southbound if there's a
problem". Tap a period to edit it:

- **When:** Weekdays, Weekends, Every day, or Custom days, plus a time range.
- **Show:** Clock, L train, B48 bus, Both, or Nothing, plus the direction of each route.
- **Also watch:** for routes that aren't shown, appear or add an indicator only when
  they have delays, a suspension, or service changes.

If periods overlap, the higher one wins. The card lists any hours that no period covers.
**Times not covered show** decides what appears then: **Clock** (the default, still
watching the L for problems), **L train**, or **Nothing**.
Problems come from the MTA's GTFS-realtime service-alert feeds. For the L, only problems that reach Lorimer St count: work that names other
stations (say, no trains between Broadway Junction and Canarsie) is ignored, and when
Lorimer is the end of a suspended stretch, only the direction that's actually cut shows a
warning. If the MTA ever
requires a key, add it as the `MTA_API_KEY` secret.

**Screens:**

| What's shown | Screen |
| --- | --- |
| Two routes | Two rows |
| One route | The route on top and the clock below, in your clock style |
| Clock | The time and date, with problem indicators for watched routes |
| Nothing | Blank (idle animations still play) |

To show a single route full screen without the clock, turn off **Show clock when only
one route is on** under Clock style.

**Clock style** (Settings) controls how the clock looks. The app preview uses the
sign's exact pixel fonts.
- **Typeface:** Station (countdown-clock digits), Segment (a retro digital clock with
  faint unlit segments), Retro (chunky classic pixels), or Huge (fills the sign).
- **Color:** presets or any custom color.
- **Effect:** solid, a two-color gradient, or a slowly shifting rainbow.
- **Options:** 12/24-hour, AM/PM, date, blinking colon, and a seconds bar.

**Reset to original** restores the rules below.

## What the sign shows

Original rules (the default schedule):

**Weekdays** (New York time)
- **L train:** Brooklyn-bound (BK) from 4–7 PM; Manhattan-bound (MN) at all other times.
- **B48:** Northbound (NB, stop 303825) from 12–7 PM; Southbound (SB, stop 303855) at all other times.
- Two rows: L on top, bus below.

**Weekends:** L train to Manhattan only, filling the whole screen, with the next
train in big digits and the one after in small digits.

**Colors:** amber means live GPS and white means scheduled. Scheduled times come
from the MTA's live feeds and, for trips no bus has been assigned to yet (which the live
feeds leave out), from the published B48 timetable. The "Refresh B48 timetable" workflow
updates the timetable every Monday and redeploys if it changed. A scheduled trip that has no bus yet after it should have left
its first stop is treated like the MTA app treats it: for up to 5 minutes it's still shown,
pushed back by however late it is; after that it's hidden, because it isn't running
(canceled, or no bus for it). "AR" means arriving now,
and "--" means no data.

**Brightness:** daytime 12 and night 5. Night runs 5 PM – 7 AM by default. Change
the levels and the night hours from the control panel.

**Idle cat:** about every 30 seconds a cat strolls along the bottom of the screen.
There are three cats:

| Name | What happens |
| --- | --- |
| Stroll (`walk`) | An orange tabby walks across the bottom of the screen |
| Yarn chase (`chase`) | A ball of yarn rolls by, and the cat sprints after it |
| Peek-a-boo (`peek`) | A cat face rises from the bottom, blinks, and ducks back down |

## Control panel: Headway

**https://us-central1-mta-transit-matrix.cloudfunctions.net/app**

The phone app is called **Headway**, after the transit term for the time between
trains. It has three tabs: **Sign** (live preview, messages, play now), **Animations**
(library, create, idle), and **Settings** (brightness, schedule, sign info).

Open it on your phone. In Safari you can tap Share → "Add to Home Screen" to make it feel like an app.
From the panel you can:

- see what's on the sign right now, and whether the sign is online
- send a message that scrolls across the sign (up to 80 characters, 1–5 times)
- play any cat animation immediately
- turn the idle cat on or off, and choose how often it appears and which cat
- set daytime and night brightness

The panel is protected by a passphrase, stored as the `SIGN_APP_PIN` GitHub secret.

## How deploys work

| You do this | GitHub does this |
| --- | --- |
| Open a pull request | Runs the cloud tests and compiles the firmware (no deploy) |
| Merge into `main` | Runs the tests, deploys to Firebase, then checks that all three live URLs respond |
| Actions tab → "Test & deploy cloud function" → **Run workflow** | Same as merging, on demand |

Every firmware build also produces:
- **mta_sign-firmware**: the compiled firmware file
- **screen-previews**: GIFs of every screen and animation

Find both on the run's page in the Actions tab.

## One-time setup

The repo is public, so passwords and keys are stored as **GitHub secrets**
(Settings → Secrets and variables → Actions → New repository secret):

| Secret | What to put in it |
| --- | --- |
| `MTA_BUS_KEY` | Your MTA Bus Time API key |
| `GCP_SA_KEY` | The text printed by the Cloud Shell setup script (below) |
| `SIGN_APP_PIN` | A passphrase for the control panel. A few words is best, e.g. `purple cat window` |
| `GEMINI_API_KEY` | *(Optional)* A Google AI Studio key, which enables "Create with Gemini". Get one at https://aistudio.google.com/apikey |

To use a different Gemini model, add a repository **variable** (not a secret) named
`GEMINI_MODEL`, e.g. `gemini-3.6-flash`. The default is `gemini-4-hydrogen` (Gemini 4 Hydrogen); if it is busy or slow the cloud tries `gemini-3.6-flash`, then `gemini-3.8-flash`.

**Cloud Shell setup script.** This creates the account GitHub uses to deploy, and the
settings database. It's safe to run again. Open https://shell.cloud.google.com, signed
in as the owner of the `mta-transit-matrix` project, and paste:

```bash
curl -fsSL https://raw.githubusercontent.com/ryanfedyk/MTA_Sign/main/scripts/setup-github-deploy.sh | bash
```

At the end, the script prints one long line of letters and numbers between two dashed
lines. Copy that into the `GCP_SA_KEY` secret. Line breaks picked up while copying are fine.
Then delete the local copy:

```bash
rm ~/github-deployer-key.json
```

**Settings database only.** If you've already done the setup above and only need the
database, run this in Cloud Shell:

```bash
gcloud services enable firestore.googleapis.com --project mta-transit-matrix && gcloud firestore databases create --database="(default)" --location=nam5 --project mta-transit-matrix
```

## Troubleshooting

- **Sign stuck on CONNECTING:** read the amber line underneath. **NO WIFI** or
  **WIFI PASS?** mean the Wi-Fi name or password in `secrets.h` is wrong (edit
  `secrets.h`, not `secrets.example.h`). **ERR** plus a number means the cloud
  request failed.
- **Control panel not affecting the sign:** first reload the page. If that doesn't help,
  go to the Actions tab and run **Check sign health**. It shows what the sign receives,
  whether the passphrase works, and when the sign last checked in. Tick "send a test cat"
  to test the whole path end to end.
- **Create with Gemini fails or is slow:** run **Check sign health** with "call Gemini
  directly" ticked. For each test prompt it shows how long Gemini took, whether it timed
  out or was rate-limited, and what it drew. The cloud already retries busy or hung
  requests (a second request starts after 25 s, then the backup models), so an error that
  persists usually means the key's quota or billing (shown as HTTP 429 or 403).

## Seasonal packs

Ready-made holiday animations, under **Animations → Library → Seasonal packs**. Tap
**Add to sign** and the pack downloads to the sign within a few seconds. Its animations
join the idle rotation (the idle setting switches to **Mix** if it was a single cat).
Each animation in an added pack has two buttons: **Play** shows it now, and **Idle**
(dark when on) decides whether it plays on its own between arrivals. The **Play all in
the idle rotation** switch turns the whole pack's idle on or off at once. Tap **Added ✓**
to remove the pack.

| Pack | Animations |
| --- | --- |
| Thanksgiving | Autumn gust (two trees, falling leaves, then a gust that tears leaves off and loops them across), Falling leaves (over the arrivals), Leaf gust (over the arrivals), Turkey strut (walks in, fans its tail, struts off), Turkey grove |
| Christmas | Christmas trees (blinking lights, twinkling stars, snow), Snowfall (over the arrivals), Santa's sleigh (night sky, moon, reindeer team led by Rudolph), Santa flies by (over the arrivals), Rudolph walks, Rudolph flies, Elves, Snowman (waving, in the snow) |

The art and motion live in `functions/lib/art.js` and `functions/lib/packs.js`. The same
holiday sprites are in the Gemini sprite library, so prompts like "Santa flies over the
snowman" use them. Every firmware build's **screen-previews** include a GIF of each one.

## Make your own animations (no AI)

Under **Make your own** in the control panel:

- **Quick animation:** pick a character (walking, running, sitting, sleeping, or
  peeking cat, mouse, bird, butterfly, heart), a motion (across, there and back, hop,
  stop and sit, peek up, stay put), something for it to chase, direction, speed, row,
  and a background (over the arrivals, black, or one of your photos). It's instant and
  free, and uses the same hand-drawn sprites as the built-in cats.
- **Upload image:** choose a photo, then frame it yourself. Drag to position it, and
  pinch, scroll, or use the slider to zoom. **Fill the sign** and **Fit whole photo**
  are shortcuts. It's dithered for LEDs and shown for 5–15 seconds.

Saved items appear under **Your animations**, where you can play them or add them to
the idle rotation. The sprite library is in `functions/lib/assets.js`.

## Animations from a prompt (Gemini)

In the control panel, describe an animation under **Create with Gemini**, for example
"a cat chases a red laser dot". The steps after that:

1. Gemini choreographs it: it mostly directs the hand-drawn library sprites (so cats
   look as good as the built-in ones), only drawing new sprites for things the library
   doesn't have, and moves them between timed waypoints. The cloud checks and repairs the result,
   asks Gemini to fix it if needed, and saves it.
2. The app shows a live preview. **Play on sign** shows it now; **Idle** adds it to the
   idle rotation, used when the idle cat is set to **Mix** or **Mine**.
3. The sign downloads your animation library whenever it changes (`/anims`). No re-flashing.

The format and the rules Gemini follows are documented in `functions/lib/animations.js`.

## Firmware updates happen by themselves

After the first USB flash, the sign updates itself:

1. Every firmware change merged to `main` is compiled by GitHub Actions and published
   as a release named `fw-<build number>`.
2. Every 10 minutes the sign checks the latest release. If it's newer, the sign shows
   **UPDATING / KEEP POWER**, installs it, and restarts. The firmware version appears
   next to "Online" in the app.
3. If a new build crashes before it has shown arrivals for a minute, the board rolls
   back to the previous version on its next restart.

If you flash from the Arduino IDE, that build is version 0, so the sign upgrades
itself to the latest release a few seconds after starting. Keep the IDE's
**Partition Scheme** on a setting that includes OTA, such as the default.

## Flashing the firmware

1. Copy `firmware/mta_sign/secrets.example.h` to `firmware/mta_sign/secrets.h` and
   fill in your Wi-Fi name and password. `secrets.h` is never uploaded to GitHub.
2. In the Arduino IDE, install the **esp32** board package (by Espressif) **version 3.3.12** (4.x doesn't work with the LED library yet) and these
   libraries: **ESP32 HUB75 LED MATRIX PANEL DMA Display**, **Adafruit GFX Library**,
   and **ArduinoJson** (version 7).
3. Open `firmware/mta_sign/mta_sign.ino`, select **ESP32S3 Dev Module**, and upload.

You only need to flash by hand once. After that, firmware updates install themselves
(see above), and schedule rules, brightness, messages, and animations all come from the cloud.

## API reference

`GET /transit` (polled by the sign every 30 s):

```json
{ "lay": "LB",
  "l": { "dir": "MN", "t1": 2, "t2": 7 },
  "b": { "dir": "SB", "t1": 14, "live1": true, "t2": 32, "live2": false } }
```

`lay` is `"LB"` for the two-row layout and `"L"` for the full-screen weekend layout
(the bus fields are then blank).

Test parameters:
- `?dir=NB` / `?dir=SB` force a bus direction.
- `?at=2026-11-08T10:00:00-05:00` shows which schedule would apply at another time.
- `?debug=1` adds diagnostics.

`GET /anims?page=N`: the animation library (your animations plus added packs), in pages of
about 12 KB so the sign never holds the whole download at once. `n` is the page count and
`v` the library version; the sign re-downloads whenever `lv` in `/sign` changes.

`GET /sign` (polled by the sign every 5 s):

```json
{ "bd": 12, "bn": 5, "ie": 30, "is": "walk",
  "a": { "i": 4, "n": "chase" },
  "m": { "i": 2, "t": "Dinner's ready!", "r": 2 } }
```

- `bd` / `bn`: day and night brightness.
- `ie`: seconds between idle cats (0 = off).
- `is`: which idle cat (`walk`, `chase`, `peek`, or `mix`).
- `a`: an animation request; present for 60 s after you press Play.
- `m`: a message; present for 5 min after you press Send.
- `i`: an id that goes up with each request, so the sign plays each one exactly once.

## Glow: the second, programmable sign

Glow is a separate sign with its own app. It uses the same 64×32 panel, driven by an
**Adafruit Matrix Portal S3**. Everything Glow shows is a small program sent from the
cloud: clocks, weather, drawings, photos, words, effects, and games. New kinds of things
never need a firmware update. The MTA sign and Headway are not affected.

**The Glow app:** https://us-central1-mta-transit-matrix.cloudfunctions.net/glowapp
(add it to the home screen like Headway). It has four tabs:

| Tab | What it does |
| --- | --- |
| **Now** | A live preview of what's on the sign, plus quick picks |
| **Make** | **✨ Gemini** (describe anything: a game, a scene, a pet; Gemini writes the program and the cloud test-runs it before saving), **Draw** (a pixel drawing pad), **Photo** (crop any photo), **Words** (scrolling or bouncing text) |
| **Library** | Built-in programs and everything she's made. Tap one for a live preview, its settings (colors, text, speed…), **Show on my sign**, or **✨ Change with Gemini**. **🔀 Mix** plays several in turn |
| **Play** | A game controller. Arrows and A/B go to the sign (Snake, Pong, Sand, Fireworks, Life, and any Gemini game) |

The gear opens settings: day and night brightness (night 0 turns the sign off), the
weather location, °F/°C, time zone, and "flip tilt" if sand slides the wrong way when the
sign is tilted. The sign's two buttons act like **A** and **B**, and its motion sensor
lets programs react to tilting the sign.

**Built-in programs:** Clock, Weather, Message, Bounce, Picture, Fireworks, Sand, Snake,
Pong, Life, Aquarium, Hearts, Plasma, and Warp speed. They live in
`functions/glow/programs/*.lua`. Each file starts with its name, a one-line description, and
its default settings, and the app builds its controls from those.

### One-time setup

1. **Passphrase:** add a repository secret named `GLOW_APP_PIN` (Settings → Secrets and
   variables → Actions) with her passphrase, then re-run **Test & deploy cloud function**.
2. **Flash the board once:**
   1. Copy `firmware/glow/secrets.example.h` to `firmware/glow/secrets.h` and fill in the
      Wi-Fi name and password.
   2. In the Arduino IDE, install the **esp32** board package version **3.3.12**, plus
      **ESP32 HUB75 LED MATRIX PANEL DMA Display**, **Adafruit GFX Library**, and
      **ArduinoJson**.
   3. Open `firmware/glow/glow.ino`, choose the board **Adafruit MatrixPortal ESP32-S3**
      (keep its default partition scheme and PSRAM settings), and upload.
3. The sign shows a rainbow **GLOW** while it connects, then the clock. After that it
   updates itself: every firmware change on `main` is built and published to the `glow-fw`
   release, and the sign checks every 10 minutes.

If a program crashes on the sign, the sign shows **OOPS** with the reason, falls back to the
clock, and the app shows what went wrong.

### How it works

| Piece | Where |
| --- | --- |
| Program engine on the sign: Lua 5.4 with a drawing API, running at about 30 fps | `firmware/glow/glow_runtime.cpp` |
| Firmware: Wi-Fi, cloud check-ins every 4 s, program downloads, buttons, tilt, updates | `firmware/glow/glow.ino` |
| The same engine in JavaScript, used for the app's live previews and the cloud's test runs (matches the sign pixel for pixel) | `functions/glow/engine.js` |
| Cloud: `/glow/sign`, `/glow/program`, `/glow/input` for the sign, and `/glowapp` for the app | `functions/glow/api.js` |
| Gemini's instructions for writing programs | `functions/glow/gemini.js` |
| Desktop simulator, which runs every built-in on the sign's real engine (CI attaches GIFs as `glow-previews`) | `tools/glowsim/` |

The phone controller works like this:
1. While the Play tab is open, the app tells the cloud a game is on.
2. The sign then keeps a request open, and each press reaches it right away (about a
   quarter second).

**Check sign health** has a "glow probe" option that asks Gemini for a few programs and shows
what it made.

## Developing

```bash
cd functions && npm ci && npm test        # cloud tests
```

```bash
tools/sim/build_previews.sh previews      # GIF previews of every screen (needs g++, python3 + Pillow)
```


