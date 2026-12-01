import test from 'node:test';
import assert from 'node:assert/strict';
import { quadrant, addDays, daysBetween, localDate } from '../src/types.ts';

const today = '2026-11-17';
const task = { id: 1, title: '测试任务', notes: '', groupId: null, priority: 'medium', important: false, startDate: null, dueDate: null, completed: false, createdAt: '2026-11-17T00:00:00Z', completedAt: null };

test('重要性与手动优先级正确映射四象限', () => {
  assert.equal(quadrant({ ...task, important: true, priority: 'high' }, today), 0);
  assert.equal(quadrant({ ...task, important: true }, today), 1);
  assert.equal(quadrant({ ...task, priority: 'high' }, today), 2);
  assert.equal(quadrant(task, today), 3);
});

test('两天内到期、今天与逾期自动紧急，三天后不紧急', () => {
  for (const dueDate of ['2026-10-01', today, '2026-11-18', '2026-11-19']) {
    assert.equal(quadrant({ ...task, dueDate }, today), 2);
    assert.equal(quadrant({ ...task, dueDate, important: true }, today), 0);
  }
  assert.equal(quadrant({ ...task, dueDate: '2026-11-20', important: true }, today), 1);
  assert.equal(quadrant({ ...task, dueDate: '2026-11-20' }, today), 3);
});

test('日期计算兼容跨月、跨年与闰年', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(daysBetween('2026-12-31', '2027-01-02'), 2);
  assert.equal(localDate(new Date(2026, 0, 2, 23)), '2026-01-02');
});
