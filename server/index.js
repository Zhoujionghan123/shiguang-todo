import { assistant } from './ai.js';
import { teams } from "./teams.js";
import { upcoming, moveDates } from './recurrence.js';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createDatabasePool, transaction } from './db.js';
import { serverConfig, validateNetworkConfig } from './config.js';
import { createWechatLogin, createWechatNotifier } from './wechat.js';
import {
  HttpError, fail, bodyFields, text, emailAddress, passwordText, resourceId,
  groupInput, taskInput, publicUser, publicGroup, publicTask,
} from './validation.js';
import {
  requestToken, usesTokenTransport, appCors, hashToken, hashPassword, verifyPassword, issueSession,
  setSessionCookie, clearSessionCookie, createRequestGuard, ipRateLimit,
} from './security.js';

const DEFAULT_GROUPS = [
  ['工作事项', '#6b82c4'],
  ['个人生活', '#77a58b'],
  ['学习成长', '#c29965'],
];
const DIST_PATH = fileURLToPath(new URL('../dist/', import.meta.url));
const WECHAT_TICKET_LIFETIME_MS = 10 * 60 * 1000;
const TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const REMINDER_INTERVAL_MS = 30 * 1000;

// Every data change bumps the owner's revision so other devices know to reload.
async function bumpRevision(connection, userId) {
  await connection.execute(
    'INSERT INTO sync_revisions (user_id, revision) VALUES (?, 1) ON DUPLICATE KEY UPDATE revision = revision + 1', [userId],
  );
}

function utcOffset(value) {
  if (!Number.isInteger(value) || value < -840 || value > 840) fail('时区偏移无效');
  return value;
}

async function ownedGroup(connection, userId, id) {
  const [rows] = await connection.execute(
    'SELECT id, name, color FROM task_groups WHERE user_id = ? AND id = ? FOR UPDATE', [userId, id],
  );
  return rows[0];
}

async function checkTaskGroup(connection, userId, groupId) {
  if (groupId !== null && !await ownedGroup(connection, userId, groupId)) {
    fail('分组不存在或不属于当前用户');
  }
}

function sendSession(req, res, status, user, token) {
  if (usesTokenTransport(req)) return res.status(status).json({ user, token });
  setSessionCookie(res, token);
  res.status(status).json({ user });
}

function wechatCode(value) {
  const code = text(value, '微信登录凭证', 1, 128);
  if (!/^[A-Za-z0-9_-]+$/.test(code)) fail('微信登录凭证无效');
  return code;
}

async function consumeWechatTicket(connection, ticket) {
  if (ticket === undefined) return null;
  if (typeof ticket !== 'string' || !TICKET_PATTERN.test(ticket)) fail('微信授权无效，请重新点击微信登录');
  const ticketHash = hashToken(ticket);
  const [rows] = await connection.execute(
    'SELECT openid FROM wechat_tickets WHERE ticket_hash = ? AND expires_at > UTC_TIMESTAMP(3) FOR UPDATE', [ticketHash],
  );
  if (!rows[0]) fail('微信授权已过期，请重新点击微信登录');
  await connection.execute('DELETE FROM wechat_tickets WHERE ticket_hash = ?', [ticketHash]);
  return rows[0].openid;
}

async function bindWechat(connection, userId, openid) {
  if (openid === null) return;
  const [rows] = await connection.execute('SELECT user_id FROM wechat_identities WHERE openid = ? FOR UPDATE', [openid]);
  if (rows[0]?.user_id === userId) return;
  if (rows[0]) fail('该微信已绑定其他拾光账户，请先在原账户中解除绑定', 409);
  // The password was just verified, so the account may move to the WeChat it is signing in from.
  await connection.execute('DELETE FROM wechat_identities WHERE user_id = ?', [userId]);
  try {
    await connection.execute(
      'INSERT INTO wechat_identities (openid, user_id, created_at) VALUES (?, ?, UTC_TIMESTAMP(3))', [openid, userId],
    );
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') fail('该微信已绑定其他拾光账户，请先在原账户中解除绑定', 409);
    throw error;
  }
}

