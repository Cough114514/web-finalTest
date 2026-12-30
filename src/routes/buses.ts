import { Router, Request, Response } from 'express';
import { db } from '../db';
import { authRequired, requireAdmin } from '../middleware/auth';

const router = Router();
router.use(authRequired);

// 列表
router.get('/', (req: Request, res: Response) => {
  const rows = db.prepare('SELECT * FROM buses ORDER BY id DESC').all();
  res.json({ code: 0, data: rows });
});

// 详情
router.get('/:id', (req: Request, res: Response) => {
  const row = db.prepare('SELECT * FROM buses WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '校车不存在' });
  res.json({ code: 0, data: row });
});

// 新建（管理员）
router.post('/', requireAdmin, (req: Request, res: Response) => {
  const { plate_no, model, capacity, qr_code } = req.body || {};
  if (!plate_no) return res.status(400).json({ code: 400, message: '车牌号必填' });
  const info = db
    .prepare('INSERT INTO buses (plate_no, model, capacity, qr_code) VALUES (?,?,?,?)')
    .run(plate_no, model || '', capacity || 30, qr_code || `BUS:${plate_no}`);
  res.json({ code: 0, data: { id: info.lastInsertRowid } });
});

// 更新（管理员）
router.put('/:id', requireAdmin, (req: Request, res: Response) => {
  const { plate_no, model, capacity, status, qr_code } = req.body || {};
  db.prepare(
    `UPDATE buses SET plate_no=COALESCE(?,plate_no), model=COALESCE(?,model),
     capacity=COALESCE(?,capacity), status=COALESCE(?,status), qr_code=COALESCE(?,qr_code)
     WHERE id=?`
  ).run(plate_no, model, capacity, status, qr_code, req.params.id);
  res.json({ code: 0 });
});

// 删除（管理员）
router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  db.prepare('DELETE FROM buses WHERE id = ?').run(req.params.id);
  res.json({ code: 0 });
});

export default router;
