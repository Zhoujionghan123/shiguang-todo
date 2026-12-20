import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer } from '../server/index.js';
import { createWechatNotifier, reminderTime } from '../server/wechat.js';
import { validateWechatConfig } from '../server/config.js';

const PASSWORD = 'sync-password-123';

async function withServer(options, run) {
  const service = await startServer({ port: 0, ...options });
  const base = `http://127.0.0.1:${service.server.address().port}`;
  const emails = [];
  const call = async (method, path, { body, token, status = 200 } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Shiguang-Auth': 'token', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, status, `${method} ${path} 状态码应为 ${status}`);
    return response.json();
  };
  const account = async () => {
    const email = `sync-${randomUUID()}@example.com`;
    emails.push(email);
    return (await call('POST', '/api/auth/register', { body: { name: '同步', email, password: PASSWORD }, status: 201 })).token;
  };
  try {
    await run({ call, account, service });
  } finally {
    await new Promise(resolve => service.server.close(resolve));
    try { if (emails.length) await service.pool.query('DELETE FROM users WHERE email IN (?)', [emails]); } finally { await service.pool.end(); }
  }
}

test('多端同步：每次任务与分组变更递增修订号，各账户互不影响', { timeout: 60000 }, async () => {
  await withServer({ wechatLogin: null }, async ({ call, account }) => {
    const token = await account();
    const other = await account();
    const revision = async (who = token) => (await call('GET', '/api/sync', { token: who })).revision;
    await call('GET', '/api/sync', { status: 401 });
    const start = await revision();

    const { task } = await call('POST', '/api/tasks', { token, body: { title: '同步任务' }, status: 201 });
    assert.equal(await revision(), start + 1);
    await call('PATCH', `/api/tasks/${task.id}`, { token, body: { dueDate: '2026-12-10' } });
    assert.equal(await revision(), start + 2);
    await call('PATCH', `/api/tasks/${task.id}`, { token: other, body: { dueDate: '2026-12-11' }, status: 404 });
    assert.equal(await revision(), start + 2, '失败的修改不递增修订号');
    const { group } = await call('POST', '/api/groups', { token, body: { name: '新分组', color: '#2f9e44' }, status: 201 });
    await call('PATCH', `/api/groups/${group.id}`, { token, body: { name: '改名' } });
    await call('DELETE', `/api/groups/${group.id}`, { token });
    await call('DELETE', `/api/tasks/${task.id}`, { token });
    assert.equal(await revision(), start + 6);
    assert.equal(await revision(other), 0);
  });
});

test('提醒时间：按 UTC 绝对时刻保存，任意时区写法读回同一时刻，可清除', { timeout: 60000 }, async () => {
  await withServer({ wechatLogin: null }, async ({ call, account }) => {
    const token = await account();
    const { task } = await call('POST', '/api/tasks', { token, body: { title: '开会', remindAt: '2026-12-08T09:30:00+08:00' }, status: 201 });
    assert.equal(task.remindAt, '2026-12-08T01:30:00.000Z');
    const patched = await call('PATCH', `/api/tasks/${task.id}`, { token, body: { remindAt: '2026-12-08T02:15:30.250Z' } });
    assert.equal(patched.task.remindAt, '2026-12-08T02:15:30.250Z');
    assert.equal((await call('GET', '/api/tasks', { token })).tasks[0].remindAt, '2026-12-08T02:15:30.250Z');
    assert.equal((await call('PATCH', `/api/tasks/${task.id}`, { token, body: { title: '只改标题' } })).task.remindAt, '2026-12-08T02:15:30.250Z');
    assert.equal((await call('PATCH', `/api/tasks/${task.id}`, { token, body: { remindAt: null } })).task.remindAt, null);
    for (const remindAt of ['2026-12-08T09:30', '2026-12-08', 'tomorrow', 1765000000000, '1999-12-31T00:00:00Z', '2026-13-01T00:00:00Z', '2026-02-30T09:30:00Z', '2026-02-29T09:30:00+08:00', '2026-12-08T24:00:00Z', '2026-12-08T09:60:00Z', '2026-12-08T09:30:60Z', '2026-12-08T09:30:00+24:00']) {
      await call('PATCH', `/api/tasks/${task.id}`, { token, body: { remindAt }, status: 400 });
    }
  });
});

