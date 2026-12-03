import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const prefix = 'ditapos-device:v1:';

function keyFor(businessId: number, context: string) {
  const secret = process.env.SERVICE_DEVICE_KEY?.trim();
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) throw new Error('El cifrado de claves de equipo no está configurado.');
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'hex'), context, String(businessId), 32));
}

export function encryptDeviceKey(value: string, businessId: number, context = 'ditapos-service-device-v1') {
  if (!value) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(businessId, context), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return prefix + [iv, cipher.getAuthTag(), encrypted].map(buffer => buffer.toString('base64url')).join('.');
}

export function readDeviceKey(value: string, businessId: number, context = 'ditapos-service-device-v1') {
  if (!value.startsWith(prefix)) return value;
  const [iv, tag, encrypted] = value.slice(prefix.length).split('.').map(part => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', keyFor(businessId, context), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}
