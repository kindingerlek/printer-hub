# Changelog

What changed in each version. The running version is shown under the name in
the app's top bar.

## Unreleased

### Added
- **A virtual camera for the simulator.** Its camera now shows a 3D printer at
  work: the bed and toolhead move, and the part grows with the print's progress.
  Multi-color simulators are an open printer, with the camera on the beam as on a
  Kobra X, so it goes up with the nozzle; the others are an enclosed one. Its
  timelapses show the same scene.
- **Print attempts in job history.** Review which request and version a print
  belongs to, resolve ambiguous matches, and reconcile filament by roll.
- **Cost closing per print.** People who manage ownership close a finished print
  from **Print attempt**: shared rolls are charged at what their owners paid, and
  energy and other material at the approved prices. Each print is charged once.
  Failed and cancelled prints, and any other amount, need a decision with a
  reason. The request shows what was charged next to the forecast.
- **Stop your own print.** **Cancel prints** can now be limited to **Own only**,
  and members have that by default. It covers only prints confirmed as made for
  them.
- **My requests.** Your own requests in one place, from review to print. **New
  request** opens the form over it, on the whole screen on tablets and phones.
  A printed request can't go to the queue again: **Request again** makes a new one
  with the same file or another. **Request review** is now only for those who can
  see everyone's requests.
- **Filter requests by status.** **Request review** and **My requests** have a
  button for each status, with how many there are, and show ten requests per page.
- **Find a filament charge.** **Original charges by owner** names the spool and
  the print and links to both, and to the request. Sort by any column, search,
  filter by spool, consumer, owner or period, and see the total of what's shown.
- **Consumption by person or spool.** Adds up prints, weight, cost and charges
  under the same filters, shows whose filament it was and which prints weren't
  charged. Pick a row to filter the charges, or open the statement.
- **Follow a print from the start.** Confirming a print opens the control page of
  the printer it was sent to.
- **Request timeline.** Reviews, queue changes, starts and prints of a request, in
  order, with who did each.
- **Home Assistant in Settings.** Settings → Home Assistant connects to the
  broker, tests it and shows the connection, without restarting the hub. It has
  its own permission, **Manage Home Assistant**. Variables on the container still
  work and take priority.
