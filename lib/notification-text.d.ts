export function describeNotification(
  notification: { type: string; params: Record<string, any> },
  options: { t: (key: string, values?: Record<string, unknown>) => string; today: string; locale: string }
): { title: string; body: string };
