// GitHub Pages 实际部署的是 scripts/build-standalone.mjs 打出的单文件 HTML。
// 这里把它打到临时目录，检查七宗案件和各自样式都进了包、没有外部请求，
// 再在 happy-dom 里真正执行这份 HTML，确认大厅能渲染、能点开案件。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");

// 大厅里接进来的案件组件，按 CaseHub.tsx 的 import 顺序
const CASES = ["MysteryGame", "SecondCase", "ThirdCase", "FourthCase", "FifthCase", "SixthCase", "SeventhCase"];
const TITLES = ["消失的第七码", "零下七码", "盲区来客", "沉默的七小时", "同一颗心跳", "晚到七天的签名", "零点零七"];

let dir;
let html;
let stdout;

before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "dmd-standalone-"));
  const out = path.join(dir, "index.html");
  stdout = execFileSync(process.execPath, [path.join(ROOT, "scripts/build-standalone.mjs"), out], { cwd: ROOT, encoding: "utf8" });
  html = readFileSync(out, "utf8");
});

after(() => rmSync(dir, { recursive: true, force: true }));

test("从 CaseHub 的 import 自动收集到全部七宗案件", () => {
  assert.match(stdout, /7 宗案件/);
  assert.ok(stdout.includes(CASES.join(", ")), stdout);
  for (const name of [...CASES, "CaseHub"]) {
    assert.ok(html.includes(`__c["${name}"] = `), `${name} 没有打进包里`);
  }
});

test("每个组件自己 import 的 css 都合并进了 <style>，tailwind 的 @import 被剥掉", () => {
  const cssFiles = ["CaseHub", ...CASES].flatMap((name) =>
    [...read(`app/${name}.tsx`).matchAll(/import\s+"\.\/([\w-]+\.css)";?/g)].map((m) => m[1]),
  );
  assert.ok(cssFiles.length >= CASES.length, `只找到 ${cssFiles.length} 份样式`);
  const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
  for (const file of cssFiles) {
    const firstRule = read(`app/${file}`).replace(/@import\s+"tailwindcss";?/g, "").trim().split("\n")[0];
    assert.ok(firstRule.length > 40, `${file} 取到的样式片段太短，检查没有意义`);
    assert.ok(style.includes(firstRule), `${file} 的样式没有进包`);
  }
  assert.doesNotMatch(style, /@import\s+"tailwindcss"/);
});

test("单文件自包含：没有外部脚本、样式表或残留的 import 语句", () => {
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+rel=["']?stylesheet/i);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 2);
  for (const code of scripts) assert.doesNotMatch(code, /^\s*import\s/m);
});

test("在浏览器环境里执行这份 HTML：大厅渲染出七宗案件，每一宗都能点开、不白屏", async () => {
  const win = new Window({
    url: "http://localhost/",
    settings: { enableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, suppressInsecureJavaScriptEnvironmentWarning: true },
  });
  const errors = [];
  win.addEventListener("error", (event) => errors.push(event.error ?? event.message));
  win.document.write(html);
  await win.happyDOM.waitUntilComplete();
  const tick = () => new Promise((resolve) => setTimeout(resolve, 30));
  await tick();

  const root = win.document.getElementById("root");
  const button = (text) => [...root.querySelectorAll("button")].find((b) => b.textContent.includes(text));
  assert.match(root.textContent, /选择一宗悬案/);
  for (const caseTitle of TITLES) {
    assert.ok(button(caseTitle), `大厅里没有 ${caseTitle}`);
    button(caseTitle).click();
    await tick();
    assert.ok(button("← 案件大厅"), `${caseTitle} 点开后没有渲染出案件页（白屏）`);
    assert.ok(root.textContent.includes(caseTitle), `${caseTitle} 的案件页没有出现标题`);
    button("← 案件大厅").click();
    await tick();
  }
  assert.deepEqual(errors, []);

  await win.happyDOM.abort();
  win.close();
});
