# Home Assistant

[← Back to the README](../README.md)

Printer Hub can put each printer into [Home Assistant](https://www.home-assistant.io/)
as a device, through an MQTT broker and Home Assistant's
[MQTT discovery](https://www.home-assistant.io/integrations/mqtt/#mqtt-discovery).
The entities appear by themselves; there's no YAML to write. It's off until you
set it up in **Settings → Home Assistant** or with `HA_MQTT_URL`.

The hub publishes from the same updates that drive the dashboard, so turning
this on doesn't ask the printers for anything more. It only sends a message
when a value changes.

## What you get

One device per printer, named as in the hub, with:

| Entity | Type | Notes |
| --- | --- | --- |
| Online | binary sensor (connectivity) | Whether the hub can reach the printer |
| Status | sensor | `idle`, `preparing`, `heating`, `printing`, `pausing`, `paused`, `cancelling`, `completed`, `busy`, `error` or `offline`. Its attributes carry everything else, including `error` and `snapshot_url` |
| Progress | sensor, % | Empty when nothing is printing |
| Current file | sensor | |
| Time remaining | sensor, duration | When the printer reports it |
| Nozzle temperature, Nozzle target | sensors, °C | |
| Bed temperature, Bed target | sensors, °C | |
| Chamber temperature, Layer, Total layers, Time elapsed | sensors | Only for printers that report them; they appear the first time a value arrives |
| Pause, Resume, Cancel | buttons | Only when turned on, see [below](#pause-resume-and-cancel) |

While the hub is stopped or can't reach the broker, every entity shows as
unavailable. While a printer is off, its Online sensor is off, Status says
`offline` and the other sensors are unavailable.

## Turn it on

You need an MQTT broker that Home Assistant uses. On Home Assistant OS that's
usually the **Mosquitto broker** add-on with the **MQTT** integration set up.

1. In Home Assistant, create a user for the hub, for example `printer-hub`
   (**Settings → People → Users**, with **Advanced mode** on in your profile).
   The Mosquitto add-on lets any Home Assistant user sign in to the broker.
2. In the hub, open **Settings → Home Assistant**, enter the broker's address and
   that user, and click **Test connection**. Then tick **Publish printers to Home
   Assistant** and save. It takes effect at once, and the page shows whether the
   hub is connected.

   The page needs the **Manage Home Assistant** permission, which admins have,
   and access to every printer, because every printer is published. The settings
   are kept in `data/home-assistant.json`. The password is stored there so the
   hub can sign in to the broker; it's never sent back to the browser, and has to
   be entered again if the broker or username changes.

   Turning it off, or changing the broker, prefix or topic, removes the devices
   from the old place if the hub is connected to it.

   **Or with environment variables.** They win over the page, which then only
   shows them. Set these on the `printer-hub` container, then recreate it
   (`docker compose up -d`):

   | Variable | Example | |
   | --- | --- | --- |
   | `HA_MQTT_URL` | `mqtt://192.168.1.20:1883` | The broker. Turns the feature on. `mqtts://` for TLS |
   | `HA_MQTT_USERNAME` | `printer-hub` | |
   | `HA_MQTT_PASSWORD` | | That user's password |
   | `HA_DISCOVERY_PREFIX` | `homeassistant` | Default. Change only if you changed it in the MQTT integration |
   | `HA_MQTT_TOPIC` | `printer-hub` | Default. Where the hub publishes its own topics. Give each hub its own if you run more than one |
   | `HA_HUB_URL` | `http://192.168.1.30:3000` | Optional. Adds a **Visit** link to each device that opens the hub |
   | `HA_MQTT_CONTROLS` | `false` | Default. `true` adds Pause, Resume and Cancel buttons |

   Both compose files pass these through from a `.env` file next to them, so
   you can add them there:

   ```bash
   HA_MQTT_URL=mqtt://192.168.1.20:1883
   HA_MQTT_USERNAME=printer-hub
   HA_MQTT_PASSWORD=the-password
   ```

   Keep the `.env` file out of git. With Portainer or another stack manager, set
   them as stack environment variables instead.
3. Check the hub's log: `docker compose logs printer-hub | grep "Home Assistant"`.
   It should say `connected to the MQTT broker`. The printers then show under
   **Settings → Devices & services → MQTT**.

## Pause, resume and cancel

Off by default, because these move real hardware and anyone who can press a
button in Home Assistant (or publish to the broker) could use them. The hub can't
tell who pressed, so its own permissions don't apply. Tick **Add pause, resume
and cancel buttons**, or set `HA_MQTT_CONTROLS=true`, to add the three buttons to
each printer. In the browser, that also takes permission to pause, resume and
cancel prints.

The hub only acts on a press when it makes sense: Pause while printing, heating
or preparing; Resume while paused; Cancel during a print. Anything else, and any
command that arrives as a retained message, is ignored and noted in the log.
Starting prints, temperatures and moving the axes aren't offered.

The buttons publish `PAUSE`, `RESUME` or `CANCEL` to
`printer-hub/<printer id>/command`, so automations can use those too.

## Camera

The hub's own camera pages need a hub sign-in, so Home Assistant can't use them.
When a printer's camera is reachable without a password, the **Status** entity
has a `snapshot_url` attribute with the printer's own still-picture address. Add
it to Home Assistant with the
[Generic Camera](https://www.home-assistant.io/integrations/generic/) integration
(**Settings → Devices & services → Add integration → Generic Camera**), using
that address as the still image URL. The Kobra X shows a picture only while its
camera is on, for example while the hub's control panel is open.

## Topics

For automations or other MQTT tools. `printer-hub` is `HA_MQTT_TOPIC`:

| Topic | Payload |
| --- | --- |
| `printer-hub/status` | `online` or `offline` (retained). `offline` is also the hub's last will, so it's set when the hub drops off |
| `printer-hub/<id>/available` | `online` or `offline` (retained): whether the printer answers |
| `printer-hub/<id>/state` | JSON (retained): `online`, `status`, `error`, `progress`, `file`, `remaining`, `elapsed`, `layer`, `total_layers`, `nozzle`, `nozzle_target`, `bed`, `bed_target`, `chamber`, `model`, `firmware`, `snapshot_url`. Unknown values are `null`; times are in seconds |
| `printer-hub/<id>/command` | `PAUSE`, `RESUME` or `CANCEL`, only with controls on |
| `homeassistant/<component>/printer_hub_<id>/<entity>/config` | Discovery (retained) |

`<id>` is the printer's ID in the hub: its name when it was added, in lower case
with dashes, such as `adventurer-5m`. In Home Assistant, **MQTT INFO** on a
device's page shows its topics.

## Troubleshooting

- **No devices in Home Assistant.** Check the hub's log for `Home Assistant:`
  lines. `Not authorized` means the username or password is wrong. Check that
  the MQTT integration in Home Assistant has discovery on and uses the same
  prefix.
- **Two hubs, one broker.** Give each its own **Hub topic**, and don't run a copy
  of a hub's data against the same broker: the printers have the same IDs, so
  the copies overwrite each other in Home Assistant.
- **A removed printer is still there.** The hub clears a printer's entities
  when you remove it in Settings while it's connected to the broker. Otherwise,
  delete the device in Home Assistant (**MQTT → the device → Delete**).
- **Everything shows unavailable.** The hub isn't connected to the broker; its
  log says why. It retries every 5 seconds.
