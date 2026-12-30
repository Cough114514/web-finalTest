import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

// 经验 624705：用 fs.existsSync 判断 .env 是否存在，不依赖业务变量推断
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
} else {
  dotenv.config();
}

export const config = {
  port: Number(process.env.PORT || 3000),
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  dbPath: process.env.DB_PATH || './data/school-bus.db',
  deepseek: {
    apiKey: process.env.DEEPSEEK_API_KEY || '',
    baseUrl: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
    model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
  },
};

// 启动时只记录密钥是否存在，绝不回显内容
if (!config.deepseek.apiKey) {
  console.warn('[config] WARN: DEEPSEEK_API_KEY is empty, AI feature will fail');
}
