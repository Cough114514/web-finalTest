import { Router, Request, Response } from 'express';
import { db } from '../db';
import { signToken, authRequired } from '../middleware/auth';

const router = Router();

// 登录
router.post('/login', (req: Request, res: Response) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ code: 400, message: '用户名和密码必填' });
  }
  const user = db
    .prepare('SELECT id, username, password, name, role FROM users WHERE username = ?')
    .get(username) as any;
  if (!user || user.password !== password) {
    return res.status(401).json({ code: 401, message: '用户名或密码错误' });
  }
  const token = signToken({ userId: user.id, username: user.username, role: user.role });
  return res.json({
    code: 0,
    data: {
      token,
      user: { id: user.id, username: user.username, name: user.name, role: user.role },
    },
  });
});

// 当前登录信息
router.get('/me', authRequired, (req: Request, res: Response) => {
  const user = db
    .prepare('SELECT id, username, name, role, phone FROM users WHERE id = ?')
    .get(req.user!.userId) as any;
  return res.json({ code: 0, data: user });
});

export default router;
