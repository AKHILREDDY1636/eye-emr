// /api/consoles/<key>: one entry point per role console.
//
// Step 1 has no console features yet. These endpoints exist so the server
// decides who may open which console (RBAC on the server, not just hidden
// buttons). Each later step adds its real endpoints with the same authorize().
import { Router } from 'express';
import { CONSOLES } from '../../platform/auth/roles.js';
import { authorize } from '../../platform/auth/middleware.js';

export function consolesRouter() {
  const router = Router();
  for (const [role, { key, title }] of Object.entries(CONSOLES)) {
    router.get(`/${key}`, authorize(role), (req, res) => {
      res.json({ console: { key, title, role }, user: { fullName: req.user.fullName, role: req.user.role } });
    });
  }
  return router;
}
