import postgres from 'postgres';
import { encryptDeviceKey, readDeviceKey } from '../app/service-device-key.ts';

async function migrate() {
  if (!process.env.DATABASE_URL || !/^[a-f0-9]{64}$/i.test(process.env.SERVICE_DEVICE_KEY?.trim() || '')) {
    throw new Error('Missing database or encryption configuration');
  }

  const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    return await sql.begin(async tx => {
      await tx`SET LOCAL lock_timeout = '5s'`;
      await tx`SET LOCAL statement_timeout = '30s'`;
      await tx`LOCK TABLE pos_service_orders IN SHARE ROW EXCLUSIVE MODE`;
      let lastId = '0';
      let migrated = 0;
      let alreadyEncrypted = 0;
      const prefix = 'ditapos-device:v1:';
      for (;;) {
        const rows = await tx`
          SELECT id, business_id, device_password
          FROM pos_service_orders
          WHERE id > ${lastId} AND device_password <> ''
          ORDER BY id LIMIT 250
        `;
        if (!rows.length) break;
        for (const row of rows) {
          const value = row.device_password;
          if (value.startsWith(prefix)) {
            readDeviceKey(value, row.business_id);
            alreadyEncrypted++;
          } else {
            const encrypted = encryptDeviceKey(value, row.business_id);
            if (readDeviceKey(encrypted, row.business_id) !== value) throw new Error('Encryption verification failed');
            await tx`
              UPDATE pos_service_orders SET device_password = ${encrypted}
              WHERE id = ${row.id} AND business_id = ${row.business_id}
            `;
            migrated++;
          }
          lastId = row.id;
        }
      }
      const [check] = await tx`
        SELECT count(*)::int AS remaining FROM pos_service_orders
        WHERE device_password <> '' AND NOT starts_with(device_password, ${prefix})
      `;
      if (check.remaining !== 0) throw new Error('Incomplete migration');
      return { migrated, alreadyEncrypted, remainingPlaintext: check.remaining };
    });
  } finally {
    await sql.end();
  }
}

try {
  console.log(JSON.stringify(await migrate()));
} catch {
  console.error('Device key migration failed. No key values or database errors were logged.');
  process.exitCode = 1;
}
