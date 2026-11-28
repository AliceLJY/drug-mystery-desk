// 第一案「消失的第七码」（app/MysteryGame.tsx）的玩法与计分。
// 在 happy-dom 里挂载真实组件，像玩家一样点按钮：选证据、连推论、指证、结案。
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDom, mount } from "./helpers/render-case.mjs";

after(closeDom);

// 六条推论各自需要的两份证据（按证据标题），以及它会解锁的隐藏证据。
const DEDUCTIONS = [
  ["数据库审计日志", "门禁记录", "运维工单记录"],
  ["统计分析计划 SAP v3.2", "未发送的邮件草稿", "两版统计结果"],
  ["门禁记录", "运维工单记录", "匿名即时消息"],
  ["董事会现金流简报", "匿名即时消息", null],
  ["林乔办公室的U盘包装", "网约车电子行程", null],
  ["两版统计结果", "统计分析计划 SAP v3.2", null],
];

const CORRECT = {
  operator: "许岚",
  mastermind: "陈策",
  method: "借用林乔账号",
  missing: "主动避开公司",
};

function evidenceCount(game) {
  const match = game.text().match(/EVIDENCE LOCKER · (\d+)\/12/);
  assert.ok(match, "证物柜没有显示证据计数");
  return Number(match[1]);
}

async function connect(game, first, second) {
  await game.click("证物柜");
  await game.click(first);
  await game.click(second);
  await game.click("连接两份证据");
}

async function solveAllDeductions(game) {
  for (const [a, b] of DEDUCTIONS) await connect(game, a, b);
}

async function breakBothStatements(game) {
  await game.click("询问室");
  await game.click("运维工单记录"); // 击破许岚的「重启打印服务」
  await game.wait(800); // 组件 700ms 后切到下一句证词
  await game.click("陈策的通话清单"); // 击破陈策的「一直在通话」
}

async function accuse(game, answers) {
  await game.click("07结案");
  await game.choose("谁实际操作", answers.operator);
  await game.choose("幕后指使者", answers.mastermind);
  await game.choose("怎样被改变", answers.method);
  await game.choose("为什么失踪", answers.missing);
  await game.click("封存并提交报告");
}

async function play() {
  const scores = [];
  const game = await mount("MysteryGame", { onFinish: (n) => scores.push(n) });
  return { game, scores };
}

test("完整证据链：6 条推论 + 2 处证词 + 4 题全对 = 100 分", async () => {
  const { game, scores } = await play();
  await solveAllDeductions(game);
  await breakBothStatements(game);
  await accuse(game, CORRECT);

  assert.deepEqual(scores, [100]);
  assert.match(game.text(), /结案：证据链完整/);
  await game.unmount();
});

test("推论引擎：错配不成立、正确配对解锁隐藏证据、重复提交不重复计", async () => {
  const { game } = await play();
  await game.click("证物柜");
  assert.equal(evidenceCount(game), 9, "开局只应看到 9 份证据");
  assert.ok(!game.hasButton("运维工单记录"), "运维工单记录开局应是隐藏的");

  await connect(game, "数据库审计日志", "董事会现金流简报");
  assert.match(game.text(), /暂时无法形成可验证的推论/);
  assert.equal(evidenceCount(game), 9);
  // 失败后两份证据仍处于选中状态，再点一次取消
  await game.click("数据库审计日志");
  await game.click("董事会现金流简报");

  await connect(game, "数据库审计日志", "门禁记录");
  assert.match(game.text(), /推论成立：幽灵账号/);
  assert.equal(evidenceCount(game), 10);
  assert.ok(game.hasButton("运维工单记录"), "推论成立后应解锁运维工单记录");

  // 选择顺序反过来也是同一条推论，不应再记一次
  await connect(game, "门禁记录", "数据库审计日志");
  assert.match(game.text(), /已经记录在案/);
  await game.click("推理板");
  assert.match(game.text(), /1\/6 条关键推论成立/);
  await game.unmount();
});

test("六条推论全部成立后证物柜满 12 份", async () => {
  const { game } = await play();
  await solveAllDeductions(game);
  await game.click("证物柜");
  assert.equal(evidenceCount(game), 12);
  await game.click("推理板");
  assert.match(game.text(), /6\/6 条关键推论成立/);
  await game.unmount();
});

test("询问室：拿错证据不算击破，拿对才进入下一句证词", async () => {
  const { game } = await play();
  await game.click("询问室");
  assert.match(game.text(), /0\/2 处谎言已击破/);
  await game.click("门禁记录"); // 不能直接反驳「只是重启打印服务」
  assert.match(game.text(), /无法直接反驳/);
  assert.match(game.text(), /0\/2 处谎言已击破/);
  // 运维工单记录要先靠推论解锁，询问室里才有这张证据可用
  assert.ok(!game.hasButton("运维工单记录"));
  await game.unmount();
});

test("计分：只答对 4 题、没做推论和指证 = 60 分", async () => {
  const { game, scores } = await play();
  await accuse(game, CORRECT);
  assert.deepEqual(scores, [60]);
  assert.match(game.text(), /结案：证据链完整/);
  await game.unmount();
});

test("计分：错一题扣 15 分，结论显示仍有疑点", async () => {
  const { game, scores } = await play();
  await solveAllDeductions(game);
  await breakBothStatements(game);
  await accuse(game, { ...CORRECT, missing: "因亲自篡改数据而逃跑" });
  assert.deepEqual(scores, [85]);
  assert.match(game.text(), /结案：仍有疑点/);
  await game.unmount();
});

test("计分：每条成立的推论 +5（5 条 85 分，6 条 90 分）", async () => {
  const five = await play();
  for (const [a, b] of DEDUCTIONS.slice(0, 5)) await connect(five.game, a, b);
  await accuse(five.game, CORRECT);
  const six = await play();
  await solveAllDeductions(six.game);
  await accuse(six.game, CORRECT);

  assert.deepEqual(five.scores, [85]); // 60 + 5×5
  assert.deepEqual(six.scores, [90]); // 60 + min(30, 6×5)
  await five.game.unmount();
  await six.game.unmount();
});

test("四题没答完不能提交；重新作答清空选择", async () => {
  const { game, scores } = await play();
  await game.click("07结案");
  await game.choose("谁实际操作", CORRECT.operator);
  assert.equal(game.findButton("封存并提交报告").disabled, true);
  await game.choose("幕后指使者", CORRECT.mastermind);
  await game.choose("怎样被改变", CORRECT.method);
  await game.choose("为什么失踪", CORRECT.missing);
  assert.equal(game.findButton("封存并提交报告").disabled, false);
  await game.click("封存并提交报告");
  await game.click("重新作答");
  assert.equal(game.findButton("封存并提交报告").disabled, true);
  assert.deepEqual(scores, [60]);
  await game.unmount();
});