- **Power and automation buttons.** Turn a printer's smart plug on and off, or
  run an automation, from its card or control page. The hub calls a Home
  Assistant webhook or publishes to an MQTT topic, and Home Assistant can report
  back whether the plug is on, by webhook or MQTT. Turning off can wait until the
  print ends and the nozzle cools. New permissions: turn on, turn off idle, turn
  off during a print (admins only by default) and run automations. See
  [Home Assistant](docs/home-assistant.md#power-and-automation-buttons).
- **Printer buttons that stay in place.** Power, light and controls are now square
  icon buttons at the start of the printer card's buttons, in the same order
  whatever the print is doing. The light is disabled while the printer is off or offline.
- **Print timeline on the fullscreen camera.** Move the mouse to the bottom edge
  for a progress bar: hovering over it shows the part as it is at that layer,
  with the material used by then and when the layer was, or will be, printed. The
  right edge shows the current layer, times, temperatures and filament. The
  pictures are made from the G-code when a print starts and deleted when it ends.
  On phones it has a layout of its own, upright and on its side, and works by
  touch. The progress bar is also on the control page's camera without going
  fullscreen, even when there is no picture. See
  [Using the hub](docs/using.md#fullscreen-camera).
- **Mute from the bell.** The **⋯** menu of a notification turns off that kind of
  event, on the bell and in push, and archives the ones already there.
- **Reload camera.** A button below **No camera** connects to the camera again.
- **Add to the home screen.** The hub has an icon and opens as an app of its own
  on phones and tablets. Browsers offer to install it only over HTTPS.
- **Move up and Move down in the print queue**, besides dragging.
- **Share library folders.** Choose **Share folder…** to open everything in a
  folder and its subfolders, now and later, with **View and use** or
  **Collaborate**. Others find it under **Shared with me**. The hub warns you when
  moving a file changes who can open it.
- **Library limit per user.** Set how many MB each person's library can take under
  **Settings → Users**. Older versions and sliced G-code count. A full library
  refuses new files and deletes nothing. The Library and Storage pages show the
  space used and left.
- **Cost forecast when approving a request.** Approving a print-ready file shows
  what it should cost: a suggested roll for each color with its price from
  Spoolman, and optional energy in kWh. Without a price in BRL, enter one or
  approve with the cost pending. The forecast is kept as approved, even if prices
  change later, and the requester sees it in their request. Set the usual energy
  tariff under **Settings → Printers**. Nothing is charged. See
  [Using the hub](docs/using.md#cost-forecast).
- **Print from the queue.** **Print…** on an approved request sends exactly the
  file that was approved to the printer you choose and opens the print dialog.
  The request leaves the queue when the printer accepts the print, and keeps its
  place if the start fails.
- **One start at a time.** Two people, or a double click, can no longer start two
  prints on the same printer. If the printer doesn't answer, the hub doesn't try
  again: it waits until the print shows up or someone checks the printer. The
  print dialog also shows when each roll's balance was read.
- **Remove from queue.** Take your own request out of the print queue without
  cancelling it: it stays approved and can be added again. Admins can remove
  anyone's, with the new permission **Remove any request from the queue**.
- **More detail in the print queue.** Everyone sees who asked for each print and
  its time, material, estimated filament and filament preset. The title, file and
  notes of other people's requests stay hidden from members. The page now follows
  changes by itself.

### Fixed
- The simulator's camera, print timeline and layer pictures show the same part at
  the same layer. The camera shows the 3D model, cut at the height the G-code gives
  the layer being printed. For files from the library it uses the STL they were
  sliced from, or else a rough solid model made once from the G-code.
- Cameras no longer freeze or disappear until the page is refreshed. The hub and
  the browser notice a stream that ended, broke or went quiet and reconnect by
  themselves, with still pictures in the meantime, and go back to live video
  when it returns.
- The picture no longer disappears when a timelapse starts or stops recording,
  or after cropping.
- Klipper and OctoPrint: a camera that couldn't be found when the hub started is
  looked for again.
- Settings, Account, the slice dialog and the menus no longer run off the side
  of a phone.

### Changed
- **Choosing who bought a spool.** Click the name under **Who bought it** to search
  the partners, shown with their photos. Picking one saves it.
- **A layout for phones and tablets.** The header is a single row, and phones get
  a navigation bar at the bottom, where Management opens as a full screen of
  buttons. On both, a line at the bottom shows the printers, the account, the
  version and the slicer. The job log, requests, statement, spools,
  maintenance, users and library show compact cards instead of wide tables. The
  control page has tabs, with Pause and Cancel always in reach. Dialogs fill the
  screen or open from the bottom, and keep their buttons in view. Buttons and
  fields are larger on touch screens.
- **Account** groups its settings into profile, preferences, notifications and
  security.
- On phones and tablets the job log keeps its totals in view, and its filters,
  export and past prints open from the side with **Filters**.
- Profile pictures no longer appear inside sentences, only where a row or card is
  about that person.
- Changing tabs in Settings no longer draws them again. In every tab bar and
  switch between options, the highlight slides to the one chosen, as it does in
  the notifications.
- The print dialog warns when a library file doesn't say which printer it is for.
- Models added to a shared plate must be ones the user can open in the library.
- Turning Home Assistant's buttons off removes them from Home Assistant.

### Security
- **Imported presets and sliced projects can't fill the memory.** Unpacking stops
  at 8 MB per preset and 64 MB per file, whatever sizes the file states. The
  models in a project are no longer unpacked to read its settings or G-code.
- **The job log's CSV export can't carry spreadsheet formulas.** Text starting
  with `=`, `+`, `-` or `@` gets a leading apostrophe. Numbers stay as they are.
- **Printer check codes, API keys, passwords and push keys** are saved readable
  by the hub's own user only. Files from older versions are tightened when the
  hub starts.
- **GitHub Actions are pinned to exact commits,** with Dependabot proposing
  updates.

## 0.25.0 — 2026-12-21

### Added
- **Home Assistant.** Set `HA_MQTT_URL` (and the broker's username and
  password) and each printer appears in Home Assistant as a device through MQTT
  discovery: online, status, progress, current file, time remaining, and nozzle
  and bed temperatures and targets, plus chamber temperature and layers where
  the printer reports them. It publishes from the dashboard's own updates, only
  when something changes, and the entities go unavailable when the hub stops.
  Pause, resume and cancel buttons are a separate opt-in
  (`HA_MQTT_CONTROLS=true`). See [Home Assistant](docs/home-assistant.md).

## 0.24.0 — 2026-12-19

### Added
- **Several models on one plate.** The slice dialog has **Also on this plate**:
  add other models from the library, each with its own copies, and they're
  arranged and sliced together into one file. Up to 16 models and 64 objects.
  A one-color slicer project can share the plate; multi-color projects and
  vase mode still print one model at a time.

## 0.23.0 — 2026-12-10

### Added
- **Imported slicer profiles.** Settings → Slicer profiles takes print and
  filament settings people share, or your own from OrcaSlicer: a preset
  `.json`, an Orca preset bundle (`.orca_printer`, `.orca_filament`, `.zip`) or
  a `.3mf` project. They show first in the Slice dialog, under **Imported**.
  Each one builds on the printer's stock preset and keeps only what it
  changes. Settings for another printer, printer presets and post-processing
  scripts are left out, and the import says why. Admins import and remove them.
  The page also links to profiles people share for each printer, such as
  tuned Adventurer 5M packs, to download and import.
- Files sliced with a preset whose name has no layer height are named with the
  layer height they were sliced at, instead of `custom`.

## 0.22.3 — 2026-12-09

### Fixed
- **Cameras on phones.**
  - **Kobra X camera on iPhone:** it showed "No camera". iPhones on iOS 17.1
    or later now play the live video (mpegts.js 1.8.2), and browsers that can't
    play it show still pictures instead.
  - **Fullscreen and Crop buttons on touch screens:** they appeared only on
    mouse hover, so phones couldn't see them. They now stay visible.
  - **Fullscreen on iPhone:** the button did nothing. Where the browser can't
    go fullscreen, the camera now fills the window. Tap ✕ or press Esc to close it.
  - **Frozen pictures after switching apps:** cameras now stop while the page
    is in the background and start again when you come back.

## 0.22.2 — 2026-11-09

### Fixed
- **Two requests that stopped the hub.** A malformed cookie or a path of `//`
  made the hub exit, without signing in. A request that goes wrong now gets an
  error reply instead.
- **Printer settings stay admin-only.** A path written as `/api//printer-setup`
  let operators change printers and viewers read their settings.
- **Kobra X: pause, resume and cancel are confirmed.** The hub waits for the
  printer's status to show the change and says so if it doesn't, instead of
  reporting success straight away.
- **Kobra X: requests of one kind no longer take each other's answers,** and a
  printer edited or tested while connecting doesn't leave a connection behind.
- **Downloading a file missing from disk** gives an error instead of stopping the hub.
- **Settings → Storage no longer holds everything up** while it adds up the disk.
- **Sign-in lockouts are per address.** Wrong passwords could lock a known
  account out for everyone.
- **Uploads that break off** no longer leave a file open.

## 0.22.1 — 2026-11-03

### Added
- **Settings → Storage shows the whole disk:** space in use, free space and disk
  size, with how much of it is the hub's. The Library and Timelapses pages show
  the free space too.

## 0.22.0 — 2026-11-03

### Added
- **Timelapse settings per printer,** in Settings → Printers: take a frame every
  layer, every 2, 5 or 10 layers, or on a timer, and choose the video's length.
- **Size on disk:** the Library and Timelapses pages show their totals, and a new
  **Settings → Storage** page breaks down what the hub keeps and the free space.

### Changed
- **Longer prints get longer timelapses.** The automatic length is 10 seconds plus
  5 per hour printed, up to a minute, instead of about 10 seconds for everything.
  Finished videos don't change.
- A very long recording now thins out its frames and carries on, where it used to
  stop taking frames at 3000 and miss the end of the print.

## 0.21.0 — 2026-11-03

### Fixed
- **Slicer project .3mf files slice again.** They failed with
  `basic_ios::clear: iostream error` because of a temp folder the slicer couldn't
  write to.
- **Multicolor prints tell the printer every color used.** Before, a sliced file
  always reported one color, however many it printed with.

### Added
- **Project colors carry through slicing,** with each part keeping its color.
- **Color check when printing:** files with two or more colors list each color
  and its slot, warn about likely mismatches, and need a tick before starting.
- **Filament is charged per color** for files the hub sliced.
- **Clicking a file:** the picture opens a preview, and the name starts Print or Slice.

### Known limits
- Project files that keep their models in sub-files have no 3D preview, so their
  picture opens the saved plate image instead.

## 0.20.0 — 2026-11-02

### Added
- **Themes,** on the Account page: Graphite, Paper, Blueprint, Terminal and
  Original, or match your device. Saved per browser.
- **Update alerts in Dockhand,** using the published images. The installation
  guide has the steps. The published compose file can reuse an existing volume
  with `HUB_VOLUME`.
- **Requirements in the README:** what to install, what to set up on each printer
  and which ports it uses, and what the images contain. No drivers are needed.

### Changed
- **New default look and logo.** Plainer, with squarer corners and no orange. The
  old look is the Original theme.

## 0.19.0 — 2026-11-02

### Added
- **A picture for every file in the library.** Files without a preview now get
  one: G-code is drawn from its toolpaths, sliced .3mf files use the picture
  inside them, and models are drawn with the 3D preview. Existing files fill in
  by themselves after updating.
- **Browse printer files** shows the picture when the library has that file.

## 0.18.1 — 2026-11-02

### Fixed
- **Slicing a model again with different settings gets its own file name,**
  ending in `_v2`, `_v3` and so on. Before, both files had the same name and
  sending the second overwrote the first on the printer. Hover a file in the
  library to see what it was sliced with.

## 0.18.0 — 2026-11-02

### Added
- **More slicer settings,** on tabs in the Slice dialog. Anything left blank uses
  the Quality preset.
  - **Strength:** infill pattern, top and bottom layers.
  - **Surface:** seam position, ironing, fuzzy skin and vase mode.
  - **Support:** overhang angle, supports from the build plate only, brim width
    and skirt loops.

## 0.17.1 — 2026-11-01

### Changed
- **Filament rolls count down live** as a print runs, by its progress. Hover a
  roll to see how much is from the print running now.

### Fixed
- **Adjust** during a print no longer charges the roll again for what the print
  had already used.

## 0.17.0 — 2026-11-01

### Added
- **Rename library files.** The extension stays, and prints that use the old name
  keep working. The next send uploads the new name to the printer.
- **Folders in the library,** with subfolders. Drag a file onto a folder to move
  it, and uploads go into the folder you're viewing. Removing a folder keeps its
  files.
- **Tags on library files.** Click tags to filter, and search finds them too.
- Files sliced from a model start in its folder with its tags.

## 0.16.1 — 2026-11-01

### Fixed
- **Filament rolls now go down after prints the hub sliced.** The Kobra X reports
  0 g for these files, so the job log showed the weight but charged it to no
  slot. It now goes to the slot the print used. Prints that finished before this
  update aren't charged: use **Adjust** to correct a roll once.

## 0.16.0 — 2026-11-01

### Changed
- **Job log and Totals are one page.** The job log has two tabs, **All prints**
  and **By item**, with the same filters and tiles. By item now shows which
  printers made each item, and clicking an item shows its prints.
- **New logo**, in the top bar, the browser tab and the sign-in page.

### Install
- **[AGENTS.md](AGENTS.md):** exact steps for an AI coding agent to deploy the
  hub and add printers, including what it must ask first.
- New **build from source** route in the installation guide.
- The published compose file names its volume `printer-hub-data`, so the backup
  and uninstall commands work whatever folder it's in.
- The setup code command shows only the newest code; a Windows version is added.
- Backup commands work on every install route, and restoring is now spelled out.
- A new `deploy-check` workflow runs the documented routes on clean machines.

## 0.15.1 — 2026-11-01

### Fixed
- **Finished prints logged as failed or cancelled.** If a printer reported an
  error or idle for a moment mid-print and then carried on, the job log closed
  the job and started a second one. It now reopens the same job when the
  printer resumes the same file at the same progress (within 30 minutes).
- Printers that report whole percents and go idle at 99% count as finished.
- A blip like that no longer ends a timelapse recording either.

### Added
- The job log shows **why** a print ended without finishing, e.g. "Printer
  reported an error (at 43%)", and writes it to the hub's log.

## 0.15.0 — 2026-10-31

### Added
- **Timelapses.** The hub records every print on printers with a camera: a
  frame per layer, turned into a short MP4 when the print ends, cropped like
  the camera. A new **Timelapses** page plays, downloads and deletes them, and
  a **● REC** badge shows while recording. On by default; turn it off per
  printer in Settings.
- Timelapses made by Klipper (moonraker-timelapse) and OctoPrint printers are
  listed on the same page and streamed through the hub.
- The Docker image now includes FFmpeg.

## 0.14.0 — 2026-10-31

### Added
- **Camera crop.** Admins can crop each printer's camera to the part that
  matters, such as the build plate: hover over the camera in the control
  panel, click **Crop**, drag a box and save. Every card and view shows the
  crop; **Full frame** removes it. Saving a crop doesn't reconnect the
  printer.

## 0.13.0 — 2026-10-31

### Added
- **Clear** button for printers that show a finished print: marks the plate
  as clear and the printer ready. On the Adventurer 5M it also dismisses the
  printer's own "clear the platform" prompt; Klipper printers get
  `SDCARD_RESET_FILE`. The job log keeps the finished print.

## 0.12.0 — 2026-10-31

### Added
- **Print previews on the printer's screen.** Files the hub slices now include
  preview images in the sizes and formats each printer's profile asks for
  (e.g. 140×110 on the Adventurer 5M, 230×110 on the Kobra X, QOI images on
  Prusa printers, 32×32 and 300×300 for Klipper). They're drawn from the
  sliced toolpaths, so they show exactly what will print: every copy on the
  plate, as arranged.
- Previews in the hub: next to each file in the library, and next to the job
  on printer cards and the control panel. Files sliced elsewhere show their
  own embedded previews.

### Fixed
- Library and totals tables: the action buttons' column no longer breaks the
  row lines.

## 0.11.0 — 2026-10-31

The first public release.

### Added
- **Any printer, set up in the browser.** Admins add, edit, test and remove
  printers under **Settings → Printers**. Each type shows its own fields, and
  **Test connection** says exactly what's wrong (wrong key, unreachable, …).
- **New printer types:** Klipper (Moonraker), OctoPrint and Prusa (PrusaLink).
- **Slice for any printer:** pick one of OrcaSlicer's ~1,000 printer profiles
  (64 brands), or a generic Klipper/Marlin profile.
- **One-line installer** (`install.sh`) and a ready-to-use
  `deploy/docker-compose.yml` with published images
  (`ghcr.io/shawman511/printer-hub`, `printer-hub-slicer`). The hub image also
  runs on ARM (Raspberry Pi), without slicing.
- `TRUST_PROXY` environment variable for running behind a reverse proxy.
- Documentation in `docs/`, issue forms, and automated tests (drivers against
  simulated printers, the setup API) on every push.

### Changed
- **Users** moved into **Settings**, next to **Printers**.
- Brands without filament profiles of their own (Voron, Custom, …) use
  OrcaSlicer's shared filament library instead of an empty list.
- Printers without a default build plate get the plate the filament has
  temperatures for, so the bed heats properly (e.g. 60 °C instead of 45 °C on
  a Prusa MK4).

### Fixed
- Removing or editing a printer while it was being polled left a background
  connection running.

### Upgrading from 0.10
Printers configured through `AD5M_HOST` / `KOBRAX_HOST` environment variables
are imported into Settings on the first start, keeping their job history and
filament rolls. After that the variables can be removed.

## 0.10.0 — 2026-10-31

### Added
- Printers getting ready to print (file check, leveling, heating) show
  **Preparing *file*** with the stage and the estimated print time, instead of
  looking idle.
- The light is an on/off **switch** that shows the light's actual state.
- MIT license, security policy, screenshots and a public README.

## 0.9.x — 2026-10-31

### Added
- **STEP files** can be sliced: they're converted to a mesh with OpenCASCADE
  first, since OrcaSlicer's command-line slicer can't read STEP.
- The running **version** is shown in the top bar.

## Before 0.9

Dashboard and cameras for FlashForge Adventurer 5M and Anycubic Kobra X,
control panel, file library, OrcaSlicer slicing with 3D preview, job log and
totals, filament roll tracking, blocking files sliced for another printer,
and sign-in with admin, operator and viewer accounts.
