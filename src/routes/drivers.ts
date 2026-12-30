import { Router, Request, Response } from 'express';
import { db } from '../db';
import { authRequired, requireAdmin } from '../middleware/auth';

const router = Router();
router.use(authRequired);

// 列表（联表 users 拿姓名）
router.get('/', (req: Request, res: Response) => {
  const rows = db
    .prepare(
      `SELECT d.*, u.name, u.phone, u.username
       FROM drivers d JOIN users u ON u.id = d.user_id
       ORDER BY d.id DESC`
    )
    .all();
  res.json({ code: 0, data: rows });
});

// 新建司机（同时建账号）
router.post('/', requireAdmin, (req: Request, res: Response) => {
  const { username, password, name, phone, license_no } = req.body || {};
  if (!username || !password || !name || !license_no) {
    return res.status(400).json({ code: 400, message: '用户名/密码/姓名/驾照号必填' });
  }
  const tx = db.transaction(() => {
    const u = db
      .prepare('INSERT INTO users (username, password, name, role, phone) VALUES (?,?,?,?,?)')
      .run(username, password, name, 'driver', phone || '');
    db.prepare('INSERT INTO drivers (user_id, license_no, phone) VALUES (?,?,?)').run(
      u.lastInsertRowid,
      license_no,
      phone || ''
    );
    return u.lastInsertRowid;
  });
  try {
    const uid = tx();
    res.json({ code: 0, data: { user_id: uid } });
  } catch (e: any) {
    res.status(400).json({ code: 400, message: e.message });
  }
});

// 更新
router.put('/:id', requireAdmin, (req: Request, res: Response) => {
  const { license_no, phone, status } = req.body || {};
  db.prepare(
    `UPDATE drivers SET license_no=COALESCE(?,license_no), phone=COALESCE(?,phone),
     status=COALESCE(?,status) WHERE id=?`
  ).run(license_no, phone, status, req.params.id);
  res.json({ code: 0 });
});

// 删除（管理员）
router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  db.prepare('DELETE FROM drivers WHERE id = ?').run(req.params.id);
  res.json({ code: 0 });
});

export default router;
