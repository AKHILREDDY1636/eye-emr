// GET /health: public liveness + database check. Used by Render's health
// check and to wake the free instance before a demo. It reveals no config.
import { Router } from 'express';
import { db } from '../../platform/db/pool.js';

export function healthRouter() {
  const router = Router();
  router.get('/', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const base = {
      uptimeSeconds: Math.round(process.uptime()),
      version: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? 'local',
      time: new Date().toISOString(),
    };
    try {
      await db.query('SELECT 1');
      res.json({ status: 'ok', db: 'ok', ...base });
    } catch {
      res.status(503).json({ status: 'degraded', db: 'unreachable', ...base });
    }
  });
  return router;
}
