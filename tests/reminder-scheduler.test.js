import test from 'node:test';
import assert from 'node:assert/strict';
import scheduler from '../electron/reminder-scheduler.cjs';

test('挂件独立启动、主窗口重复同步、改期、删除、唤醒与退出登录', () => {
  let time = 10, timer;
  const seen = [];
  const instance = scheduler.createScheduler(item => seen.push(item.id), {
    Date: { now: () => time },
    setTimeout(fn, delay) { timer = { fn, delay }; return timer; },
    clearTimeout() { timer = null; },
  });
  const task = (id, at) => ({ id, at, body: '提醒' });
  instance.replace([task(1, 20)]);
  time = 20;
  timer.fn();
  assert.deepEqual(seen, [1]);
  instance.replace([task(2, 30), task(3, 42)]);
  instance.replace([task(2, 60), task(2, 60)]);
  assert.equal(timer.delay, 40);
  time = 100;
  instance.check();
  instance.check();
  assert.deepEqual(seen, [1, 2]);
  instance.replace([task(4, 150)]);
  instance.replace([]);
  assert.equal(timer, null);
  assert.throws(() => instance.replace([{ id: 3, at: NaN }]));
});
