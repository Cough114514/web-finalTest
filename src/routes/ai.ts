import { Router, Request, Response } from 'express';
import axios from 'axios';
import { db } from '../db';
import { authRequired } from '../middleware/auth';
import { config } from '../config';

const router = Router();
router.use(authRequired);

// ========== 注册给大模型的"工具"（=数据库查询 API） ==========
interface ToolDef {
  name: string;
  description: string;
  parameters: any;
  handler: (args: any) => any[] | any;
}

const tools: ToolDef[] = [
  {
    name: 'list_my_tasks',
    description: '查询当前司机本人的校车接送任务列表',
    parameters: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['pending', 'accepted', 'deviating', 'finished'],
          description: '可选，按任务状态过滤',
        },
      },
    },
    handler: (args) => {
      // 由调用处注入 driverId
      return (handlerScope as any).listMyTasks(args.status);
    },
  },
  {
    name: 'get_task_detail',
    description: '查询某个任务的详细信息（校车/司机/路线/时间）',
    parameters: {
      type: 'object',
      properties: { task_id: { type: 'integer' } },
      required: ['task_id'],
    },
    handler: (args) =>
      db
        .prepare(
          `SELECT t.*, b.plate_no, r.name AS route_name, r.waypoints
           FROM tasks t JOIN buses b ON b.id=t.bus_id
           JOIN routes r ON r.id=t.route_id WHERE t.id=?`
        )
        .get(args.task_id),
  },
  {
    name: 'list_buses',
    description: '查询校车列表（车牌/状态）',
    parameters: { type: 'object', properties: {} },
    handler: () => db.prepare('SELECT id, plate_no, model, status FROM buses').all(),
  },
  {
    name: 'list_routes',
    description: '查询路线列表',
    parameters: { type: 'object', properties: {} },
    handler: () => db.prepare('SELECT id, name, distance_km, estimated_minutes FROM routes').all(),
  },
];

// 因为 tool handler 需要拿到 req.user，用闭包动态注入
const handlerScope: { listMyTasks: (status?: string) => any[] } = {
  listMyTasks: () => [],
};

// ========== 调用 DeepSeek chat completions（兼容 OpenAI 协议） ==========
async function callDeepSeek(messages: any[]) {
  const resp = await axios.post(
    `${config.deepseek.baseUrl}/chat/completions`,
    {
      model: config.deepseek.model,
      messages,
      tools: tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      })),
      tool_choice: 'auto',
      temperature: 0.3,
    },
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.deepseek.apiKey}`,
      },
      timeout: 30000,
    }
  );
  return resp.data;
}

// ========== 司机端：AI 智能查询 ==========
router.post('/chat', async (req: Request, res: Response) => {
  const { message } = req.body || {};
  if (!message) return res.status(400).json({ code: 400, message: 'message 必填' });

  // 注入"我是哪个司机"到 tool handler 作用域
  const driverRow = db
    .prepare('SELECT id FROM drivers WHERE user_id=?')
    .get(req.user!.userId) as any;
  handlerScope.listMyTasks = (status?: string) => {
    if (!driverRow) return [];
    if (status) {
      return db
        .prepare(
          `SELECT t.id, t.status, t.start_time, t.end_time, b.plate_no, r.name AS route_name
           FROM tasks t JOIN buses b ON b.id=t.bus_id JOIN routes r ON r.id=t.route_id
           WHERE t.driver_id=? AND t.status=? ORDER BY t.id DESC LIMIT 20`
        )
        .all(driverRow.id, status);
    }
    return db
      .prepare(
        `SELECT t.id, t.status, t.start_time, t.end_time, b.plate_no, r.name AS route_name
         FROM tasks t JOIN buses b ON b.id=t.bus_id JOIN routes r ON r.id=t.route_id
         WHERE t.driver_id=? ORDER BY t.id DESC LIMIT 20`
      )
      .all(driverRow.id);
  };

  const systemPrompt = `你是校车司机的智能助手。可以调用数据库工具帮司机查询任务、校车、路线。
回答要简短直接，用中文。当前用户账号：${req.user!.username}（角色：${req.user!.role}）。`;

  try {
    let messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: message },
    ];

    // 第一轮：让模型决定要不要调工具
    let data = await callDeepSeek(messages);
    const msg = data.choices?.[0]?.message;

    // 如果模型要求调工具，执行后把结果喂回去再问一次
    if (msg?.tool_calls?.length) {
      const toolResults: any[] = [];
      for (const call of msg.tool_calls) {
        const fnName = call.function.name;
        const args = JSON.parse(call.function.arguments || '{}');
        const tool = tools.find((t) => t.name === fnName);
        const result = tool ? tool.handler(args) : { error: 'unknown tool' };
        toolResults.push({
          tool_call_id: call.id,
          role: 'tool',
          name: fnName,
          content: JSON.stringify(result),
        });
      }
      messages = [...messages, msg, ...toolResults];
      data = await callDeepSeek(messages);
    }

    const answer = data.choices?.[0]?.message?.content || '（无回复）';
    res.json({ code: 0, data: { answer } });
  } catch (e: any) {
    // 经验 624705：错误不回显密钥，只暴露非敏感信息
    const status = e.response?.status;
    const detail = e.response?.data?.error?.message || e.message;
    console.error('[ai] DeepSeek error:', status, detail);
    res.status(500).json({
      code: 500,
      message: `AI 服务调用失败: ${detail}`,
    });
  }
});

export default router;
