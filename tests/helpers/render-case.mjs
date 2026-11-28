// 测试用的极简组件加载器：和 scripts/build-standalone.mjs 同一个思路，
// 用 TypeScript 在内存里把 app/*.tsx 转成 CommonJS，再挂到 happy-dom 的 document 上，
// 通过点击真实按钮来玩案件。不需要 Next、Vite 或构建产物，也不连网。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import ts from "typescript";

const require = createRequire(import.meta.url);
const APP = new URL("../../app/", import.meta.url);

const win = new Window({ url: "http://localhost/" });
for (const key of ["window", "document", "navigator", "localStorage", "HTMLElement", "HTMLInputElement", "Node", "Event", "MouseEvent", "getComputedStyle"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? win : win[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");

const cache = new Map();
export function closeDom() {
  win.happyDOM.abort();
  win.close();
}

export function loadComponent(name) {
  if (cache.has(name)) return cache.get(name);
  const source = readFileSync(fileURLToPath(new URL(`${name}.tsx`, APP)), "utf8")
    .replace(/import\s+"\.\/[\w-]+\.css";?/g, "");
  const js = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  const localRequire = (spec) => (spec.startsWith("./") ? loadComponent(spec.slice(2)) : require(spec));
  new Function("module", "exports", "require", js)(mod, mod.exports, localRequire);
  cache.set(name, mod.exports);
  return mod.exports;
}

export async function mount(name, props = {}) {
  const Component = loadComponent(name).default;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(React.createElement(Component, props)));

  const buttons = () => [...container.querySelectorAll("button")];
  const findButton = (text) => {
    const match = buttons().find((b) => b.textContent.includes(text));
    if (!match) throw new Error(`找不到按钮：${text}\n现有按钮：${buttons().map((b) => b.textContent).join(" | ")}`);
    return match;
  };
  const click = async (element) => act(async () => element.click());

  const navButtons = () => [...container.querySelectorAll("nav button")];
  const sectionButtons = () => [...container.querySelectorAll("section button")];

  return {
    container,
    navButtons,
    sectionButtons,
    clickElement: click,
    toast: () => container.querySelector("[class*='toast']")?.textContent ?? "",
    text: () => container.textContent,
    findButton,
    hasButton: (text) => buttons().some((b) => b.textContent.includes(text)),
    click: async (text) => click(findButton(text)),
    // 点一个单选项：在标题含 question 的那道题里，按 label 文字找到对应的 radio
    choose: async (question, labelText) => {
      const fieldset = [...container.querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent.includes(question));
      if (!fieldset) throw new Error(`找不到题目：${question}`);
      const label = [...fieldset.querySelectorAll("label")].find((l) => l.textContent.includes(labelText));
      if (!label) throw new Error(`找不到选项：${labelText}`);
      await click(label.querySelector("input"));
    },
    wait: async (ms) => act(async () => new Promise((resolve) => setTimeout(resolve, ms))),
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}
