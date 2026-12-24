// 任务 3.2：识别适配层（D10 mock）单元测试。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recognize } from '../../server/driver/recognition.js';

test('识别：完整中文消息提取五项字段', () => {
  const { fields, notes } = recognize({
    message: '今天跑运输交了一笔高速费120元，日期2026-12-20，车牌京A12345，运单号YD20261220001',
    photos: [],
  });
  assert.deepEqual(fields, {
    type: '高速费', amount: 120, expenseDate: '2026-12-20',
    plateNo: '京A12345', waybillNo: 'YD20261220001',
  });
  assert.ok(notes.length > 0);
});

test('识别：中文日期 2026年12月20日 归一化为 ISO', () => {
  const { fields } = recognize({ message: '2026年12月20日加油350.5元' });
  assert.equal(fields.expenseDate, '2026-12-20');
  assert.equal(fields.type, '油费');
  assert.equal(fields.amount, 350.5);
});

test('识别：照片文件名模拟 OCR（高速费-120元-2026-12-20.png）', () => {
  const { fields } = recognize({
    message: '', photos: [{ id: 1, filename: '高速费-120元-2026-12-20.png' }],
  });
  assert.equal(fields.type, '高速费');
  assert.equal(fields.amount, 120);
  assert.equal(fields.expenseDate, '2026-12-20');
});

test('识别：消息优先级高于照片文件名', () => {
  const { fields } = recognize({
    message: '实际是停车费20元',
    photos: [{ id: 1, filename: '高速费-120元-2026-12-20.png' }],
  });
  assert.equal(fields.type, '停车费');
  assert.equal(fields.amount, 20);
  assert.equal(fields.expenseDate, '2026-12-20'); // 照片补充消息未提供的字段
});

test('识别：失败降级为空 fields + notes 提示手填', () => {
  const { fields, notes } = recognize({ message: '你好', photos: [{ id: 2, filename: '票据.png' }] });
  assert.deepEqual(fields, {});
  assert.ok(notes.some(n => n.includes('手动填写')));
});

test('识别：部分识别时 notes 指出未识别项', () => {
  const { fields, notes } = recognize({ message: '高速费120元' });
  assert.equal(fields.type, '高速费');
  assert.equal(fields.amount, 120);
  assert.ok(notes.some(n => n.includes('车牌号') && n.includes('手动填写')));
});

test('识别：非法值不回填（金额 0、无效日期、错误车牌）', () => {
  const { fields } = recognize({ message: '高速费0元 2026-02-30 车牌AB123' });
  assert.equal(fields.type, '高速费');
  assert.equal(fields.amount, undefined);
  assert.equal(fields.expenseDate, undefined);
  assert.equal(fields.plateNo, undefined);
});