function createApp(pool, dummyPasswordHash, network, wechatLogin, wechatNotifier, ai) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', network.trustProxy);
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
    next();
  });
  app.use(createRequestGuard({ allowedHosts: network.allowedHosts }));
  app.use(appCors);
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // wx.request has no PATCH and only documents JSON bodies for POST, so token clients may tunnel.
    const override = req.get('x-http-method-override')?.toUpperCase();
    if (req.method === 'POST' && override !== undefined) {
      if (!usesTokenTransport(req) || !['PATCH', 'DELETE'].includes(override)) fail('不支持的请求方法覆盖');
      req.method = override;
    }
    next();
  });
  app.use(express.json({ limit: '64kb', strict: true }));
  app.use(cookieParser());

  async function sessionUser(req) {
    const token = requestToken(req);
    if (!token) return null;
    const tokenHash = hashToken(token);
    const [rows] = await pool.execute(
      `SELECT u.id, u.name, u.email FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP(3) LIMIT 1`, [tokenHash],
    );
    return rows[0] ? { user: publicUser(rows[0]), tokenHash } : null;
  }

  async function requireAuth(req, res, next) {
    req.auth = await sessionUser(req);
    if (!req.auth) {
      clearSessionCookie(res);
      fail('请先登录', 401);
    }
    next();
  }

  app.get('/api/health', (req, res) => res.json({ ok: true, service: 'shiguang-todo', apiVersion: 1 }));
  app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: req.auth.user }));

  app.post('/api/auth/register', ipRateLimit({ maximum: 10, windowMs: 60 * 60 * 1000 }), async (req, res) => {
    const body = bodyFields(req.body, ['name', 'email', 'password', 'wechatTicket']);
    const name = text(body.name, '昵称', 1, 80);
    const email = emailAddress(body.email);
    const password = passwordText(body.password);
    const passwordHash = await hashPassword(password);
    let registered;
    try {
      registered = await transaction(pool, async (connection) => {
        const [result] = await connection.execute(
          'INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3))',
          [name, email, passwordHash],
        );
        const user = { id: Number(result.insertId), name, email };
        for (const [groupName, color] of DEFAULT_GROUPS) {
          await connection.execute('INSERT INTO task_groups (user_id, name, color) VALUES (?, ?, ?)', [user.id, groupName, color]);
        }
        await bindWechat(connection, user.id, await consumeWechatTicket(connection, body.wechatTicket));
        const token = await issueSession(connection, user.id, requestToken(req));
        return { user, token };
      });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') fail('该邮箱已注册', 409);
      throw error;
    }
    sendSession(req, res, 201, registered.user, registered.token);
  });

  app.post('/api/auth/login', ipRateLimit({ maximum: 30, windowMs: 15 * 60 * 1000 }), async (req, res) => {
    const body = bodyFields(req.body, ['email', 'password', 'wechatTicket']);
    const email = emailAddress(body.email);
    const password = passwordText(body.password);
    const [rows] = await pool.execute('SELECT id, name, email, password_hash FROM users WHERE email = ? LIMIT 1', [email]);
    const account = rows[0];
    const matches = await verifyPassword(password, account?.password_hash || dummyPasswordHash);
    if (!account || !matches) fail('邮箱或密码不正确', 401);
    const user = publicUser(account);
    const token = await transaction(pool, async (connection) => {
      await bindWechat(connection, user.id, await consumeWechatTicket(connection, body.wechatTicket));
      return issueSession(connection, user.id, requestToken(req));
    });
    sendSession(req, res, 200, user, token);
  });

  app.post('/api/auth/wechat', ipRateLimit({ maximum: 30, windowMs: 15 * 60 * 1000 }), async (req, res) => {
    const body = bodyFields(req.body, ['code', 'bind']);
    if (body.bind !== undefined && body.bind !== true) fail('bind 只能为 true');
    if (!wechatLogin) fail('服务端尚未配置微信小程序登录', 503);
    const { openid } = await wechatLogin(wechatCode(body.code));
    const [rows] = await pool.execute(
      `SELECT u.id, u.name, u.email FROM wechat_identities w
       INNER JOIN users u ON u.id = w.user_id WHERE w.openid = ? LIMIT 1`, [openid],
    );
    // A bind request only asks for a ticket; it must never sign in whichever account owns this WeChat.
    if (rows[0] && body.bind) fail('该微信已绑定拾光账户，如需更换请先在原账户中解除绑定', 409);
    if (rows[0]) {
      const user = publicUser(rows[0]);
      const token = await transaction(pool, (connection) => issueSession(connection, user.id, requestToken(req)));
      return res.json({ user, token });
    }
    // An unbound openid only yields a short-lived ticket; binding still requires the account password.
    const ticket = randomBytes(32).toString('base64url');
    await pool.execute('DELETE FROM wechat_tickets WHERE expires_at <= UTC_TIMESTAMP(3)');
    await pool.execute(
      'INSERT INTO wechat_tickets (ticket_hash, openid, expires_at) VALUES (?, ?, ?)',
      [hashToken(ticket), openid, new Date(Date.now() + WECHAT_TICKET_LIFETIME_MS)],
    );
    res.json({ bindTicket: ticket, expiresIn: WECHAT_TICKET_LIFETIME_MS / 1000 });
  });

  app.get('/api/auth/wechat', requireAuth, async (req, res) => {
    const [rows] = await pool.execute('SELECT 1 FROM wechat_identities WHERE user_id = ? LIMIT 1', [req.auth.user.id]);
    res.json({ available: wechatLogin !== null, bound: rows.length > 0, reminderTemplateId: wechatLogin && wechatNotifier ? wechatNotifier.templateId : null });
  });

  app.delete('/api/auth/wechat', requireAuth, async (req, res) => {
    bodyFields(req.body, []);
    await pool.execute('DELETE FROM wechat_identities WHERE user_id = ?', [req.auth.user.id]);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout', async (req, res) => {
    bodyFields(req.body, []);
    const auth = await sessionUser(req);
    if (auth) {
      await pool.execute('DELETE FROM sessions WHERE user_id = ? AND token_hash = ?', [auth.user.id, auth.tokenHash]);
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.use(['/api/groups', '/api/tasks', '/api/sync'], requireAuth);
  app.use('/api/ai', requireAuth, ipRateLimit({ maximum: 60, windowMs: 60000 }));
  assistant(app, pool, bumpRevision, ai);
  app.use('/api/teams', requireAuth, ipRateLimit({ maximum: 120, windowMs: 60000 })); teams(app, pool);

  async function listGroups(userId) {
    const [rows] = await pool.execute('SELECT id, name, color FROM task_groups WHERE user_id = ? ORDER BY id', [userId]);
    return rows.map(publicGroup);
  }

  async function listTasks(userId) {
    const [rows] = await pool.execute('SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC, id DESC', [userId]);
    return rows.map(publicTask);
  }

  app.get('/api/sync', async (req, res) => {
    const [rows] = await pool.execute('SELECT revision FROM sync_revisions WHERE user_id = ?', [req.auth.user.id]);
    const revision = rows[0] ? Number(rows[0].revision) : 0;
    if (req.query.include === 'lists') {
      // Read revision first so concurrent writes are detected on the next poll.
      const [tasks, groups] = await Promise.all([listTasks(req.auth.user.id), listGroups(req.auth.user.id)]);
      return res.json({ revision, tasks, groups });
    }
    res.json({ revision });
  });

  app.get('/api/groups', async (req, res) => {
    res.json({ groups: await listGroups(req.auth.user.id) });
  });

  app.post('/api/groups', async (req, res) => {
    const input = groupInput(req.body);
    const id = await transaction(pool, async (connection) => {
      const [result] = await connection.execute(
        'INSERT INTO task_groups (user_id, name, color) VALUES (?, ?, ?)',
        [req.auth.user.id, input.name, input.color],
      );
      await bumpRevision(connection, req.auth.user.id);
      return Number(result.insertId);
    });
    res.status(201).json({ group: { id, ...input } });
  });

  app.patch('/api/groups/:id', async (req, res) => {
    const id = resourceId(req.params.id);
    const group = await transaction(pool, async (connection) => {
      const existing = await ownedGroup(connection, req.auth.user.id, id);
      if (!existing) fail('分组不存在', 404);
      const input = groupInput(req.body, existing);
      await connection.execute(
        'UPDATE task_groups SET name = ?, color = ? WHERE user_id = ? AND id = ?',
        [input.name, input.color, req.auth.user.id, id],
      );
      await bumpRevision(connection, req.auth.user.id);
      return { id, ...input };
    });
    res.json({ group });
  });

  app.delete('/api/groups/:id', async (req, res) => {
    const id = resourceId(req.params.id);
    await transaction(pool, async (connection) => {
      if (!await ownedGroup(connection, req.auth.user.id, id)) fail('分组不存在', 404);
      await connection.execute('UPDATE tasks SET group_id = NULL WHERE user_id = ? AND group_id = ?', [req.auth.user.id, id]);
      await connection.execute('DELETE FROM task_groups WHERE user_id = ? AND id = ?', [req.auth.user.id, id]);
      await bumpRevision(connection, req.auth.user.id);
    });
    res.json({ ok: true });
  });

  app.get('/api/tasks', async (req, res) => {
    res.json({ tasks: await listTasks(req.auth.user.id) });
  });

  app.post('/api/tasks', async (req, res) => {
    const input = taskInput(req.body);
    const requestId = req.get('Idempotency-Key');
    if (requestId !== undefined && !/^[A-Za-z0-9_-]{12,80}$/.test(requestId)) fail('提交编号无效');
    const digest = requestId && createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const task = await transaction(pool, async (connection) => {
      if (requestId) {
        // Serialize concurrent retries for this owner, including the first insert.
        await connection.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.auth.user.id]);
        const [prior] = await connection.execute(
          'SELECT t.*, s.payload_hash FROM task_submissions s JOIN tasks t ON t.id=s.task_id AND t.user_id=s.user_id WHERE s.user_id=? AND s.request_id=? FOR UPDATE',
          [req.auth.user.id, requestId],
        );
        if (prior.length) {
          if (prior[0].payload_hash !== digest) fail('提交编号已用于另一条待办', 409);
          return publicTask(prior[0]);
        }
      }
      await checkTaskGroup(connection, req.auth.user.id, input.groupId);
      const [result] = await connection.execute(
        `INSERT INTO tasks
         (user_id, title, notes, group_id, priority, important, start_date, due_date, remind_at, repeat_rule, completed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE, UTC_TIMESTAMP(3))`,
        [req.auth.user.id, input.title, input.notes, input.groupId, input.priority, input.important, input.startDate, input.dueDate, input.remindAt, JSON.stringify(input.repeatRule) ?? null],
      );
      if (requestId) await connection.execute(
        'INSERT INTO task_submissions (user_id, request_id, payload_hash, task_id) VALUES (?, ?, ?, ?)',
        [req.auth.user.id, requestId, digest, result.insertId],
      );
      await bumpRevision(connection, req.auth.user.id);
      const [rows] = await connection.execute('SELECT * FROM tasks WHERE user_id = ? AND id = ?', [req.auth.user.id, result.insertId]);
      return publicTask(rows[0]);
    });
    res.status(201).json({ task });
  });

  app.patch('/api/tasks/:id', async (req, res) => {
    const id = resourceId(req.params.id);
    const changes = {};
    const task = await transaction(pool, async (connection) => {
      const [rows] = await connection.execute('SELECT * FROM tasks WHERE user_id = ? AND id = ? FOR UPDATE', [req.auth.user.id, id]);
      if (!rows[0]) fail('任务不存在', 404);
      const existing = publicTask(rows[0]);
      // Validate the merged record so partial edits cannot invert an existing date range.
      const owner = req.auth.user.id;
      let patch = req.body;
      if (patch?.skipFrom !== undefined) {
        bodyFields(patch, ['skipFrom']);
        if (existing.completed || existing.dueDate !== patch.skipFrom) fail('待办已变化，请刷新', 409);
        const [next] = upcoming(existing.dueDate, existing.repeatRule, null, 1);
        if (!next) fail('暂无下一次可跳转');
        patch = moveDates(existing, next);
        await connection.execute('DELETE FROM wechat_reminders WHERE user_id=? AND task_id=?', [owner, id]);
      }
      const input = taskInput(patch, existing);
      await checkTaskGroup(connection, req.auth.user.id, input.groupId);
      if (!existing.completed && input.completed && input.repeatRule) {
        if (input.repeatRule.paused) fail('请先恢复重复或取消重复后再完成');
        const [due] = upcoming(input.dueDate, input.repeatRule, null, 1);
        if (due) {
          const next = taskInput(moveDates(input, due), input);
          const [created] = await connection.execute(
            `INSERT INTO tasks (user_id,title,notes,group_id,priority,important,start_date,due_date,remind_at,
              repeat_rule,repeat_parent,completed,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,FALSE,UTC_TIMESTAMP(3))`,
            [owner,next.title,next.notes,next.groupId,next.priority,next.important,next.startDate,next.dueDate,
              next.remindAt,JSON.stringify(next.repeatRule),id],
          );
          const [child] = await connection.execute('SELECT * FROM tasks WHERE id=?', [created.insertId]);
          changes.nextTask = publicTask(child[0]);
        }
      } else if (existing.completed && !input.completed) {
        const [children] = await connection.execute(
          'SELECT id, repeat_edited FROM tasks WHERE repeat_parent=? AND user_id=? FOR UPDATE', [id, owner]);
        if (children.length) {
          const child = children[0];
          const [subscriptions] = await connection.execute('SELECT task_id FROM wechat_reminders WHERE task_id=? FOR UPDATE', [child.id]);
          if (child.repeat_edited || subscriptions.length) fail('下一次待办已变更，无法撤销', 409);
          await connection.execute('DELETE FROM tasks WHERE id=? AND user_id=?', [child.id, owner]);
          changes.removedTaskId = Number(child.id);
        }
      }
      const completedAt = input.completed ? (rows[0].completed_at || new Date()) : null;
      await connection.execute(
        `UPDATE tasks SET title = ?, notes = ?, group_id = ?, priority = ?, important = ?,
         start_date = ?, due_date = ?, remind_at = ?, completed = ?, completed_at = ?, repeat_rule = ?, repeat_edited = TRUE WHERE user_id = ? AND id = ?`,
        [input.title, input.notes, input.groupId, input.priority, input.important,
          input.startDate, input.dueDate, input.remindAt, input.completed, completedAt, JSON.stringify(input.repeatRule) ?? null, req.auth.user.id, id],
      );
      await bumpRevision(connection, req.auth.user.id);
      const [updated] = await connection.execute('SELECT * FROM tasks WHERE user_id = ? AND id = ?', [req.auth.user.id, id]);
      return publicTask(updated[0]);
    });
    res.json({ task, ...changes });
  });

  app.delete('/api/tasks/:id', async (req, res) => {
    const id = resourceId(req.params.id);
    await transaction(pool, async (connection) => {
      const [result] = await connection.execute('DELETE FROM tasks WHERE user_id = ? AND id = ?', [req.auth.user.id, id]);
      if (result.affectedRows === 0) fail('任务不存在', 404);
      await bumpRevision(connection, req.auth.user.id);
    });
    res.json({ ok: true });
  });

  // Each WeChat subscription authorises exactly one message, so the mini program renews it whenever a reminder is set.
  app.get('/api/tasks/:id/wechat-reminder', async (req, res) => {
    const [rows] = await pool.execute(
      'SELECT r.task_id FROM tasks t LEFT JOIN wechat_reminders r ON t.id=r.task_id AND t.user_id=r.user_id WHERE t.user_id=? AND t.id=?',
      [req.auth.user.id, resourceId(req.params.id)],
    );
    if (!rows.length) fail('任务不存在', 404);
    res.json({ subscribed: rows[0].task_id !== null });
  });

  app.post('/api/tasks/:id/wechat-reminder', ipRateLimit({ maximum: 60, windowMs: 15 * 60 * 1000 }), async (req, res) => {
    const id = resourceId(req.params.id);
    const body = bodyFields(req.body, ['code', 'utcOffset']);
    const offset = utcOffset(body.utcOffset);
    const code = wechatCode(body.code);
    if (!wechatLogin || !wechatNotifier) fail('服务端尚未配置小程序订阅提醒', 503);
    const [rows] = await pool.execute('SELECT id FROM tasks WHERE user_id = ? AND id = ?', [req.auth.user.id, id]);
    if (!rows[0]) fail('任务不存在', 404);
    const { openid } = await wechatLogin(code);
    try {
      await pool.execute(
        `INSERT INTO wechat_reminders (task_id, user_id, openid, utc_offset) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE openid = ?, utc_offset = ?, revision = revision + 1`,
        [id, req.auth.user.id, openid, offset, openid, offset],
      );
    } catch (error) {
      // The task can be deleted from another device while WeChat is being called.
      if (error.code === 'ER_NO_REFERENCED_ROW_2') fail('任务不存在', 404);
      throw error;
    }
    res.json({ ok: true });
  });

  // Unknown API routes must never return the SPA, including when dist exists.
  app.use('/api', (req, res) => res.status(404).json({ message: '接口不存在' }));
  app.use(express.static(DIST_PATH, { dotfiles: 'deny' }));
  app.get(/.*/, (req, res, next) => {
    res.sendFile(resolve(DIST_PATH, 'index.html'), (error) => {
      if (!error) return;
      if (error.code === 'ENOENT') return res.status(404).json({ message: '前端尚未构建，请先执行构建命令' });
      next(error);
    });
  });
  app.use((req, res) => res.status(404).json({ message: '页面不存在' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof HttpError) return res.status(error.status).json({ message: error.message });
    if (error.type === 'entity.too.large') return res.status(413).json({ message: '请求内容过大' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'JSON 格式不正确' });
    if (error.type === 'charset.unsupported' || error.type === 'encoding.unsupported') {
      return res.status(415).json({ message: '不支持的请求编码' });
    }
    if (error instanceof URIError) return res.status(400).json({ message: '请求地址格式不正确' });
    if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) {
      return res.status(503).json({ message: '数据正在更新，请稍后重试' });
    }
    // SQL errors can contain bound values. Never log request bodies, cookies or raw errors.
    res.status(500).json({ message: '服务器暂时无法处理请求，请稍后重试' });
  });
  return app;
}

