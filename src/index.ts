import express from 'express';
import cors from 'cors';
import { config } from './config';
import { initSchema } from './db';
import authRoutes from './routes/auth';
import busRoutes from './routes/buses';
import driverRoutes from './routes/drivers';
import routeRoutes from './routes/routes';
import taskRoutes from './routes/tasks';
import aiRoutes from './routes/ai';

// 初始化数据库
initSchema();

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' })); // 签名 base64 比较大

// 健康检查
app.get('/health', (_req, res) => res.json({ code: 0, data: 'ok' }));

// 路由挂载
app.use('/api/auth', authRoutes);
app.use('/api/buses', busRoutes);
app.use('/api/drivers', driverRoutes);
app.use('/api/routes', routeRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/ai', aiRoutes);

// 全局错误处理
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[error]', err);
  res.status(500).json({ code: 500, message: err.message || '服务器内部错误' });
});

app.listen(config.port, () => {
  console.log(`[server] school-bus-server running at http://localhost:${config.port}`);
});
