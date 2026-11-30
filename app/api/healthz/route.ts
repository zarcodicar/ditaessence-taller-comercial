import { env } from '@/db/railway';

export async function GET() {
  try {
    await env.DB.prepare('SELECT 1').first();
    return Response.json({ ok: true, service: 'dtc-stage', database: 'ready', time: new Date().toISOString() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ ok: false, database: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
