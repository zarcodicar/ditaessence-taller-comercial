export type Tracking = 'imei' | 'serial';

export function normalizeUnitIdentifiers(value: unknown): string[] {
  return String(value ?? '').split('/').map(part => part.trim().toUpperCase()).filter(Boolean);
}

export function validUnitIdentifiers(mode: Tracking, identifiers: string[]) {
  if (mode === 'serial') return identifiers.length === 1 && /^[A-Z0-9][A-Z0-9._-]{0,79}$/.test(identifiers[0]);
  return identifiers.length >= 1 && identifiers.length <= 2 && new Set(identifiers).size === identifiers.length && identifiers.every(value => {
    if (!/^\d{15}$/.test(value) || /^0+$/.test(value)) return false;
    const checksum = [...value].reduce((sum, digit, index) => {
      const doubled = Number(digit) * (index % 2 ? 2 : 1);
      return sum + (doubled > 9 ? doubled - 9 : doubled);
    }, 0);
    return checksum % 10 === 0;
  });
}
