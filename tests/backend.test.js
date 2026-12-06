import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { startServer } from '../server/index.js';
import { transaction, DATABASE_NAME } from '../server/db.js';
import { hashToken, verifyPassword, SESSION_COOKIE, SESSION_LIFETIME_MS } from '../server/security.js';
import { taskInput, emailAddress, passwordText, resourceId } from '../server/validation.js';

function makeClient(base) {
  let cookie = '';
  return {
    getCookie: () => cookie,
    async request(method, path, body, expectedStatus = 200, extraHeaders = {}, rawBody) {
      const mutation = ['POST', 'PATCH', 'DELETE'].includes(method);
      const headers = {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(mutation ? { 'Content-Type': 'application/json', Origin: base } : {}),
        ...extraHeaders,
      };
      for (const [key, value] of Object.entries(headers)) if (value === null) delete headers[key];
      const response = await fetch(`${base}${path}`, {
        method,
        headers,
        body: rawBody === undefined ? (body === undefined ? undefined : JSON.stringify(body)) : rawBody,
        signal: AbortSignal.timeout(15000),
      });
      const setCookie = response.headers.getSetCookie().find((value) => value.startsWith(`${SESSION_COOKIE}=`));
      if (setCookie) cookie = setCookie.split(';', 1)[0];
      assert.equal(response.status, expectedStatus, `${method} ${path} 状态码应为 ${expectedStatus}`);
      assert.ok(response.headers.get('content-type')?.includes('application/json'), '接口必须返回 JSON');
      const result = await response.json();
      if (expectedStatus >= 400) {
        assert.deepEqual(Object.keys(result), ['message']);
        assert.ok(typeof result.message === 'string' && /[\u4e00-\u9fff]/.test(result.message));
      }
      return { body: result, headers: response.headers, setCookie };
    },
  };
}

test('输入边界：真实日期、完整密码、严格类型与局部日期合并', () => {
  const base = taskInput({ title: ' 测试 ', startDate: '2028-02-29', dueDate: '2028-03-01' });
  assert.equal(base.title, '测试');
  assert.equal(base.priority, 'medium');
  assert.equal(base.important, false);
  assert.equal(base.notes, '');
  assert.equal(base.groupId, null);
  assert.equal(emailAddress(' Person@Example.COM '), 'person@example.com');
  assert.equal(passwordText('密'.repeat(128)).length, 128);
  assert.throws(() => passwordText('密'.repeat(129)));
  assert.throws(() => passwordText('1234567'));
  assert.equal(taskInput({ title: '字'.repeat(200), notes: '字'.repeat(5000) }).notes.length, 5000);
  for (const date of ['2027-02-29', '2028-02-30', '2028-04-31', '2028-00-10', '2028-13-01', '0000-01-01', '0999-01-01', '2028-1-01', '2028-01-01T00:00:00Z', 20280101, '']) {
    assert.throws(() => taskInput({ title: '测试', dueDate: date }));
  }
  for (const email of ['a@b', 'a@@example.com', '.a@example.com', 'a..b@example.com', 'a@-example.com', 'a@example..com', 'a b@example.com', `${'a'.repeat(65)}@example.com`]) {
    assert.throws(() => emailAddress(email));
  }
  for (const id of ['0', '-1', '1.2', '01', '1e2', '4294967296', "1 OR 1=1"]) assert.throws(() => resourceId(id));
  for (const patch of [{ dueDate: '2028-02-28' }, { startDate: '2028-03-02' }, { completed: 1 }, { important: 'true' }, { groupId: '1' }, { priority: 'urgent' }, {}]) {
    assert.throws(() => taskInput(patch, base));
  }
  assert.equal(taskInput({ startDate: null }, base).startDate, null);
});

