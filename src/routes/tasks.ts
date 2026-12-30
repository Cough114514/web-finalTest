import { Router, Request, Response } from 'express';
import { db } from '../db';
import { authRequired, requireAdmin, requireDriver } from '../middleware/auth';

const router = Router();
router.use(authRequired);

// 偏离阈值（米）。高德坐标系（GCJ-02）粗略按经纬度距离换算
// 超过此距离才算偏离路线，触发报警并将任务状态置为 deviating
const DEVIATE_THRESHOLD_M = 2000;

// 计算两点距离（Haversine，单位米）
function distanceM(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ========== 管理员：创建任务 ==========
router.post('/', requireAdmin, (req: Request, res: Response) => {
  const { bus_id, driver_id, route_id, start_time, end_time } = req.body || {};
  if (!bus_id || !driver_id || !route_id || !start_time || !end_time) {
    return res.status(400).json({ code: 400, message: '校车/司机/路线/起止时间必填' });
  }
  const info = db
    .prepare(
      `INSERT INTO tasks (bus_id, driver_id, route_id, start_time, end_time, status)
       VALUES (?,?,?,?,?,'pending')`
    )
    .run(bus_id, driver_id, route_id, start_time, end_time);
  res.json({ code: 0, data: { id: info.lastInsertRowid } });
});

// ========== 查询任务列表（司机只看自己） ==========
router.get('/', (req: Request, res: Response) => {
  let sql = `
    SELECT t.*, b.plate_no, u.name AS driver_name, r.name AS route_name
    FROM tasks t
    JOIN buses b ON b.id = t.bus_id
    JOIN drivers d ON d.id = t.driver_id
    JOIN users u ON u.id = d.user_id
    JOIN routes r ON r.id = t.route_id
  `;
  const params: any[] = [];
  if (req.user!.role === 'driver') {
    sql += ' WHERE t.driver_id = (SELECT id FROM drivers WHERE user_id = ?)';
    params.push(req.user!.userId);
  }
  sql += ' ORDER BY t.id DESC LIMIT 200';
  const rows = db.prepare(sql).all(...params);
  res.json({ code: 0, data: rows });
});

router.get('/:id', (req: Request, res: Response) => {
  const row = db
    .prepare(
      `SELECT t.*, b.plate_no, b.qr_code AS bus_qr_code, r.waypoints, r.name AS route_name
       FROM tasks t JOIN buses b ON b.id=t.bus_id JOIN routes r ON r.id=t.route_id
       WHERE t.id=?`
    )
    .get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '任务不存在' });
  res.json({ code: 0, data: row });
});

// ========== 司机：扫码认定任务 ==========
// body: { bus_qr: 'BUS:1' }
router.post('/accept', requireDriver, (req: Request, res: Response) => {
  const { bus_qr } = req.body || {};
  if (!bus_qr) return res.status(400).json({ code: 400, message: '缺少校车二维码' });

  const bus = db.prepare('SELECT * FROM buses WHERE qr_code = ?').get(bus_qr) as any;
  if (!bus) return res.status(404).json({ code: 404, message: '二维码无效' });

  const driver = db
    .prepare('SELECT id FROM drivers WHERE user_id = ?')
    .get(req.user!.userId) as any;
  if (!driver) return res.status(403).json({ code: 403, message: '非司机账号' });

  // 找该司机名下、该校车、pending 状态的任务
  const task = db
    .prepare(
      `SELECT * FROM tasks WHERE driver_id=? AND bus_id=? AND status='pending'
       ORDER BY id DESC LIMIT 1`
    )
    .get(driver.id, bus.id) as any;
  if (!task) return res.status(404).json({ code: 404, message: '未找到待认定任务' });

  db.prepare(`UPDATE tasks SET status='accepted', accepted_at=datetime('now','localtime')
              WHERE id=?`).run(task.id);
  db.prepare(`UPDATE buses SET status='on_route' WHERE id=?`).run(bus.id);
  db.prepare(`UPDATE drivers SET status='on_route' WHERE id=?`).run(driver.id);

  res.json({ code: 0, data: { task_id: task.id } });
});