class StartupError extends Error {}

// Reminders more than an hour overdue (for example after downtime) are skipped instead of arriving late.
function createReminderSender(pool, notifier) {
  let running = null;
  async function run() {
    const connection = await pool.getConnection();
    let locked = false;
    const lockName = "CONCAT('shiguang-reminders:', LEFT(SHA2(DATABASE(), 256), 40))";
    try {
      const [locks] = await connection.query(`SELECT GET_LOCK(${lockName}, 0) AS acquired`);
      locked = locks[0].acquired === 1;
      if (!locked) return 0;
      const [candidates] = await connection.execute(
        `SELECT r.task_id FROM wechat_reminders r INNER JOIN tasks t ON t.id = r.task_id AND t.user_id = r.user_id
         WHERE t.completed = FALSE AND t.remind_at <= UTC_TIMESTAMP(3) AND t.remind_at > UTC_TIMESTAMP(3) - INTERVAL 1 HOUR
         ORDER BY t.remind_at, r.task_id LIMIT 100`,
      );
      let sent = 0;
      for (const candidate of candidates) {
        const [rows] = await connection.execute(
          `SELECT r.task_id, r.revision, r.openid, r.utc_offset, t.title, t.notes, t.remind_at
           FROM wechat_reminders r INNER JOIN tasks t ON t.id = r.task_id AND t.user_id = r.user_id
           WHERE r.task_id = ? AND t.completed = FALSE AND t.remind_at <= UTC_TIMESTAMP(3)
             AND t.remind_at > UTC_TIMESTAMP(3) - INTERVAL 1 HOUR`, [candidate.task_id],
        );
        const row = rows[0];
        if (!row) continue;
        const outcome = await notifier.send({
          openid: row.openid, title: row.title, notes: row.notes, remindAt: row.remind_at, utcOffset: row.utc_offset,
        });
        if (outcome === 'retry') continue;
        if (outcome === 'sent') sent += 1;
        await connection.execute('DELETE FROM wechat_reminders WHERE task_id = ? AND revision = ?', [row.task_id, row.revision]);
      }
      return sent;
    } finally {
      try {
        if (locked) await connection.query(`SELECT RELEASE_LOCK(${lockName})`);
      } catch (error) {
        connection.destroy();
        throw error;
      } finally {
        connection.release();
      }
    }
  }
  return () => {
    running ??= run().finally(() => { running = null; });
    return running;
  };
}