test('后端 MySQL 集成与用户隔离', { timeout: 120000 }, async (t) => {
  const suffix = randomUUID();
  const emails = [`backend-a-${suffix}@example.com`, `backend-b-${suffix}@example.com`];
  // The differing tail must matter even beyond bcrypt's native 72-byte input limit.
  const password = `${'p'.repeat(100)}甲`;
  const { server, pool } = await startServer({ port: 0 });
  const base = `http://127.0.0.1:${server.address().port}`;
  const anonymous = makeClient(base);
  const first = makeClient(base);
  const second = makeClient(base);
  let firstUser;
  let secondUser;
  let firstGroups;
  let taskId;
  let secondTaskId;
  let customGroupId;

  t.after(async () => {
    try {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      // Only these two UUID-qualified test accounts and their own rows may be removed.
      await transaction(pool, async (connection) => {
        const [users] = await connection.execute('SELECT id FROM users WHERE email IN (?, ?)', emails);
        for (const user of users) {
          await connection.execute('DELETE FROM sessions WHERE user_id = ?', [user.id]);
          await connection.execute('DELETE FROM tasks WHERE user_id = ?', [user.id]);
          await connection.execute('DELETE FROM task_groups WHERE user_id = ?', [user.id]);
          await connection.execute('DELETE FROM users WHERE id = ? AND email IN (?, ?)', [user.id, ...emails]);
        }
      });
    } finally {
      await pool.end();
    }
  });

  await t.test('随机端口仅监听本机，数据库名称来自维护配置，未登录拒绝访问', async () => {
    assert.equal(server.address().address, '127.0.0.1');
    const [[database]] = await pool.query('SELECT DATABASE() AS name');
    assert.equal(database.name, DATABASE_NAME);
    assert.deepEqual((await anonymous.request('GET', '/api/health')).body, { ok: true, service: 'shiguang-todo', apiVersion: 1 });
    await anonymous.request('GET', '/api/auth/me', undefined, 401);
    await anonymous.request('GET', '/api/tasks', undefined, 401);
    await anonymous.request('GET', '/api/groups', undefined, 401);
    await anonymous.request('POST', '/api/tasks', { title: '未授权' }, 401);
    await anonymous.request('PATCH', '/api/tasks/1', { title: '未授权' }, 401);
    await anonymous.request('DELETE', '/api/tasks/1', undefined, 401);
    await anonymous.request('GET', '/api/not-found', undefined, 404);
    await anonymous.request('GET', '/API/not-found', undefined, 404);
    await assert.rejects(startServer({ port: 0, host: '0.0.0.0' }), /allowedHosts/);
    await assert.rejects(startServer({ port: -1 }), /端口/);
  });

  await t.test('注册返回安全用户信息、默认分组、bcrypt 密码与七天哈希会话', async () => {
    const response = await first.request('POST', '/api/auth/register', {
      name: ' 测试用户甲 ', email: emails[0].toUpperCase(), password,
    }, 201);
    firstUser = response.body.user;
    assert.deepEqual(Object.keys(response.body), ['user']);
    assert.deepEqual(Object.keys(firstUser).sort(), ['email', 'id', 'name']);
    assert.equal(typeof firstUser.id, 'number');
    assert.equal(firstUser.name, '测试用户甲');
    assert.equal(firstUser.email, emails[0]);
    assert.ok(response.setCookie?.includes('HttpOnly'));
    assert.ok(response.setCookie?.includes('SameSite=Strict'));
    assert.ok(response.setCookie?.includes('Max-Age=604800'));
    assert.ok(!response.setCookie?.includes('Secure'));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await first.request('GET', '/api/auth/me')).body, { user: firstUser });
    firstGroups = (await first.request('GET', '/api/groups')).body.groups;
    assert.deepEqual(firstGroups.map(({ name, color }) => ({ name, color })), [
      { name: '工作事项', color: '#6b82c4' },
      { name: '个人生活', color: '#77a58b' },
      { name: '学习成长', color: '#c29965' },
    ]);
    assert.ok(firstGroups.every((group) => typeof group.id === 'number'));
    assert.deepEqual((await first.request('GET', '/api/tasks')).body, { tasks: [] });
    const [[account]] = await pool.execute('SELECT password_hash FROM users WHERE id = ?', [firstUser.id]);
    assert.ok(/^\$2[aby]\$12\$/.test(account.password_hash), '密码必须使用 bcrypt');
    assert.ok(account.password_hash !== password, '不得储存明文密码');
    assert.ok(await verifyPassword(password, account.password_hash));
    assert.ok(!await verifyPassword(`${'p'.repeat(100)}乙`, account.password_hash), '长密码不得截断');
    const [[session]] = await pool.execute('SELECT token_hash, expires_at FROM sessions WHERE user_id = ?', [firstUser.id]);
    const rawToken = first.getCookie().slice(`${SESSION_COOKIE}=`.length);
    assert.ok(/^[A-Za-z0-9_-]{43}$/.test(rawToken));
    assert.ok(session.token_hash === hashToken(rawToken), '数据库只存令牌的 SHA-256 哈希');
    assert.ok(session.token_hash !== rawToken);
    assert.ok(Math.abs(session.expires_at.getTime() - Date.now() - SESSION_LIFETIME_MS) < 60000);
  });

  await t.test('重复邮箱 409，注册输入错误不写入', async () => {
    await anonymous.request('POST', '/api/auth/register', { name: '重复', email: emails[0], password }, 409);
    for (const input of [
      { name: '', email: emails[1], password },
      { name: '无效邮箱', email: 'not-an-email', password },
      { name: '短密码', email: emails[1], password: '1234567' },
      { name: '长密码', email: emails[1], password: 'p'.repeat(129) },
    ]) await anonymous.request('POST', '/api/auth/register', input, 400);
    const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM users WHERE email = ?', [emails[1]]);
    assert.equal(count.total, 0);
  });

  await t.test('错误密码、未知账号拒绝，登录轮换会话且旧会话失效', async () => {
    await anonymous.request('POST', '/api/auth/login', { email: emails[0], password: `${'p'.repeat(100)}乙` }, 401);
    await anonymous.request('POST', '/api/auth/login', { email: emails[1], password }, 401);
    const oldCookie = first.getCookie();
    assert.deepEqual((await first.request('POST', '/api/auth/login', { email: emails[0], password })).body, { user: firstUser });
    assert.ok(first.getCookie() !== oldCookie, '成功登录应轮换令牌');
    await anonymous.request('GET', '/api/auth/me', undefined, 401, { Cookie: oldCookie });
  });

  await t.test('Origin 与 JSON 防护：允许同源及两个 Vite 来源', async () => {
    const payload = { title: '安全测试' };
    for (const origin of ['https://example.com', 'null', 'http://localhost:5174', 'http://127.0.0.1:5173.evil.test', 'http://localhost:5173/', `${base}/path`]) {
      await first.request('POST', '/api/tasks', payload, 403, { Origin: origin });
    }
    for (const contentType of [null, 'text/plain', 'application/x-www-form-urlencoded']) {
      await first.request('POST', '/api/tasks', payload, 415, { 'Content-Type': contentType });
    }
    await first.request('POST', '/api/tasks', undefined, 400, {}, '{');
    await first.request('POST', '/api/tasks', [], 400);
    await first.request('POST', '/api/tasks', { title: '超大请求', notes: 'x'.repeat(70000) }, 413);
    // Native fetch normalizes Host; use node:http to actually send a rebinding host.
    const badHostStatus = await new Promise((resolve, reject) => {
      const request = httpRequest(`${base}/api/health`, { headers: { Host: 'evil.example' } }, (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
        response.on('error', reject);
      });
      request.on('error', reject);
      request.end();
    });
    assert.equal(badHostStatus, 403);
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173', null]) {
      const { body } = await first.request('POST', '/api/tasks', payload, 201, { Origin: origin });
      await first.request('PATCH', `/api/tasks/${body.task.id}`, { notes: '来源校验' }, 200, { Origin: origin });
      await first.request('DELETE', `/api/tasks/${body.task.id}`, undefined, 200, { Origin: origin });
    }
  });

  await t.test('任务创建、列表、字段类型与 DATE 不发生时区偏移', async () => {
    const minimal = (await first.request('POST', '/api/tasks', { title: ' 最简任务 ' }, 201)).body.task;
    assert.equal(minimal.title, '最简任务');
    assert.equal(minimal.notes, '');
    assert.equal(minimal.groupId, null);
    assert.equal(minimal.priority, 'medium');
    assert.equal(minimal.important, false);
    assert.equal(minimal.completed, false);
    assert.equal(minimal.startDate, null);
    assert.equal(minimal.dueDate, null);
    assert.equal(minimal.completedAt, null);
    await first.request('DELETE', `/api/tasks/${minimal.id}`);
    const { body } = await first.request('POST', '/api/tasks', {
      title: '原始任务', notes: "保留引号 ' 与换行\n第二行", groupId: firstGroups[0].id,
      priority: 'high', important: true, startDate: '2028-02-29', dueDate: '2028-03-02',
    }, 201);
    const task = body.task;
    taskId = task.id;
    assert.deepEqual(Object.keys(task).sort(), ['completed', 'completedAt', 'createdAt', 'dueDate', 'groupId', 'id', 'important', 'notes', 'priority', 'remindAt', 'startDate', 'title']);
    assert.equal(typeof task.id, 'number');
    assert.equal(task.groupId, firstGroups[0].id);
    assert.equal(task.startDate, '2028-02-29');
    assert.equal(task.dueDate, '2028-03-02');
    assert.equal(task.important, true);
    assert.equal(task.completed, false);
    assert.ok(task.createdAt.endsWith('Z') && Number.isFinite(Date.parse(task.createdAt)));
    assert.ok(Math.abs(Date.parse(task.createdAt) - Date.now()) < 60000);
    const [[stored]] = await pool.execute('SELECT start_date, due_date FROM tasks WHERE user_id = ? AND id = ?', [firstUser.id, taskId]);
    assert.equal(stored.start_date, '2028-02-29');
    assert.equal(stored.due_date, '2028-03-02');
    assert.deepEqual((await first.request('GET', '/api/tasks')).body, { tasks: [task] });
  });

  await t.test('任务参数边界与部分更新合并验证', async () => {
    for (const payload of [
      {}, { title: ' ' }, { title: 'x'.repeat(201) }, { title: '备注过长', notes: 'x'.repeat(5001) },
      { title: '日期错误', dueDate: '2027-02-29' }, { title: '日期倒序', startDate: '2028-03-02', dueDate: '2028-03-01' },
      { title: '优先级错误', priority: 'urgent' }, { title: '布尔错误', important: 'true' },
      { title: '组类型错误', groupId: String(firstGroups[0].id) }, { title: '组不存在', groupId: 4294967295 },
      { title: '创建时不能完成', completed: true }, { title: '不可写所有者', user_id: firstUser.id },
    ]) await first.request('POST', '/api/tasks', payload, 400);
    for (const payload of [
      { dueDate: '2028-02-28' }, { startDate: '2028-03-03' }, {}, { completed: 1 }, { title: null }, { id: taskId },
    ]) await first.request('PATCH', `/api/tasks/${taskId}`, payload, 400);
    await first.request('PATCH', '/api/tasks/1e2', { title: '非法编号' }, 400);
    await first.request('DELETE', '/api/tasks/4294967296', undefined, 400);
    await first.request('PATCH', `/api/tasks/${taskId}`, { title: '跨站修改' }, 403, { Origin: 'https://example.com' });
    await first.request('DELETE', `/api/tasks/${taskId}`, undefined, 415, { 'Content-Type': null });
    const unchanged = (await first.request('GET', '/api/tasks')).body.tasks.find((task) => task.id === taskId);
    assert.equal(unchanged.title, '原始任务');
    assert.equal(unchanged.startDate, '2028-02-29');
    assert.equal(unchanged.dueDate, '2028-03-02');
    const updated = (await first.request('PATCH', `/api/tasks/${taskId}`, { title: '已修改', notes: '', priority: 'low', important: false })).body.task;
    assert.equal(updated.title, '已修改');
    assert.equal(updated.priority, 'low');
    assert.equal(updated.important, false);
    assert.equal(updated.startDate, '2028-02-29');
    assert.equal(updated.groupId, firstGroups[0].id);
  });

  await t.test('完成时间幂等，重新打开清空完成时间，日期可清空', async () => {
    const completed = (await first.request('PATCH', `/api/tasks/${taskId}`, { completed: true })).body.task;
    assert.equal(completed.completed, true);
    assert.ok(completed.completedAt?.endsWith('Z'));
    const repeated = (await first.request('PATCH', `/api/tasks/${taskId}`, { completed: true, notes: '完成后编辑' })).body.task;
    assert.equal(repeated.completedAt, completed.completedAt);
    const reopened = (await first.request('PATCH', `/api/tasks/${taskId}`, { completed: false, startDate: null, dueDate: null })).body.task;
    assert.equal(reopened.completed, false);
    assert.equal(reopened.completedAt, null);
    assert.equal(reopened.startDate, null);
    assert.equal(reopened.dueDate, null);
  });

  await t.test('第二用户不能读取、修改或删除他人任务与分组，也不能写他人 groupId', async () => {
    secondUser = (await second.request('POST', '/api/auth/register', { name: '测试用户乙', email: emails[1], password }, 201)).body.user;
    assert.notEqual(secondUser.id, firstUser.id);
    assert.deepEqual((await second.request('GET', '/api/tasks')).body, { tasks: [] });
    const groups = (await second.request('GET', '/api/groups')).body.groups;
    assert.equal(groups.length, 3);
    assert.ok(groups.every((group) => !firstGroups.some((firstGroup) => firstGroup.id === group.id)));
    await second.request('PATCH', `/api/tasks/${taskId}`, { title: '越权修改' }, 404);
    await second.request('DELETE', `/api/tasks/${taskId}`, undefined, 404);
    await second.request('PATCH', `/api/groups/${firstGroups[0].id}`, { name: '越权分组' }, 404);
    await second.request('DELETE', `/api/groups/${firstGroups[0].id}`, undefined, 404);
    await second.request('POST', '/api/tasks', { title: '越权关联', groupId: firstGroups[0].id }, 400);
    secondTaskId = (await second.request('POST', '/api/tasks', { title: '乙的任务', groupId: groups[0].id }, 201)).body.task.id;
    await second.request('PATCH', `/api/tasks/${secondTaskId}`, { groupId: firstGroups[0].id }, 400);
    await first.request('POST', '/api/tasks', { title: '反向越权', groupId: groups[0].id }, 400);
    await first.request('PATCH', `/api/tasks/${secondTaskId}`, { completed: true }, 404);
    await first.request('DELETE', `/api/tasks/${secondTaskId}`, undefined, 404);
    const ownTasks = (await first.request('GET', '/api/tasks')).body.tasks;
    assert.equal(ownTasks.length, 1);
    assert.equal(ownTasks[0].id, taskId);
    assert.equal(ownTasks[0].title, '已修改');
    assert.equal((await second.request('GET', '/api/tasks')).body.tasks[0].groupId, groups[0].id);
  });

  await t.test('分组 CRUD 校验，删除只清空本用户任务的 groupId', async () => {
    for (const payload of [{ name: '', color: '#123456' }, { name: 'x'.repeat(51), color: '#123456' }, { name: '组', color: 'red' }, { name: '组', color: '#fff' }]) {
      await first.request('POST', '/api/groups', payload, 400);
    }
    const group = (await first.request('POST', '/api/groups', { name: ' 自建组 ', color: '#AbC123' }, 201)).body.group;
    customGroupId = group.id;
    assert.equal(group.name, '自建组');
    assert.equal(group.color, '#abc123');
    assert.deepEqual((await first.request('PATCH', `/api/groups/${group.id}`, { name: '已修改组' })).body.group, { ...group, name: '已修改组' });
    assert.equal((await first.request('PATCH', `/api/groups/${group.id}`, { color: '#112233' })).body.group.color, '#112233');
    await first.request('PATCH', `/api/groups/${group.id}`, {}, 400);
    await first.request('PATCH', `/api/tasks/${taskId}`, { groupId: customGroupId });
    assert.deepEqual((await first.request('DELETE', `/api/groups/${customGroupId}`)).body, { ok: true });
    const tasks = (await first.request('GET', '/api/tasks')).body.tasks;
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].id, taskId);
    assert.equal(tasks[0].groupId, null);
    assert.equal(tasks[0].title, '已修改');
    const secondTasks = (await second.request('GET', '/api/tasks')).body.tasks;
    assert.equal(secondTasks.length, 1);
    assert.equal(secondTasks[0].id, secondTaskId);
    assert.notEqual(secondTasks[0].groupId, null);
    await first.request('DELETE', `/api/groups/${customGroupId}`, undefined, 404);
    await first.request('PATCH', `/api/tasks/${taskId}`, { groupId: customGroupId }, 400);
  });

  await t.test('任务删除与不存在资源返回 404', async () => {
    assert.deepEqual((await first.request('DELETE', `/api/tasks/${taskId}`)).body, { ok: true });
    assert.deepEqual((await first.request('GET', '/api/tasks')).body, { tasks: [] });
    await first.request('DELETE', `/api/tasks/${taskId}`, undefined, 404);
    await first.request('PATCH', `/api/tasks/${taskId}`, { title: '已删除' }, 404);
  });

  await t.test('过期会话拒绝，登出删除会话并清除 cookie', async () => {
    const expiredCookie = second.getCookie();
    await pool.execute('UPDATE sessions SET expires_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE user_id = ?', [secondUser.id]);
    await second.request('GET', '/api/auth/me', undefined, 401);
    await anonymous.request('GET', '/api/tasks', undefined, 401, { Cookie: expiredCookie });
    await second.request('POST', '/api/auth/login', { email: emails[1], password });
    const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM sessions WHERE user_id = ?', [secondUser.id]);
    assert.equal(count.total, 1);
    const oldCookie = first.getCookie();
    const logout = await first.request('POST', '/api/auth/logout', {});
    assert.deepEqual(logout.body, { ok: true });
    assert.ok(logout.setCookie?.startsWith(`${SESSION_COOKIE}=;`));
    assert.ok(logout.setCookie?.includes('Expires=Thu, 01 Jan 1970'));
    await first.request('GET', '/api/auth/me', undefined, 401);
    await anonymous.request('GET', '/api/auth/me', undefined, 401, { Cookie: oldCookie });
    const [[remaining]] = await pool.execute('SELECT COUNT(*) AS total FROM sessions WHERE user_id = ?', [firstUser.id]);
    assert.equal(remaining.total, 0);
    assert.deepEqual((await anonymous.request('POST', '/api/auth/logout', {})).body, { ok: true });
    await second.request('GET', '/api/auth/me');
  });

  await t.test('认证按真实 IP 限速，不能用伪造转发 IP 绕过', async () => {
    let limited = false;
    // Invalid input exercises the same limiter without repeatedly running bcrypt.
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const response = await fetch(`${base}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-Forwarded-For': `192.0.2.${attempt + 1}` },
        body: '{}', signal: AbortSignal.timeout(15000),
      });
      const result = await response.json();
      if (response.status === 429) {
        assert.ok(Number(response.headers.get('retry-after')) > 0);
        assert.deepEqual(Object.keys(result), ['message']);
        limited = true;
        break;
      }
      assert.equal(response.status, 400);
    }
    assert.ok(limited, '登录接口须按 IP 限速');
    // The limiter must not affect existing authenticated sessions or health checks.
    await second.request('GET', '/api/auth/me');
    await anonymous.request('GET', '/api/health');
  });
});