test('小程序订阅提醒：登记订阅、到点发送一次、失败分类重试或丢弃', { timeout: 90000 }, async () => {
  const openid = `openid-${randomUUID()}`;
  const sent = [];
  let outcome = 'sent';
  const wechatNotifier = { templateId: 'T'.repeat(43), send: async message => { sent.push(message); return outcome; } };
  await withServer({ wechatLogin: null }, async ({ call, account }) => {
    const token = await account();
    const { task } = await call('POST', '/api/tasks', { token, body: { title: '无提醒配置' }, status: 201 });
    await call('POST', `/api/tasks/${task.id}/wechat-reminder`, { token, body: { code: 'c', utcOffset: 480 }, status: 503 });
  });
  await withServer({ wechatLogin: async () => ({ openid }), wechatNotifier }, async ({ call, account, service }) => {
    const token = await account();
    const other = await account();
    assert.equal((await call('GET', '/api/auth/wechat', { token })).reminderTemplateId, wechatNotifier.templateId);
    const due = new Date(Date.now() - 60000).toISOString();
    const { task } = await call('POST', '/api/tasks', { token, body: { title: '喝水', notes: '一杯', remindAt: due }, status: 201 });
    const reminder = (who, body, status) => call('POST', `/api/tasks/${task.id}/wechat-reminder`, { token: who, body, status });
    await reminder(token, { code: 'c' }, 400);
    await reminder(token, { code: 'c', utcOffset: 900 }, 400);
    await reminder(token, { code: 'c', utcOffset: 480, extra: 1 }, 400);
    await reminder(other, { code: 'c', utcOffset: 480 }, 404);
    await reminder(undefined, { code: 'c', utcOffset: 480 }, 401);
    await reminder(token, { code: 'c', utcOffset: 0 });
    await reminder(token, { code: 'c', utcOffset: 480 });

    outcome = 'retry';
    assert.equal(await service.sendDueReminders(), 0);
    outcome = 'sent';
    assert.equal(await service.sendDueReminders(), 1);
    const mine = sent.filter(message => message.openid === openid);
    assert.equal(mine.length, 2, '临时失败会在下一轮重试');
    assert.deepEqual({ ...mine[1], remindAt: mine[1].remindAt.toISOString() }, { openid, title: '喝水', notes: '一杯', remindAt: due, utcOffset: 480 });
    assert.equal(await service.sendDueReminders(), 0, '一次订阅只发送一次');

    const later = await call('POST', '/api/tasks', { token, body: { title: '以后', remindAt: new Date(Date.now() + 3600000).toISOString() }, status: 201 });
    await call('POST', `/api/tasks/${later.task.id}/wechat-reminder`, { token, body: { code: 'c', utcOffset: 480 } });
    const done = await call('POST', '/api/tasks', { token, body: { title: '已完成', remindAt: due }, status: 201 });
    await call('POST', `/api/tasks/${done.task.id}/wechat-reminder`, { token, body: { code: 'c', utcOffset: 480 } });
    await call('PATCH', `/api/tasks/${done.task.id}`, { token, body: { completed: true } });
    const before = sent.length;
    assert.equal(await service.sendDueReminders(), 0, '未到时间与已完成的任务不发送');
    assert.equal(sent.length, before);

    outcome = 'drop';
    await call('PATCH', `/api/tasks/${later.task.id}`, { token, body: { remindAt: due } });
    assert.equal(await service.sendDueReminders(), 0);
    assert.equal(await service.sendDueReminders(), 0);
    assert.equal(sent.length, before + 1, '永久失败不重复发送');
  });
});

