import i18n from '../i18n';

// Square icon buttons for the printer itself. They keep their place and order
// whatever the print is doing: power, light, controls.
const icons = {
  power: <path d="M12 3v9M6.6 6.6a7.6 7.6 0 1 0 10.8 0" />,
  // Like a camera's pan and tilt pad: four arrows around the centre.
  controls: (
    <>
      <circle cx="12" cy="12" r="2.4" />
      <path d="m9 5.5 3-3 3 3M9 18.5l3 3 3-3M5.5 9l-3 3 3 3M18.5 9l3 3-3 3" />
    </>
  ),
  light: (
    <path d="M9 18h6M10 21.5h4M8.6 15c-.3-1.2-.9-1.9-1.6-2.7a6.5 6.5 0 1 1 10 0c-.7.8-1.3 1.5-1.6 2.7ZM12 15v-4" />
  ),
};

export function DeviceIcon({ name }: { name: keyof typeof icons }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {icons[name]}
    </svg>
  );
}

// The light can only be used while the printer answers and has power.
export function LightButton({
  printer,
  allowed,
  busy,
  onToggle,
}: {
  printer: {
    online: boolean;
    light?: boolean | null;
    capabilities?: { light?: boolean };
    power?: { on: boolean } | null;
  };
  allowed: boolean;
  busy: boolean;
  onToggle: (on: boolean) => void;
}) {
  const usable = printer.online && printer.power?.on !== false,
    on = usable && !!printer.light;
  // Offline, the last known light may be missing: the button stays, so the others don't move.
  if (!printer.capabilities?.light || (usable && printer.light == null)) return null;
  return (
    <button
      type="button"
      className="device-btn act-light"
      role="switch"
      aria-checked={on}
      aria-label={i18n.t('Light')}
      title={
        !usable
          ? i18n.t('The light needs the printer on and connected.')
          : on
            ? i18n.t('Light is on. Click to turn it off.')
            : i18n.t('Light is off. Click to turn it on.')
      }
      disabled={!usable || busy || !allowed}
      onClick={() => onToggle(!on)}
    >
      <DeviceIcon name="light" />
    </button>
  );
}
