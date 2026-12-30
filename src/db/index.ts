import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { config } from '../config';

// 确保 data 目录存在
const dbDir = path.dirname(path.resolve(config.dbPath));
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new Database(path.resolve(config.dbPath));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initSchema() {
  db.exec(`
    -- 操作员（管理员 + 司机都登记在这）
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin','driver')),
      phone TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    -- 校车
    CREATE TABLE IF NOT EXISTS buses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plate_no TEXT NOT NULL UNIQUE,
      model TEXT,
      capacity INTEGER DEFAULT 30,
      qr_code TEXT,           -- 二维码内容（一般是校车ID或plate_no）
      status TEXT DEFAULT 'idle' CHECK(status IN ('idle','on_route','maintenance')),
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    -- 司机（关联 users）
    CREATE TABLE IF NOT EXISTS drivers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      license_no TEXT NOT NULL UNIQUE,
      phone TEXT,
      status TEXT DEFAULT 'available' CHECK(status IN ('available','on_route','off')),
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    -- 路线（高德坐标 lng,lat）
    CREATE TABLE IF NOT EXISTS routes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      -- 途经点 JSON: [{"lng":116.397,"lat":39.908},{"lng":116.40,"lat":39.91}]
      waypoints TEXT NOT NULL,
      distance_km REAL,
      estimated_minutes INTEGER,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    -- 接送任务
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bus_id INTEGER NOT NULL REFERENCES buses(id),
      driver_id INTEGER NOT NULL REFERENCES drivers(id),
      route_id INTEGER NOT NULL REFERENCES routes(id),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      -- pending(待认定) -> accepted(已认定进行中) -> deviating(偏离报警) -> finished(已签名结束)
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','deviating','finished')),
      signature TEXT,          -- 手写签名 base64
      accepted_at TEXT,
      finished_at TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    -- 任务定位上报（司机端实时位置）
    CREATE TABLE IF NOT EXISTS task_locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      lng REAL NOT NULL,
      lat REAL NOT NULL,
      speed REAL,
      reported_at TEXT DEFAULT (datetime('now','localtime'))
    );

    -- 偏离报警记录
    CREATE TABLE IF NOT EXISTS task_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      lng REAL NOT NULL,
      lat REAL NOT NULL,
      message TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
  `);

  seedAdmin();
}

function seedAdmin() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
  if (count.c > 0) return;
  const insert = db.prepare(
    `INSERT INTO users (username, password, name, role, phone)
     VALUES (@username, @password, @name, @role, @phone)`
  );
  insert.run({ username: 'admin', password: 'admin123', name: '系统管理员', role: 'admin', phone: '13800000000' });
  insert.run({ username: 'driver1', password: 'driver123', name: '张师傅', role: 'driver', phone: '13900000001' });
  insert.run({ username: 'driver2', password: 'driver123', name: '李师傅', role: 'driver', phone: '13900000002' });

  db.prepare(
    `INSERT INTO drivers (user_id, license_no, phone)
     VALUES ((SELECT id FROM users WHERE username='driver1'), 'A1-001', '13900000001')`
  ).run();
  db.prepare(
    `INSERT INTO drivers (user_id, license_no, phone)
     VALUES ((SELECT id FROM users WHERE username='driver2'), 'A1-002', '13900000002')`
  ).run();

  db.prepare(`INSERT INTO buses (plate_no, model, capacity, qr_code) VALUES ('京A12345','宇通ZK6120',45,'BUS:1')`).run();
  db.prepare(`INSERT INTO buses (plate_no, model, capacity, qr_code) VALUES ('京B67890','金龙XMQ6110',40,'BUS:2')`).run();

  db.prepare(`
    INSERT INTO routes (name, waypoints, distance_km, estimated_minutes)
    VALUES ('实验小学-科技园线',
      '[{"lng":116.397,"lat":39.908},{"lng":116.405,"lat":39.910},{"lng":116.415,"lat":39.915}]',
      8.5, 25)
  `).run();
}