test('订阅消息：按客户端时区格式化，截断字段，令牌失效后重取', async () => {
  assert.equal(reminderTime(new Date('2026-12-07T16:05:00Z'), 480), '2026年12月8日 00:05');
  assert.equal(reminderTime(new Date('2026-12-07T16:05:00Z'), -300), '2026年12月7日 11:05');
  const requests = [];
  let tokenCalls = 0;
  let reply = { errcode: 0 };
  const request = async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push({ url: String(url), body });
    if (String(url).includes('stable_token')) { tokenCalls += 1; return { ok: true, json: async () => ({ access_token: `token-${tokenCalls}`, expires_in: 7200 }) }; }
    return { ok: true, json: async () => reply };
  };
  const config = { appId: 'wx0123456789abcdef', appSecret: 's'.repeat(32), reminder: { templateId: 'T'.repeat(43), state: 'trial', titleField: 'thing1', timeField: 'time2', noteField: 'thing3' } };
  assert.equal(createWechatNotifier({ ...config, reminder: null }), null);
  const notifier = createWechatNotifier(config, request);
  const message = { openid: 'o-1', title: '一二三四五六七八九十一二三四五六七八九十多余', notes: '', remindAt: new Date('2026-12-07T16:05:00Z'), utcOffset: 480 };
  assert.equal(await notifier.send(message), 'sent');
  const sendBody = requests[1].body;
  assert.match(requests[1].url, /access_token=token-1/);
  assert.deepEqual(sendBody.data, { thing1: { value: '一二三四五六七八九十一二三四五六七八九十' }, time2: { value: '2026年12月8日 00:05' }, thing3: { value: '点击查看待办详情' } });
  assert.equal(sendBody.miniprogram_state, 'trial');
  assert.equal(sendBody.touser, 'o-1');
  assert.ok(!JSON.stringify(sendBody).includes(config.appSecret));

  reply = { errcode: 42001 };
  assert.equal(await notifier.send(message), 'retry');
  reply = { errcode: 43101 };
  assert.equal(await notifier.send(message), 'drop');
  assert.equal(tokenCalls, 2, '令牌失效后重新获取');
  for (const value of [{ errcode: -1 }, { errcode: 45009 }, { errcode: 45011 }, {}, null, { errcode: '0' }]) {
    reply = value;
    assert.equal(await notifier.send(message), 'retry');
  }
  assert.equal(await createWechatNotifier(config, async () => ({ ok: false })).send(message), 'retry');
  assert.equal(await createWechatNotifier(config, async (url, options) => String(url).includes('stable_token') ? request(url, options) : ({ ok: false, json: async () => ({ errcode: 0 }) })).send(message), 'retry');
  assert.equal(await createWechatNotifier(config, async () => { throw new Error('offline'); }).send(message), 'retry');
});

test('订阅模板：必填字段不为空，各字段不能重复', () => {
  const base = { appId: 'wx0123456789abcdef', appSecret: 'b'.repeat(32) };
  const templateId = 'T'.repeat(43);
  assert.deepEqual(validateWechatConfig({ ...base, reminder: { templateId } }).reminder, {
    templateId, state: 'formal', titleField: 'thing1', timeField: 'time2', noteField: null,
  });
  for (const fields of [{ titleField: null }, { timeField: null }, { timeField: 'thing1' }, { noteField: 'time2' }]) {
    assert.throws(() => validateWechatConfig({ ...base, reminder: { templateId, ...fields } }));
  }
});

test('提醒并发：发送前复查改期/完成/删除/清除，续订不丢失，多实例不重复发送', { timeout: 90000 }, async () => {
  const openid = `openid-${randomUUID()}`;
  const sent = [];
  let entered;
  let release;
  const started = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const notifier = { templateId: 'T'.repeat(43), send: async message => {
    sent.push(message);
    if (sent.length === 1) { entered(); await gate; }
    return 'sent';
  } };
  const options = { wechatLogin: async () => ({ openid }), wechatNotifier: notifier };
  await withServer(options, async ({ call, account, service }) => {
    await withServer(options, async ({ service: other }) => {
      const token = await account();
      const tasks = [];
      for (let index = 0; index < 5; index += 1) {
        const { task } = await call('POST', '/api/tasks', { token, status: 201, body: {
          title: `并发-${index}`, remindAt: new Date(Date.now() - 60000 + index * 1000).toISOString(),
        } });
        tasks.push(task);
        const url = `/api/tasks/${task.id}/wechat-reminder`;
        assert.equal((await call('GET', url, { token })).subscribed, false);
        if (!index) await call('GET', url, { token: await account(), status: 404 });
        await call('POST', `/api/tasks/${task.id}/wechat-reminder`, { token, body: { code: 'c', utcOffset: 480 } });
        assert.equal((await call('GET', url, { token })).subscribed, true);
      }
      const pending = service.sendDueReminders();
      try {
        await started;
        assert.equal(await other.sendDueReminders(), 0, '数据库互斥保护不同服务实例');
        await call('POST', `/api/tasks/${tasks[0].id}/wechat-reminder`, { token, body: { code: 'c', utcOffset: 0 } });
        await call('PATCH', `/api/tasks/${tasks[1].id}`, { token, body: { remindAt: new Date(Date.now() + 3600000).toISOString() } });
        await call('PATCH', `/api/tasks/${tasks[2].id}`, { token, body: { completed: true } });
        await call('DELETE', `/api/tasks/${tasks[3].id}`, { token });
        await call('PATCH', `/api/tasks/${tasks[4].id}`, { token, body: { remindAt: null } });
      } finally {
        release();
      }
      assert.equal(await pending, 1);
      assert.equal(sent.length, 1, '后续候选已变更，不发送旧快照');
      const [renewed] = await service.pool.execute('SELECT revision FROM wechat_reminders WHERE task_id = ?', [tasks[0].id]);
      assert.equal(Number(renewed[0].revision), 2, '发送完成不删除新一轮订阅');
      assert.equal(await other.sendDueReminders(), 1);
      assert.equal(sent[1].utcOffset, 0);
      assert.equal(await service.sendDueReminders(), 0);
    });
  });
});

