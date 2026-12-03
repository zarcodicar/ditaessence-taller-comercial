export const notificationDefaults = { warnings: true, info: true, discountPercent: 20, deliveryDays: 3 };
export type NotificationPreferences = typeof notificationDefaults;

function boundedInteger(value: unknown, min: number, max: number, fallback: number) {
  return typeof value==='number' && Number.isInteger(value) && value>=min && value<=max ? value : fallback;
}

export function notificationPreferences(value: Partial<NotificationPreferences> | null): NotificationPreferences {
  return {
    warnings: value?.warnings !== false,
    info: value?.info !== false,
    discountPercent: boundedInteger(value?.discountPercent,0,100,notificationDefaults.discountPercent),
    deliveryDays: boundedInteger(value?.deliveryDays,1,365,notificationDefaults.deliveryDays),
  };
}
