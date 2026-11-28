// 案件大厅（app/CaseHub.tsx）：进出七宗案件，以及最高分写入 localStorage 的规则。
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { closeDom, mount } from "./helpers/render-case.mjs";

after(closeDom);
beforeEach(() => localStorage.clear());

const STORAGE_KEY = "mystery-scores";
const TITLES = ["消失的第七码", "零下七码", "盲区来客", "沉默的七小时", "同一颗心跳", "晚到七天的签名", "零点零七"];

const CASE01_ANSWERS = [["谁实际操作", "许岚"], ["幕后指使者", "陈策"], ["怎样被改变", "借用林乔账号"], ["为什么失踪", "主动避开公司"]];

// 在大厅里打开第一案，只答结案题（不做推论与指证），得 60 分；allRight=false 时错一题得 45 分。
async function finishCase01(hub, allRight = true) {
  await hub.click("消失的第七码");
  await hub.click("07结案");
  const answers = allRight ? CASE01_ANSWERS : [...CASE01_ANSWERS.slice(0, 3), ["为什么失踪", "遭到公司人员绑架"]];
  for (const [q, label] of answers) await hub.choose(q, label);
  await hub.click("封存并提交报告");
  await hub.click("← 案件大厅");
}

const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY));

test("大厅列出七宗案件，每一宗都能打开并返回大厅", async () => {
  const hub = await mount("CaseHub");
  assert.match(hub.text(), /选择一宗悬案/);
  for (const caseTitle of TITLES) {
    await hub.click(caseTitle);
    assert.doesNotMatch(hub.text(), /选择一宗悬案/, `${caseTitle} 没有打开`);
    await hub.click("← 案件大厅");
    assert.match(hub.text(), /选择一宗悬案/);
  }
  assert.equal(hub.text().match(/未结案/g).length, 7);
  await hub.unmount();
});

test("结案分数写入 localStorage 并显示为该案最高分", async () => {
  const hub = await mount("CaseHub");
  await finishCase01(hub);
  assert.deepEqual(stored(), { zx017: 60 });
  assert.match(hub.text(), /最高 60 分/);
  assert.equal(hub.text().match(/未结案/g).length, 6);
  await hub.unmount();
});

test("再玩一次分数更低时，保留原来的最高分", async () => {
  const hub = await mount("CaseHub");
  await finishCase01(hub, true); // 60
  await finishCase01(hub, false); // 45
  assert.deepEqual(stored(), { zx017: 60 });
  assert.match(hub.text(), /最高 60 分/);
  await hub.unmount();
});

test("刷新后从 localStorage 读回最高分，并与新成绩合并", async () => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ zx017: 40, bv07: 100 }));
  const hub = await mount("CaseHub");
  assert.match(hub.text(), /最高 40 分/);
  assert.match(hub.text(), /最高 100 分/);
  await finishCase01(hub); // 60 > 40
  assert.deepEqual(stored(), { zx017: 60, bv07: 100 });
  await hub.unmount();
});

test("localStorage 里是坏 JSON 时大厅照常显示", async () => {
  localStorage.setItem(STORAGE_KEY, "{not json");
  const hub = await mount("CaseHub");
  assert.match(hub.text(), /选择一宗悬案/);
  assert.equal(hub.text().match(/未结案/g).length, 7);
  await hub.unmount();
});

test("localStorage 里是 null 或数组时大厅照常显示，不白屏", async () => {
  for (const bad of ["null", "[1,2]"]) {
    localStorage.setItem(STORAGE_KEY, bad);
    const hub = await mount("CaseHub");
    assert.match(hub.text(), /选择一宗悬案/);
    assert.equal(hub.text().match(/未结案/g).length, 7);
    await hub.unmount();
  }
});