// ========== 司机：上报定位（触发偏离检测） ==========
router.post('/:id/location', requireDriver, (req: Request, res: Response) => {
  const { lng, lat, speed } = req.body || {};
  if (lng == null || lat == null) {
    return res.status(400).json({ code: 400, message: 'lng/lat 必填' });
  }
  const task = db.prepare('SELECT * FROM tasks WHERE id=?').get(req.params.id) as any;
  if (!task) return res.status(404).json({ code: 404, message: '任务不存在' });
  if (task.status === 'finished') {
    return res.status(400).json({ code: 400, message: '任务已结束' });
  }

  db.prepare(
    'INSERT INTO task_locations (task_id, lng, lat, speed) VALUES (?,?,?,?)'
  ).run(task.id, lng, lat, speed || 0);

  // 偏离检测：取离路线最近点距离
  const route = db.prepare('SELECT waypoints FROM routes WHERE id=?').get(task.route_id) as any;
  const waypoints = JSON.parse(route.waypoints);
  let minDist = Infinity;
  for (const wp of waypoints) {
    const d = distanceM(Number(lng), Number(lat), wp.lng, wp.lat);
    if (d < minDist) minDist = d;
  }

  let alert = false;
  if (minDist > DEVIATE_THRESHOLD_M && task.status !== 'deviating') {
    db.prepare(
      `INSERT INTO task_alerts (task_id, lng, lat, message) VALUES (?,?,?,?)`
    ).run(task.id, lng, lat, `偏离路线 ${Math.round(minDist)} 米`);
    db.prepare(`UPDATE tasks SET status='deviating' WHERE id=?`).run(task.id);
    alert = true;
  }

  res.json({ code: 0, data: { distance_to_route_m: Math.round(minDist), alert } });
});

// ========== 司机：手写签名结束任务 ==========
router.post('/:id/finish', requireDriver, (req: Request, res: Response) => {
  const { signature } = req.body || {};
  if (!signature) return res.status(400).json({ code: 400, message: '缺少签名' });
  const task = db.prepare('SELECT * FROM tasks WHERE id=?').get(req.params.id) as any;
  if (!task) return res.status(404).json({ code: 404, message: '任务不存在' });

  db.prepare(
    `UPDATE tasks SET status='finished', signature=?, finished_at=datetime('now','localtime')
     WHERE id=?`
  ).run(signature, task.id);
  db.prepare(`UPDATE buses SET status='idle' WHERE id=?`).run(task.bus_id);
  db.prepare(`UPDATE drivers SET status='available' WHERE id=?`).run(task.driver_id);

  res.json({ code: 0 });
});

// ========== 管理员：删除任务 ==========
router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id=?').get(req.params.id) as any;
  if (!task) return res.status(404).json({ code: 404, message: '任务不存在' });
  if (task.status === 'accepted' || task.status === 'deviating') {
    return res.status(400).json({ code: 400, message: '任务进行中，无法删除，请先结束' });
  }
  // 清理关联数据
  db.prepare('DELETE FROM task_locations WHERE task_id=?').run(task.id);
  db.prepare('DELETE FROM task_alerts WHERE task_id=?').run(task.id);
  db.prepare('DELETE FROM tasks WHERE id=?').run(task.id);
  res.json({ code: 0 });
});

// ========== 管理员：手动认定任务（跳过扫码） ==========
router.post('/:id/accept-admin', requireAdmin, (req: Request, res: Response) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id=?').get(req.params.id) as any;
  if (!task) return res.status(404).json({ code: 404, message: '任务不存在' });
  if (task.status !== 'pending') {
    return res.status(400).json({ code: 400, message: `当前状态为 ${task.status}，仅 pending 可认定` });
  }
  db.prepare(`UPDATE tasks SET status='accepted', accepted_at=datetime('now','localtime')
              WHERE id=?`).run(task.id);
  db.prepare(`UPDATE buses SET status='on_route' WHERE id=?`).run(task.bus_id);
  db.prepare(`UPDATE drivers SET status='on_route' WHERE id=?`).run(task.driver_id);
  res.json({ code: 0 });
});

// ========== 管理员：查看任务实时定位轨迹 ==========
router.get('/:id/track', (req: Request, res: Response) => {
  const locations = db
    .prepare('SELECT lng, lat, speed, reported_at FROM task_locations WHERE task_id=? ORDER BY id ASC')
    .all(req.params.id);
  const alerts = db
    .prepare('SELECT * FROM task_alerts WHERE task_id=? ORDER BY id ASC')
    .all(req.params.id);
  res.json({ code: 0, data: { locations, alerts } });
});

export default router;
