# Using Printer Hub

[← Back to the README](../README.md)

A tour of each part of the app: [themes](#themes), the [control panel](#control-panel), [filament rolls](#filament-rolls), the [library and starting prints](#files-library-uploads-and-starting-prints), [slicing](#models-and-slicing), [timelapses](#timelapses) the [job log](#job-log), [maintenance](#maintenance) and [notifications](#notifications).

## Themes

Pick one under your name in the top right, on the **Account** page: Graphite,
Paper, Blueprint, Terminal or Original, or **Match device** to follow your light or
dark setting. It's saved in that browser, so each device can have its own.

## Fullscreen camera

During a print, the fullscreen camera (⤢ on a card or in the control panel) shows
more at its edges. On a phone or tablet, see [below](#on-a-phone).

- **Bottom edge:** a progress bar along the print's time. Hover over it to see the
  part up to that layer, the percentage, the material used by then out of the
  total, and when the layer is expected. Layers already printed show when they
  started; **≈** marks a time the hub worked out because it didn't see that layer
  start. The bar only shows the print: clicking it does nothing.
- **Right edge:** the same for the current layer, plus height, layer time, elapsed
  time and finish, temperatures, fans, speed, and whether the roll has enough
  filament to finish.

The pictures come from the G-code, up to 300 per print, and are made in the
background when a print starts. They are deleted when it finishes, fails or is
cancelled. The hub uses its library copy of the file. If it doesn't have one, it
downloads the file from the printer (Klipper, OctoPrint and PrusaLink). Without
G-code it can read (FlashForge and Anycubic files that aren't in the library, and
binary `.bgcode`), there are no pictures and the amounts are estimates.

### On a phone

- **Upright:** the camera is at the top, with the current layer, the progress bar
  and the details below it. Tap the picture to hide them and center the camera.
- **On its side, and on tablets:** tap the picture to show the progress bar, and
  **Details** for the rest. The bar hides after 4 seconds unless the details are open.
  On a phone, the details take the whole right side and only the bar's line stays
  next to them; tap the camera or ✕ to close them.
- Drag along the bar to look through the layers. The preview stays for 3 seconds
  after you let go.

## Control panel

**Controls** on a printer card opens `#control/<printer>`, a full-page view of
that printer:

- **Files:** upload only, or upload & print (models go to the slicer).
  Browse printer files.
- **Camera** at full size, with a fullscreen button. During a print, move the mouse
  to its bottom edge (or tap it) for the same progress bar as in
  [fullscreen](#fullscreen-camera). It works without a camera too.
- **Crop** (admins; hover over the camera): show only part of the camera
  image, e.g. just the build plate. Drag a box over the full frame and
  **Save**; **Full frame** removes the crop. The crop is applied in the
  browser, on every card and view, and saved with the printer's settings.
- **Status:** progress, layer, time remaining, and the clock time it will
  finish. Pause, resume, cancel, light, and motors off.
- **Clear:** after a print finishes, the printer shows **Done** until you take
  the part off. **Clear** (on the card or here) marks the plate as clear and
  the printer as ready. The Adventurer 5M also dismisses its own "clear the
  platform" prompt (needs the serial number and check code), and Klipper
  printers reset like Mainsail's clear button. Other printers are shown as
  ready by the hub until they start something new.
- **Move:** XY jog pad, Z up/down, step size 0.1 / 1 / 10 / 50 mm, and home XY,
  Z or all.
- **Temperatures:** nozzle and bed targets (slider or number), plus PLA, PETG
  and ABS preheat presets and Cool down. Max 280/110 °C on the AD5M and
  300/120 °C on the Kobra X.
- **Fans & speed:** part fan %. During a print: AD5M speed 50–150%, or the
  Kobra X's Silent / Standard / Sport modes.
- **Filament:** each Kobra X ACE slot, or the AD5M's single spool, shows a
  hub-tracked roll. See below.

### Filament rolls

The printers don't really measure what's left (the Kobra X reports 100% for
every slot), so the hub tracks rolls itself:

- **New roll** on a slot records a roll's size (1 kg by default), material and
  color. For a part-used roll, enter how many grams are left.
- Each print's filament is charged to the slot(s) it used:
  - Kobra X prints started from the hub: the file's per-color grams and the
    slot mapping you chose.
  - Kobra X prints started elsewhere: the file's per-color grams, with the
    slots guessed the same way the print dialog suggests them.
  - AD5M: the file's weight from the library, or the printer's own estimate.

  Cancelled or failed prints are charged by how far they got.
- Remaining = the roll's starting weight minus the filament charged since. It's
  recalculated from the job log, so fixing a job's outcome corrects the roll. A
  running print counts live, by its progress, so the number is an estimate until
  the print ends. **Adjust** during a print counts only what it uses from then on.
- **Adjust** sets the remaining grams after weighing a roll (subtract the empty
  spool, usually 200–250 g). Rolls are stored in `data/spools.json`.
- The job log gains a Filament column, and the CSV gets `filament_g`.

Safety: jog, home and motors off are refused while a print is running. The
server enforces every limit, not just the UI.

Protocols: the AD5M takes G-code over its TCP API (`G91`/`G1` jog, `G28`,
`M104`/`M140`, `M106`, `M18`) and `printerCtl_cmd` for speed. The Kobra X takes
MQTT `axis/move`, `axis/turnOff`, `tempature/set`, `fan/setSpeed` and
`print/update`.

## Files: library, uploads and starting prints

- **Library tab:** drop `.gcode`, `.gx`, `.3mf` or `.bgcode` files (up to 512 MB)
  to store them on the hub, in `data/library/` (the `printer-hub-data` volume in
  Docker). The hub reads the slicer header to show which printer and material
  each file was sliced for, and suggests a matching printer. **Send** copies the
  file to a printer. **Print…** sends it if needed, then opens the print dialog.
- **Pictures:** each file shows a small picture, in the library and under
  **Browse printer files** when the library has that file. It's the preview the
  slicer put in the file, or else the hub draws one: from the toolpaths for G-code
  up to 150 MB, and with the 3D preview in your browser for STL, OBJ and 3MF models
  up to 100 MB. A STEP model uses the picture of its latest slice. Anything else
  shows its file type.
- **Clicking a file:** the picture opens a preview, and the name starts the job:
  **Print…** for a print file, **Slice…** for a model.
- **Rename, tag and move:** the ✎ button on a file changes its name, folder and
  tags. The extension stays. A printer keeps any copy it already has under the
  old name, and the next **Send** or **Print…** uploads the new name. Prints
  already running or logged keep working, and past job log entries keep the old
  name, so **By item** lists the new name separately.
- **Folders:** the list beside the table. **New** makes a folder inside the one
  you're viewing, and new uploads go into the one you're viewing. Drag a file
  onto a folder to move it. A folder shows the files in its subfolders too.
  Removing a folder never deletes files: they move up a level. Files sliced from
  a model start in the model's folder with its tags. Folders go 5 levels deep.
- **Share a folder:** choose **Share folder…** in its menu and pick who gets
  **View and use** or **Collaborate**, the same levels as for a file. It opens
  everything of yours in the folder and its subfolders, now and later. Others find
  it under **Shared with me**, and can't share, move or delete what's in it.
  - A file also shared on its own keeps the higher of the two levels.
  - Moving a file in opens it to those people, and moving it out closes it. The
    hub warns you when a move changes who can open the file.
  - A renamed or moved folder stays shared. If it joins a folder that already
    exists, that folder's sharing counts. Removing a folder ends its sharing.
- **Space:** the page shows what your library takes up. An admin can set a
  **Library limit** per user under **Settings → Users**. It counts all files the
  person owns, with older versions and sliced G-code, including versions added by
  others. Copies kept by print requests and timelapses don't count. When the
  library is full, new files are refused and nothing is deleted. Deleting files
  frees space, as does the cleanup of replaced versions.
- **Tags:** click a tag to show only files that have it, and click more to narrow
  it down. Search also finds tags and folder names.
- **Start print… → Upload from computer:** uploads straight to that printer
  and keeps a copy in the library. With **Print after upload** on, the print
  dialog opens right after.
- **Print dialog:** on the Kobra X, each color in the file is mapped to an ACE
  slot. The default is the loaded slot with the same material and the closest
  color, and you can change it. Both printers have an auto-level option.
- **Reprint** in the job log opens the same dialog. If the file is gone from
  the printer but still in the library, it offers to send it again.
- **Once the print is confirmed,** the hub opens that printer's control page. If the
  start fails, the dialog stays open with the reason.
- **Print from the queue:** **Print…** on an approved request sends the exact file
  that was approved to the printer you choose, then opens the print dialog. The
  file is sent once more as the print starts. The request leaves the queue when
  the printer accepts the print. If the start fails, it keeps its place.
- **One start at a time:** while a print is being started on a printer, nobody
  else can start one there. If the printer doesn't answer, the hub doesn't try
  again: it waits until the print shows up, or until someone looks at the printer
  and answers **Yes, it started** or **No, it didn't start** in the print dialog.

Kobra X uploads and starts follow the format validated on firmware 2.0.2.2
by [kobra-lan-cli](https://github.com/eduardobittencourt/kobra-lan-cli). The
printer must be idle to receive files.

## Models and slicing

- **Library → Models:** drop `.stl`, `.obj`, `.step`/`.stp`, `.amf` or a
  `.3mf` project. A `.3mf` that already contains sliced plates goes to Print
  files instead. STL, OBJ and 3MF models get a 3D **Preview** with dimensions.
- **Slice…** runs [OrcaSlicer](https://github.com/SoftFever/OrcaSlicer)
  (2.4.2 by default) in the `slicer` container, with the printer's profile from
  Settings (FlashForge and Anycubic printers have one preset):
  - Quality and filament lists are Orca's presets for that printer. Brands
    without their own filaments (Voron, Custom, …) get Orca's generic filament
    library.
  - The build plate defaults to the printer's own, or else the plate the
    filament has temperatures for (e.g. smooth PEI on Prusa), so beds heat
    properly.
  - STEP files are meshed to STL first with OpenCASCADE (`slicer/step2stl.cpp`,
    same tolerances as Orca's desktop app), since Orca's CLI can't read STEP.

  **Basics** has copies on the plate (they're auto-arranged), infill, walls,
  supports (off, normal or tree), brim and auto-orient. **Also on this plate**
  adds other models from the library, each with its own copies: a pegboard and
  its clips, say. Everything is arranged together and sliced into one file,
  named after the models (`pegboard+clip_…`), up to 16 models and 64 objects.
  The settings apply to the whole plate. You can add any model you can open,
  including ones shared with you, but someone who only gets the print file just
  sees the names of the others. More settings are on
  their own tabs, and a number on a tab shows how many you've changed. Anything
  left blank uses what the Quality preset says, and **Reset to preset** clears
  them all:
  - **Strength:** infill pattern, top and bottom layers.
  - **Surface:** seam position, ironing, fuzzy skin and vase mode. Vase mode
    needs one solid part and one copy, and it's off again next time.
  - **Support:** the overhang angle that gets supports, whether supports can
    start on the model or only from the build plate, brim width and skirt loops.

  The dialog remembers your last choices, except vase mode.
- **Imported slicer profiles** (Settings → Slicer profiles, admins): add print
  and filament settings someone shared, or your own from OrcaSlicer, for one
  printer. They appear first in the Slice dialog's Quality and Filament lists,
  under **Imported**, for everyone. Upload any of:
  - a preset `.json` from OrcaSlicer's user folder (`user/default/process` or
    `user/default/filament`);
  - a bundle from OrcaSlicer's **File → Export → Export Preset Bundle**
    (`.orca_printer`, `.orca_filament`, or a `.zip` of presets);
  - a `.3mf` project: the print and filament settings it changed from the
    stock presets become presets of their own.

  Each imported preset builds on the stock preset it was made from and keeps
  only what it changes, so it always slices with a complete set of settings.
  Presets saved by Anycubic Slicer Next or ElegooSlicer find Orca's stock preset
  by its ID. The import says what it added and what it left out, and why:
  settings made for a different printer, printer presets (the printer's own
  settings stay stock), and presets that only use a stock one. Post-processing
  scripts are never imported. A preset with the same name as a stock one gets
  `(imported)` added; importing a preset again replaces it. Imported presets
  live on the data volume (`slicer-profiles/`), so they stay through updates.

  **Where to find profiles** on the same page links to profiles people share
  for the chosen printer, such as tuned Adventurer 5M packs. The hub links to
  them rather than shipping copies, as each stays under its author's terms:
  download one, check its temperatures and speeds suit your filament, and
  import it.
- The result lands in Print files, linked to its model. Slicing a model again with
  different settings adds a new file ending in `_v2`, `_v3` and so on, and the
  earlier ones stay. Hover a file to see what it was sliced with. All versions
  count as one item in the job log. The copy count becomes
  the job's **items per plate**, so 4 copies counts as 4 items.
  **Send & print…** goes straight to the print dialog.
- **Previews:** sliced files include preview pictures in the sizes and formats
  the printer's profile asks for, so the printer's own screen shows what's
  printing (instead of a generic file icon). OrcaSlicer's command-line slicer
  doesn't make them, so the hub draws them from the sliced toolpaths: every
  copy on the plate, in the filament colour. The same preview appears in the
  library and next to the job on printer cards; files sliced elsewhere show the
  previews they already contain. Files sliced before v0.12 have none: slice
  them again to get one.
- Kobra X slices get a `; paint_info` header line (Anycubic Slicer Next writes
  one; Orca doesn't), so the printer can report the file's color for slot mapping.
- The slicer flattens Orca's `inherits` chains into standalone presets and fixes
  one Kobra X profile value the command-line tool rejects (cut retraction 0,
  while that feature is off). When building from source, set a different Orca
  version with the `ORCA_VERSION` build argument.
- **Slicer projects:** a `.3mf` saved by Anycubic Slicer Next, Bambu Studio or
  Orca keeps its colors and which part uses which. The dialog shows them instead
  of a filament choice, and each uses the same material's profile for this printer.
  Copies stay at 1, as the plate prints as it was saved. A one-color project
  can share a plate with other models, and then uses the filament you pick; a
  multi-color one prints on its own.
- **Checking colors:** when a file uses two or more colors, the print dialog lists
  each with the slot it'll print from, warns if a slot looks wrong, and needs a
  tick before printing. Filament is charged to the slots you choose.
- Painting colors onto a model and placing parts by hand still need a desktop slicer.

## Timelapses

The hub records a timelapse of every print on printers with a camera, and the
**Timelapses** page lists them.

- **How:** camera frames during the print, plus one at the end. When the print
  finishes they become an MP4, cropped like the printer's camera (see **Crop**
  in the control panel). A **● REC** badge on the camera shows a recording in
  progress.
- **Settings,** per printer in Settings → Printers:
  - **Take a frame:** every layer (the default), every 2, 5 or 10 layers, or on
    a timer. More frames make a smoother, longer video. Printers that don't
    report layers use the timer, or every 20 seconds if you chose layers.
  - **Video length:** Automatic is 10 seconds plus 5 per hour printed, up to a
    minute, so a 4-hour print gets about 30 seconds. Or pick a set length.
  - A video can only be as long as its frames allow, as it never plays slower
    than 4 frames a second. A flat part with 15 layers has 16 frames, or about
    5 seconds, so use a timer for those: every minute on a 3-hour print gives
    about 180 frames.
  - Changes apply from the next frame, and to the video when the print ends.
    Finished videos stay as they are.
- **Size on disk:** the Timelapses page shows the total, the free space and each
  video's size. **Settings → Storage** shows the disk's space in use and free, and
  breaks down what the hub keeps, with each person's library and limit.
- **Watch, download or delete** them on the Timelapses page. Cancelled prints
  get a video too, marked as such.
- **Turn it off** with the same setting (Record a timelapse of every print).
- **Printers' own timelapses:** Klipper printers with moonraker-timelapse and
  OctoPrint printers list their videos under **On your printers**, played and
  downloaded through the hub.
- The Kobra X and Adventurer 5M Pro keep their own timelapses on the printer
  (USB export) or in the maker's cloud app, with no local way to fetch them, so
  the hub records its own.
- Frames are taken from the camera's snapshot address, or else grabbed from
  the live stream with FFmpeg (included in the Docker image). Running without
  Docker needs FFmpeg installed for the videos.

## My requests

**Management → My requests** lists everything you asked to print and where it is: in
review, approved, in the queue, printing or printed. **New request** opens the form.
The buttons above the list filter it by status, and each page shows ten requests.

- **Add to print queue** is there for approved requests that weren't printed, with a
  G-code or GX file that says its material, time and weight. If the print failed or
  was cancelled, you can add the request again.
- **A printed request is closed.** **Request again** makes a new one with the same
  details and file, or another file, and it needs a new approval.
- A print counts once it's confirmed as made for the request. One started at the
  printer may first need confirming in the [job log](#job-log).

**Request review** shows everyone's requests, to those who may see them, with
the same filters and pages.

## Print queue

Everyone sees the order, who asked for each print, and its time, material, estimated
filament and filament preset. For other people's requests, members don't see the
title, file or notes.

**Remove from queue** takes your own request out; admins can take out anyone's. It
stays approved, so its owner can add it again with **Add to print queue**, at the
end. To let someone else remove any request, give them the permission **Remove any
request from the queue**. Reordering doesn't include it.

### Cost forecast

Approving a print-ready file shows what it should cost before you confirm. The hub
suggests a roll for each color, with the same material and a similar color; pick
another if needed.

- **Material:** grams × price per gram. The price is the roll's over its initial net
  weight, or else the filament's over its net weight, both from Spoolman. A price of
  zero stays zero.
- **No usable price**, or Spoolman isn't in BRL: enter the price per kg in R$, or
  choose **Approve with the cost pending**.
- **Energy** is optional: enter the kWh you expect. Set the usual tariff under
  **Settings → Printers**. Without it, the forecast says energy isn't included.

The forecast is kept as approved: a later change of price or roll in Spoolman doesn't
affect it. A new version of the file needs a new approval and forecast. The requester
sees it in their request; other people's needs access to all costs. It doesn't charge
anyone.

## Job log

While the hub is running, it logs every print by itself: start, finish and
outcome (completed, cancelled or failed), the file name, and print time. Jobs
are saved in `data/jobs.json`.

- **Items per plate:** type how many items a plate makes into any of its jobs
  (e.g. `4`). That number becomes the default for the model, so every
  later reprint counts 4. Earlier jobs of that model that never got a
  count are filled in too.
- **Grouping:** re-slices of the same model count together. The slicer's date
  prefix, filament, layer height and time suffix are stripped, so
  `1024-1448-Bracket_plate(01)_PLA_0.2_11h0m.gcode` and
  `1021-0900-Bracket_plate(01)_PLA_0.2_11h2m.gcode` both count as **Bracket**.
- **All prints** lists every job. **By item** adds them up per model: which
  printers made it, items, plates, print hours and failures. Click an item to
  see its prints. Both follow the filters for period (today, 7 days, 30 days,
  month, year), printer, and the search box. On phones and tablets these, and
  the two buttons below, open from the side with **Filters**.
- **Reprint** starts the same file on the same printer. The button is
  enabled when that printer is idle.
- **Add past prints…** back-fills prints made before the hub was logging
  (plates × items per plate, hours per plate, date).
- **Export CSV** downloads the whole log.
- Prints made while the hub isn't running aren't seen. If the hub restarts
  mid-print, the job is still logged when the print finishes; if the print
  ended while the hub was down, the job shows as **Unknown** and you can set
  its outcome by hand.

## Maintenance

**Management → Maintenance** keeps what each printer needs: what is late, what
comes next and what was done. A plan comes due on dates (an RRULE), after a
number of printing hours, or whichever comes first. The next date follows a fixed
calendar or counts from the day it was done. Completing one can record parts,
costs, photos and receipts, and share the cost between the printer's owners.

The hour meter adds up the prints the hub watched, also failed and cancelled ones.
Set the hours the printer already had, or correct them later, under **Entries**.
Reminders follow the hub's time zone, so set `TZ`.

Click a value in the details of a record to correct it. That needs the **Edit
maintenance records** permission, except for whoever recorded it, for 2 hours.
Every change is kept in the hub's database.

## Notifications

Choosing a notification opens its page and highlights the item it is about.
The bell covers prints, printers, requests and the queue, filament, costs, the
library and your account. Opening and closing it marks the ones that only inform as
seen. One that needs action stays unseen on top until you act on it, snooze it or
archive it, and is listed under **Action needed** until that is done. Once dealt with, it moves to **Archived**. The others
move there a day after you see them.

**⋯ → Mute ones like this** turns off that kind of event, on the bell and in push, and
archives the ones you already have. Turn it back on in the settings below.

Choose the events under **Account → Notifications and events**, each for the bell
and for push. They are grouped by
subject: open a group to see an example of each. Only the ones your permissions allow are listed, and until you change
one it follows your role: operators hear about the printers and filament, members
about their own requests and costs, and admins also about changed printers and disk
space. You aren't told about what you did yourself in the hub, except when a print ends
or your password changes. A notification about something that lasts, such as a paused
print or a printer offline, is archived once that is over.

Some wait a little, so a short hiccup isn't news:

| Event | After |
| --- | --- |
| Printer offline during a print | 2 minutes |
| Print possibly stuck | 30 minutes without progress, longer on very long prints |
| Heaters left on with nothing printing | 15 minutes |
| Printer back online | 5 minutes or more offline |
| Installment due | From 3 days before |
| Little disk space left | Below both 10% and 20 GB |

A print started from the queue is for that request. Any other counts as being for a
request when the request is in the queue and the file is the same one, or has the same name if it isn't in the library. Otherwise the
requester is told when the print is assigned to the request under **Spools**.

You can also turn on push on that page for the browser you are using. Push needs the hub [over HTTPS](installation.md#https-and-remote-access)
with a trusted certificate, and the hub needs to reach the browser's push service
on the internet. On an iPhone or iPad, add the hub to the Home Screen first.

### Reviewing a print attempt

In the job log, open **Print attempt** to see the outcome, responsible user and filament usage by roll. A possible match requires confirmation. Choose the approved request version, a user, or **External print**, enter the reason and confirm the assignment. Members with inventory reconciliation permission can review a finished print, enter the grams for each roll and explain adjustments. Leave unused rolls blank. A recorded zero means the roll used zero grams.

### Closing the cost of a print

After the filament is reconciled, people with **Manage ownership** see **Cost closing** in the same window. Nothing is charged until they confirm it.

- **Shared rolls** are charged at what their owners paid, using the confirmed debit in Spoolman. Resolve missing or uncertain debits first.
- **Energy and other material** use the prices approved with the request. Choose who paid for them. A different amount needs a reason.
- **Failed and cancelled prints** always need a reason. **Close without charging** still takes the filament off the owners' reserves, without debts.

Each print closes once. To correct the amount for energy and other material, reverse it in the statement.

### Stopping your own print

Members can cancel a print that is confirmed as made for them. The **Cancel** button appears once the print is linked to their request or assigned to them. To let someone stop any print, set **Cancel prints** to **All** under **Settings → Users**.