function readTLS(tls) {
  if (!tls) return null;
  try {
    return { cert: readFileSync(tls.certFile), key: readFileSync(tls.keyFile) };
  } catch {
    throw new StartupError('无法读取 TLS 证书或私钥，请检查 certFile、keyFile 路径与读取权限');
  }
}

async function listenServer(port, network, wechatLogin, wechatNotifier, ai) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('端口须为 0 至 65535 的整数');
  const credentials = readTLS(network.tls);
  const pool = await createDatabasePool();
  try {
    const dummyPasswordHash = await hashPassword(randomBytes(32).toString('hex'));
    const app = createApp(pool, dummyPasswordHash, network, wechatLogin, wechatNotifier, ai);
    const server = await new Promise((resolveServer, reject) => {
      const listener = credentials ? createHttpsServer(credentials, app) : app;
      const created = listener.listen(port, network.host);
      created.once('error', reject);
      created.once('listening', () => {
        created.removeListener('error', reject);
        resolveServer(created);
      });
    });
    const sendDueReminders = wechatLogin && wechatNotifier ? createReminderSender(pool, wechatNotifier) : async () => 0;
    if (wechatLogin && wechatNotifier) {
      // Tick failures (for example MySQL restarting) are retried on the next interval.
      const timer = setInterval(() => { sendDueReminders().catch(() => {}); }, REMINDER_INTERVAL_MS);
      timer.unref();
      server.once('close', () => clearInterval(timer));
    }
    return { server, pool, network, sendDueReminders };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

function networkOptions(overrides) {
  const base = serverConfig.network;
  try {
    return validateNetworkConfig({
      host: overrides.host ?? base.host,
      allowedHosts: overrides.allowedHosts ?? base.allowedHosts,
      trustProxy: overrides.trustProxy ?? base.trustProxy,
      tls: overrides.tls === undefined ? base.tls : overrides.tls,
    });
  } catch (error) {
    throw new StartupError(error.message);
  }
}

// Tests inject wechatLogin and wechatNotifier; null disables them regardless of configuration.
function wechatOption(wechatLogin) {
  return wechatLogin === undefined ? createWechatLogin(serverConfig.wechat) : wechatLogin;
}

function notifierOption(wechatNotifier) {
  return wechatNotifier === undefined ? createWechatNotifier(serverConfig.wechat) : wechatNotifier;
}

export async function startServer({ port = serverConfig.port, wechatLogin, wechatNotifier, ai, ...overrides } = {}) {
  return listenServer(port, networkOptions(overrides), wechatOption(wechatLogin), notifierOption(wechatNotifier), ai);
}

// Inside a container the published port mapping decides exposure, so always bind every interface.
export function startContainerServer({ port = serverConfig.port, wechatLogin, wechatNotifier, ...overrides } = {}) {
  const network = networkOptions({ ...overrides, host: '127.0.0.1' });
  return listenServer(port, { ...network, host: '0.0.0.0' }, wechatOption(wechatLogin), notifierOption(wechatNotifier));
}

function describeAddresses(server, network) {
  const scheme = network.tls ? 'https' : 'http';
  const port = server.address().port;
  const urlHost = host => (host.includes(':') ? `[${host}]` : host);
  const lines = [`拾光待办服务已启动：${scheme}://127.0.0.1:${port}（监听 ${urlHost(network.host)}:${port}）`];
  for (const host of network.allowedHosts) lines.push(`  远程客户端可连接：${scheme}://${urlHost(host)}:${port}`);
  if (!network.tls && network.allowedHosts.length) lines.push('  当前为 HTTP 明文传输，仅建议在可信局域网使用；公网请配置 HTTPS。');
  if (serverConfig.wechat) lines.push('  微信小程序登录已启用。');
  if (serverConfig.wechat?.reminder) lines.push('  小程序订阅提醒已启用。');
  return lines;
}

// Importing this module from Electron or tests never starts a listener.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const start = process.argv[2] === '--container' ? startContainerServer : startServer;
  start().then(({ server, pool, network }) => {
    for (const line of describeAddresses(server, network)) console.log(line);
    console.log('请保持此窗口开启，客户端关闭后服务仍会运行；按 Ctrl+C 停止服务。');
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      server.close(() => {
        pool.end().catch(() => { process.exitCode = 1; });
      });
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  }).catch(error => {
    console.error(error instanceof StartupError ? `后端启动失败：${error.message}` : '后端启动失败，请检查 MySQL 服务、数据库配置及端口占用。');
    process.exitCode = 1;
  });
}
