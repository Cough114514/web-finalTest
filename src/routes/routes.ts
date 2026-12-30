import { Router, Request, Response } from 'express';
import { db } from '../db';
import { authRequired, requireAdmin } from '../middleware/auth';

const router = Router();
router.use(authRequired);

router.get('/', (req: Request, res: Response) => {
  const rows = db.prepare('SELECT * FROM routes ORDER BY id DESC').all();
  res.json({ code: 0, data: rows });
});

router.get('/:id', (req: Request, res: Response) => {
  const row = db.prepare('SELECT * FROM routes WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '路线不存在' });
  res.json({ code: 0, data: row });
});

router.post('/', requireAdmin, (req: Request, res: Response) => {
  const { name, waypoints, distance_km, estimated_minutes } = req.body || {};
  if (!name || !waypoints) {
    return res.status(400).json({ code: 400, message: '路线名和途经点必填' });
  }
  // waypoints 允许是数组或 JSON 字符串
  const wpText = typeof waypoints === 'string' ? waypoints : JSON.stringify(waypoints);
  const info = db
    .prepare(
      'INSERT INTO routes (name, waypoints, distance_km, estimated_minutes) VALUES (?,?,?,?)'
    )
    .run(name, wpText, distance_km || 0, estimated_minutes || 0);
  res.json({ code: 0, data: { id: info.lastInsertRowid } });
});

router.put('/:id', requireAdmin, (req: Request, res: Response) => {
  const { name, waypoints, distance_km, estimated_minutes } = req.body || {};
  const wpText = waypoints ? (typeof waypoints === 'string' ? waypoints : JSON.stringify(waypoints)) : null;
  db.prepare(
    `UPDATE routes SET name=COALESCE(?,name), waypoints=COALESCE(?,waypoints),
     distance_km=COALESCE(?,distance_km), estimated_minutes=COALESCE(?,estimated_minutes)
     WHERE id=?`
  ).run(name, wpText, distance_km, estimated_minutes, req.params.id);
  res.json({ code: 0 });
});

router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  db.prepare('DELETE FROM routes WHERE id = ?').run(req.params.id);
  res.json({ code: 0 });
});

export default router;
