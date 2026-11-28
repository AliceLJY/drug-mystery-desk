// 第二到第七案共用同一套玩法和计分：
//   结案 4 题每题 15 分 + 推论每条 5 分（封顶 35）+ 击破证词每处 2 分（封顶 5）。
// 这里不读组件内部数据，而是像玩家一样在证据柜里逐对尝试，
// 证明每一案都真的能靠界面一路玩到 100 分（推论配对或解锁写错时，这里会卡住）。
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDom, mount } from "./helpers/render-case.mjs";

after(closeDom);

// 每案结案题的正确选项（取选项文字的开头一段）
const CASES = {
  SecondCase: {
    submit: "提交结案报告",
    answers: [["谁制造了异常样本", "罗启"], ["替换最可能发生在哪里", "实验室质控室与收件台之间"], ["异常样本是怎样产生的", "用高浓度质控管贴备用标签"], ["冷冻箱升温七码", "真实事件，但不足以损伤样本"]],
    wrong: ["谁制造了异常样本", "乔雨"],
  },
  ThirdCase: {
    submit: "提交完整性结论",
    answers: [["V2与V3的到访者是谁", "不同的替访者"], ["谁组织并维持了替访", "严澈要求保住完成例数"], ["盲态如何被突破", "利用透光板读取"], ["温宁在事件中的作用", "发现重大疑点后受压修改报告"]],
  },
  FourthCase: {
    submit: "提交安全性结论",
    answers: [["真实严重程度与转归", "符合 Hy's Law"], ["这七小时里，最关键的事实", "危急值已被知晓的情况下"], ["这一判定是怎么形成的", "申办方指示定性"], ["写成“失访”意味着什么", "用停机号完成三次拨打"]],
  },
  FifthCase: {
    submit: "提交核查结论",
    answers: [["数据来自谁", "七人并不存在"], ["为什么测不到药", "根本没有人服药"], ["PI 顾成章", "不是主谋，却是失守的关口"], ["推动这场造假的力量", "按例计酬的入组奖励"]],
  },
  SixthCase: {
    submit: "提交稽查结论",
    answers: [["这三个字是谁写的", "CRC 凌秋：她在资料室里"], ["这个签名日期说明了什么", "研究采血与首剂都在 03-11"], ["为什么偏偏用了已经作废的 v2.0", "v3.0 写进了颅内出血风险"], ["“公正见证人”凌冬", "CRC 凌秋的妹妹"]],
  },
  SeventhCase: {
    submit: "提交审查结论",
    answers: [["p=0.03 是怎么来的", "数据没动"], ["首页上的“2024-04-30”", "倒签的日期"], ["注册记录里那个旧终点", "它就是真正的预设终点"], ["是什么推动了这次终点偷换", "董事会等着结果"]],
  },
};

const title = (button) => button.querySelector("h3")?.textContent ?? null;

async function openTab(game, index) {
  await game.clickElement(game.navButtons()[index]);
}

async function cards(game) {
  await openTab(game, 2);
  return game.sectionButtons().filter((b) => title(b));
}

// 在证据柜里逐对尝试，直到一整轮都没有新推论成立。
// 选中逻辑与组件一致：点已选的取消；已选两份时再点会挤掉最早那份；成立后清空。
async function solveAllDeductions(game) {
  let picked = [];
  const tried = new Set();
  let solved = 0;
  const clickCard = async (name) => {
    const card = (await cards(game)).find((b) => title(b) === name);
    await game.clickElement(card);
    picked = picked.includes(name) ? picked.filter((x) => x !== name) : picked.length < 2 ? [...picked, name] : [picked[1], name];
  };
  for (let progress = true; progress; ) {
    progress = false;
    const names = (await cards(game)).map(title);
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const key = `${names[i]}|${names[j]}`;
        if (tried.has(key)) continue;
        tried.add(key);
        for (const name of [...picked]) await clickCard(name);
        await clickCard(names[i]);
        await clickCard(names[j]);
        const connect = game.sectionButtons().find((b) => !title(b) && /连接|建立/.test(b.textContent));
        await game.clickElement(connect);
        if (game.toast().startsWith("推论成立")) {
          picked = [];
          solved += 1;
          progress = true;
        }
      }
    }
  }
  return solved;
}

async function breakAllStatements(game) {
  await openTab(game, 5);
  const count = () => Number(game.text().match(/(\d)\/3 (?:份证词已纠正|处矛盾已确认)/)[1]);
  for (let round = 0; round < 3; round++) {
    const before = count();
    for (const button of game.sectionButtons()) {
      await game.clickElement(button);
      if (count() > before) break;
    }
    assert.equal(count(), before + 1, `第 ${round + 1} 句证词没有任何证据能击破`);
    await game.wait(700); // 组件 600ms 后切到下一句
  }
}

async function accuse(game, answers, submit) {
  await openTab(game, 6);
  for (const [question, label] of answers) await game.choose(question, label);
  await game.click(submit);
}

for (const [name, spec] of Object.entries(CASES)) {
  test(`${name}：靠界面能拿满 7 条推论、击破 3 处证词，满分 100`, async () => {
    const scores = [];
    const game = await mount(name, { onFinish: (n) => scores.push(n) });

    assert.equal(await solveAllDeductions(game), 7);
    await openTab(game, 4);
    assert.match(game.text(), /7\/7 条推论成立/);
    await breakAllStatements(game);
    await accuse(game, spec.answers, spec.submit);

    assert.deepEqual(scores, [100]);
    await game.unmount();
  });
}

test("计分：只答对结案题 = 60；推论和证词加分按条数累加", async () => {
  const onlyAnswers = [];
  let game = await mount("SecondCase", { onFinish: (n) => onlyAnswers.push(n) });
  await accuse(game, CASES.SecondCase.answers, CASES.SecondCase.submit);
  assert.deepEqual(onlyAnswers, [60]);
  await game.unmount();

  const withDeductions = [];
  game = await mount("SecondCase", { onFinish: (n) => withDeductions.push(n) });
  await solveAllDeductions(game);
  await accuse(game, CASES.SecondCase.answers, CASES.SecondCase.submit);
  assert.deepEqual(withDeductions, [95]); // 60 + 7×5
  await game.unmount();
});

test("计分：结案题错一题扣 15 分", async () => {
  const scores = [];
  const game = await mount("SecondCase", { onFinish: (n) => scores.push(n) });
  const answers = CASES.SecondCase.answers.map((a) => (a[0] === CASES.SecondCase.wrong[0] ? CASES.SecondCase.wrong : a));
  await accuse(game, answers, CASES.SecondCase.submit);
  assert.deepEqual(scores, [45]);
  await game.unmount();
});
