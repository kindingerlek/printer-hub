# Development

[← Back to the README](../README.md)

## Run it locally

```bash
git clone https://github.com/Shawman511/printer-hub.git
cd printer-hub
npm install
npm run demo                  # two simulated printers, no hardware
node test/fake-printers.js    # fake Klipper, OctoPrint and PrusaLink printers to add in Settings
npm test                      # driver and API tests
```

To try the power button, `node test/fake-home-assistant.js ad5m kobrax` runs a
pretend Home Assistant (port 8123) and MQTT broker (port 1883) with a smart plug
for each printer:

1. In **Settings → Home Assistant**, connect to `mqtt://127.0.0.1:1883`.
2. Under **Power and automations**, use the webhook
   `http://127.0.0.1:8123/api/webhook/ad5m-power` or the topic `plugs/ad5m/set`,
   and `plugs/ad5m/state` as the power state.
3. For the simulator to go offline with its plug, add
   `"plugUrl": "http://127.0.0.1:8123/plugs/ad5m"` to it in `data/printers.json`
   and restart the hub.

`npm start` runs with your own `config.json` (created from
`config.example.json`). Slicing needs the `slicer` container:
`docker compose up -d --build` builds and runs both from source.

### Fill the Docker demo with sample data

```bash
npm ci
scripts/demo-seed/reset.sh --yes --project printer-hub
```

This **deletes everything** in that demo, including its Spoolman, and tells the
same story in it again. `--project` is the demo's name in `docker compose ls`.
Worktrees that share its Spoolman lose that data too. For a separate demo, use a
new name and free ports:

```bash
HUB_DEMO_PORT=3004 SPOOLMAN_DEMO_PORT=7913 scripts/demo-seed/reset.sh --yes --project my-demo
```

Every run gives the same people, events, values and times of day; only the dates
move, so that the story ends the day before it runs. [What happens in the
demo](demo-story.md) lists each event in order.

#### Demo accounts

| Username | Name | Role | Shares costs | Password |
| --- | --- | --- | --- | --- |
| `admin` | Workshop Admin | Admin | Yes | `123456` |
| `alice.carter` | Alice Carter | Operator | Yes | `123456` |
| `ben.walker` | Ben Walker | Operator | Yes | `123456` |
| `chloe.morgan` | Chloe Morgan | Member | Yes | `123456` |
| `daniel.reed` | Daniel Reed | Member, Kobra X only | No | `123456` |
| `emma.stone` | Emma Stone | Viewer | No | `123456` |

These passwords are public, so keep the demo on your own machine or network.

The story is `scripts/demo-seed/story.spec.js`. Playwright runs it through the
hub's API, without a browser, and writes `demo-story.md` from it. The seed prints
a fingerprint of the data: two runs on the same day must give the same one. Across
days it can differ, as monthly installments fall 28 to 31 days apart.
Only one thing is written straight to a database, as no API can: when Spoolman
registered each roll.

## How it works

- `server.js` polls or subscribes to each printer and pushes changes to the
  browser over Server-Sent Events (`/api/events`).
- Camera and thumbnail traffic goes through the server
  (`/api/printers/:id/camera`), so the browser only ever talks to port 3000.
- Printers are stored in `data/printers.json` and edited in Settings; each
  runs a driver from `drivers/`, one file per printer type.
- **Adding a printer type:** extend `PrinterDriver` (`drivers/base.js`), give
  the class a `static meta` (label, help and the setup form's fields), and add
  it to `DRIVERS` in `server.js`. The Settings form, secret handling and
  connection test then work without other changes. `drivers/moonraker.js` is a
  compact example, and `test/fake-printers.js` shows how to test against a
  fake API.

API (needs a session cookie from `POST /api/auth/login`): `GET /api/printers`, `GET /api/printers/:id/files`,
`POST /api/printers/:id/{pause|resume|cancel}`,
`POST /api/printers/:id/light {"on":true}`, `POST /api/printers/:id/print {"file":"x.gcode"}`.

## Tests and CI

- `npm test` runs the drivers against fake printer APIs (`test/fake-printers.js`)
  and the printer-setup API against a real hub process. It runs on every push
  ([tests](../.github/workflows/ci.yml)).
- Changes to `slicer/` are checked by
  [slicer-build](../.github/workflows/slicer-build.yml): it builds the slicer
  image, runs its self-test, and slices real STEP files for several printers.

## Releases

1. Bump `version` and `released` in `package.json` (the version shows in
   the app's top bar), and add the changes to [CHANGELOG.md](../CHANGELOG.md).
2. Push a tag such as `v0.11.0`.

The [release](../.github/workflows/release.yml) workflow runs the tests,
publishes `ghcr.io/shawman511/printer-hub` (amd64 + arm64) and
`printer-hub-slicer` (amd64), then runs `install.sh` on a clean machine
against the new images.
