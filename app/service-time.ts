export const SERVICE_TIME_ZONE = 'America/Bogota';

const dayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: SERVICE_TIME_ZONE });
const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: SERVICE_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const wallTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

export function serviceInstant(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value !== 'string' || !value) return new Date(NaN);
  // Recepción y reprogramación guardan hora colombiana sin sufijo.
  return new Date(wallTime.test(value) ? value + '-05:00' : value);
}

export function serviceDay(value: unknown): string {
  const instant = serviceInstant(value);
  return Number.isFinite(instant.getTime()) ? dayFormatter.format(instant) : '';
}

export function serviceDayOffset(days: number, now = new Date()): string {
  const reference = new Date(serviceDay(now) + 'T12:00:00Z');
  reference.setUTCDate(reference.getUTCDate() + days);
  return dayFormatter.format(reference);
}

export function serviceDateTimeInput(value: unknown): string {
  const day = serviceDay(value);
  return day ? day + 'T' + timeFormatter.format(serviceInstant(value)) : '';
}