test('重复任务并发完成只生成一次，撤销保护已编辑的后续任务', async () => {
  await withServer({}, async ({ call, account }) => {
    const token = await account();
    const create = (body, status = 201) => call('POST', '/api/tasks', { token, body: { title: '月底对账', ...body }, status });
    await create({ repeatRule: { type: 'daily' } }, 400);
    await create({ dueDate: '2096-01-31', repeatRule: { type: 'interval', interval: 0 } }, 400);
    const { task } = await create({ dueDate: '2096-01-31', startDate: '2096-01-30',
      remindAt: '2096-01-31T01:00:00Z', repeatRule: { type: 'monthly' } });
    const patch = (body, status = 200, id = task.id) => call('PATCH', '/api/tasks/' + id, { token, body, status });
    const results = await Promise.all([patch({ completed: true }), patch({ completed: true })]);
    const children = results.map(r => r.nextTask).filter(Boolean);
    assert.equal(children.length, 1);
    assert.equal(children[0].dueDate, '2096-02-29');
    assert.equal(children[0].startDate, '2096-02-28');
    assert.equal(children[0].remindAt, '2096-02-29T01:00:00.000Z');
    assert.equal((await patch({ completed: false })).removedTaskId, children[0].id);
    await patch({ skipFrom: task.dueDate });
    await patch({ skipFrom: task.dueDate }, 409);
    const { nextTask } = await patch({ completed: true });
    assert.equal(nextTask.dueDate, '2096-03-31');
    await patch({ title: '已更改' }, 200, nextTask.id);
    await patch({ completed: false }, 409);
  });
});

test('共享空间隔离、一次性邀请、成员指派和完成权限', async () => {
  await withServer({}, async ({call,account}) => {
    const a = await account(), b = await account(), outsider = await account();
    const post = (token,body,status=200) => call('POST','/api/teams',{token,body,status});
    const list = token => call('GET','/api/teams',{token});
    const {team} = await post(a,{action:'create',name:'产品'});
    const {code} = await post(a,{action:'invite',team});
    await post(b,{action:'join',code});
    await post(outsider,{action:'join',code},400);
    assert.deepEqual((await list(outsider)).spaces,[]);
    await post(outsider,{action:'add',team,title:'测试'},404);
    await post(b,{action:'invite',team},403);
    await post(a,{action:'add',team,title:'测试',assignee:(await list(outsider)).me},400);
    await post(a,{action:'add',team,title:'测试',assignee:(await list(a)).me});
    const item = (await list(b)).spaces[0].items[0].id;
    await post(b,{action:'toggle',team,item,done:true},403);
    await post(a,{action:'assign',team,item,assignee:(await list(b)).me});
    await post(b,{action:'toggle',team,item,done:true});
    assert.equal((await list(a)).spaces[0].items[0].done,1);
    assert.deepEqual((await call('GET','/api/tasks',{token:b})).tasks,[]);
    await post(b,{action:'comment',team,item,message:'请复核'});
    assert.equal((await list(a)).spaces[0].events[0].message,'请复核');
    await post(b,{action:'remove',team,member:(await list(a)).me},403);
    await post(a,{action:'remove',team,member:(await list(b)).me});
    assert.equal((await list(a)).spaces[0].items[0].assignee,null);
    await post(b,{action:'comment',team,item,message:'禁止'},404);
    assert.deepEqual((await list(b)).spaces,[]);
  });
});

test('AI 连接、加密隔离、换模型失败、异常回复、批量确认与删除',async()=>{
  let answer='OK'
  const requests=[]
  const send=async(p,m)=>{
    requests.push({key:p.key,m})
    if(p.key==='wrong') throw Object.assign(new Error('secret'),{statusCode:401})
    return answer
  }
  await withServer({ai:{send,master:'a'.repeat(64)}},async({account,call,service})=>{
    const token=await account(), other=await account()
    const base='https://example.com/v1', model='sample'
    const setup={mode:'connect',base,model,key:'private-test-key'}
    const post=(body,status=200,t=token,path='/api/ai')=>call('POST',path,{token:t,body,status})
    await post({...setup,base:'http://localhost:3001'},400)
    assert.equal(requests.length,0)
    await post(setup)
    await post({...setup,key:'wrong'},502)
    const profile=await call('GET','/api/ai',{token})
    assert.deepEqual(profile,{available:true,base,model})
    const [rows]=await service.pool.execute('SELECT secret FROM ai_profiles')
    assert.ok(rows.length && rows.every(r=>!r.secret.includes(setup.key)))
    const body={base,model,input:'明天交稿',mode:'capture',today:'2026-11-02'}
    await post(body,400,other)
    await post({...body,base:'https://other.example'},409)
    answer='not-json'
    await post(body,502)
    answer='[{"title":"bad","dueDate":"2026-02-31"}]'
    await post(body,502)
    answer='[{"title":"交稿","dueDate":"2026-11-03"},{"title":"校对"}]'
    const draft=await post(body)
    assert.equal(requests.at(-1).key,setup.key)
    assert.equal(requests.at(-1).m[1].content,body.input)
    const list=async()=> (await call('GET','/api/tasks',{token})).tasks
    assert.equal((await list()).length,0)
    const save=(b,status)=>post(b,status,token,'/api/ai/confirm')
    await save({...draft,items:[draft.items[0],{title:''}]},400)
    assert.equal((await list()).length,0)
    await Promise.all([save(draft),save(draft)])
    await save({...draft,items:[draft.items[0]]},409)
    assert.equal((await list()).length,2)
    answer='总结文本'
    for(const mode of ['plan','summary'])assert.equal((await post({...body,mode})).answer,answer)
    await call('DELETE','/api/ai',{token})
    await post(body,400)
  })
})
test('AI 服务地址限制与路径归一化',async()=>{
  const {publicIPv4,endpoint}=await import('../server/ai.js')
  for(const address of ['10.1.2.3','127.0.0.1','172.16.3.1','192.168.1.1','169.254.169.254','100.64.0.1','::1','0.0.0.0'])assert.equal(publicIPv4(address),false)
  assert.equal(publicIPv4('8.8.8.8'),true)
  for(const url of ['https://127.0.0.1','https://me:pw@example.com','http://example.com','https://example.com/?key=foo'])assert.throws(()=>endpoint(url))
  assert.equal(endpoint('https://example.com/v1/chat/completions/'),'https://example.com/v1')
})

test('兼容接口协议 · 固定解析地址、鉴权头、消息体、重定向和私网拒绝',async t=>{
  const {default:dns}=await import('node:dns/promises')
  const {default:https}=await import('node:https')
  const {syncBuiltinESMExports}=await import('node:module')
  const {PassThrough}=await import('node:stream')
  const requests=[]
  let address='8.8.8.8',statusCode=200
  const resolve=t.mock.method(dns,'lookup',async()=>({address,family:4}))
  syncBuiltinESMExports()
  t.mock.method(https,'request',(url,options,callback)=>{
    const req=new PassThrough()
    req.end=raw=>{
      requests.push({url:url.href,options,body:JSON.parse(raw)})
      const response=new PassThrough()
      response.statusCode=statusCode
      response.headers={location:'https://other.example'}
      callback(response)
      response.end(JSON.stringify({choices:[{message:{content:'OK'}}]}))
    }
    return req
  })
  try{
    await withServer({ai:{master:'b'.repeat(64)}},async({account,call})=>{
      const token=await account()
      const connect=status=>call('POST','/api/ai',{token,status,body:{mode:'connect',base:'https://model.example/v1/',model:'demo',key:'test-only'}})
      await connect(200)
      const {url,options,body}=requests[0]
      assert.equal(url,'https://model.example/v1/chat/completions')
      assert.equal(options.headers.Authorization,'Bearer test-only')
      assert.equal(options.method,'POST')
      options.lookup('model.example',{},(err,ip)=>assert.equal(ip,'8.8.8.8'))
      assert.deepEqual(body,{model:'demo',stream:false,messages:[{role:'user',content:'Reply OK'}]})
      statusCode=302
      await connect(502)
      address='192.168.1.10'
      await connect(502)
      assert.equal(requests.length,2)
    })
  }finally{resolve.mock.restore();syncBuiltinESMExports()}
})
