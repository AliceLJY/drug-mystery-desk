// /api/evidence（app/api/evidence/route.ts）：页面已不再调用，但按 Next 的文件约定仍会挂载，
// 是一个公开的只读代理。这里桩掉 fetch，测输入校验、检索参数、字段解析和 openFDA 的回退逻辑。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import ts from "typescript";

// route.ts 只有 type import，转成 ESM 后没有任何依赖，可以直接从 data: URL 加载，
// 不依赖 Node 版本是否自带 TS 类型剥离。
const source = readFileSync(new URL("../app/api/evidence/route.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { POST } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const post = (body) =>
  POST(new Request("http://localhost/api/evidence", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }));

// 按 host 分发的假上游；记录每次请求的 URL
function stubUpstream(handlers) {
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    calls.push(u);
    const handler = handlers[u.hostname];
    if (!handler) throw new Error(`unexpected host ${u.hostname}`);
    return handler(u);
  };
  return calls;
}

const json = (value, status = 200) => Response.json(value, { status });
const emptyTrials = () => json({ totalCount: 0, studies: [] });

test("输入校验：坏 JSON、没填疾病、检索词超过 120 字都回 400，且不请求上游", async () => {
  const calls = stubUpstream({});
  assert.equal((await post("{not json")).status, 400);
  assert.equal((await post({ condition: "   ", intervention: "x" })).status, 400);
  assert.equal((await post({ condition: 42 })).status, 400);
  assert.equal((await post({ condition: "a".repeat(121) })).status, 400);
  assert.equal((await post({ condition: "ok", intervention: "b".repeat(121) })).status, 400);
  assert.equal(calls.length, 0);

  stubUpstream({ "clinicaltrials.gov": emptyTrials });
  assert.equal((await post({ condition: "a".repeat(120) })).status, 200);
});

test("openFDA 检索词：药名里的双引号和反斜杠被清掉，不会弄坏精确匹配", async () => {
  const calls = stubUpstream({ "clinicaltrials.gov": emptyTrials, "api.fda.gov": () => json({ results: [] }) });
  await post({ condition: "Obesity", intervention: ' sema"glu\\tide ' });
  const fda = calls.filter((u) => u.hostname === "api.fda.gov").map((u) => u.searchParams.get("search"));
  assert.ok(fda.length > 0);
  for (const q of fda) assert.match(q, /\.exact:"SEMA GLU TIDE"$/);
});

test("ClinicalTrials.gov 检索参数：去掉双引号、按最后更新时间倒序、每页 12 条", async () => {
  const calls = stubUpstream({ "clinicaltrials.gov": emptyTrials, "api.fda.gov": () => json({ results: [] }) });
  await post({ condition: '  Obesity"Type 2  ', intervention: ' sema"glutide ' });

  const trials = calls.find((u) => u.hostname === "clinicaltrials.gov");
  assert.equal(trials.searchParams.get("query.cond"), 'AREA[Condition]"Obesity Type 2"');
  assert.equal(trials.searchParams.get("query.intr"), 'AREA[InterventionName]"sema glutide"');
  assert.equal(trials.searchParams.get("sort"), "LastUpdatePostDate:desc");
  assert.equal(trials.searchParams.get("pageSize"), "12");
});

test("研究记录解析：缺字段给默认值、国家去重、地点计数、入组数非数字记为 null", async () => {
  stubUpstream({
    "clinicaltrials.gov": () =>
      json({
        totalCount: 57,
        studies: [
          {
            hasResults: true,
            protocolSection: {
              identificationModule: { nctId: "NCT01234567", briefTitle: "  A trial  " },
              statusModule: {
                overallStatus: "RECRUITING",
                startDateStruct: { date: "2025-01" },
                lastUpdatePostDateStruct: { date: "2026-10-01" },
              },
              designModule: { phases: ["PHASE2", 3, "PHASE3"], studyType: "INTERVENTIONAL", enrollmentInfo: { count: 120 } },
              sponsorCollaboratorsModule: { leadSponsor: { name: "Sponsor Inc" } },
              armsInterventionsModule: { interventions: [{ name: "Drug A" }, { name: "" }, "bad"] },
              contactsLocationsModule: { locations: [{ country: "China" }, { country: "China" }, { country: "Japan" }, {}] },
            },
          },
          { hasResults: "yes", protocolSection: { designModule: { enrollmentInfo: { count: "120" } } } },
        ],
      }),
  });

  const body = await (await post({ condition: "Obesity" })).json();
  const [full, sparse] = body.trials;

  assert.deepEqual(full, {
    id: "NCT01234567",
    title: "A trial",
    status: "RECRUITING",
    phases: ["PHASE2", "PHASE3"],
    studyType: "INTERVENTIONAL",
    sponsor: "Sponsor Inc",
    enrollment: 120,
    startDate: "2025-01",
    completionDate: null,
    lastUpdated: "2026-10-01",
    hasResults: true,
    interventions: ["Drug A"],
    countries: ["China", "Japan"],
    locationCount: 4,
    sourceUrl: "https://clinicaltrials.gov/study/NCT01234567",
  });
  assert.equal(sparse.title, "未命名研究");
  assert.equal(sparse.status, "UNKNOWN");
  assert.equal(sparse.sponsor, "未披露");
  assert.equal(sparse.enrollment, null);
  assert.equal(sparse.hasResults, false);
  assert.deepEqual(body.sources.clinicalTrials, {
    ok: true,
    total: 57,
    url: body.sources.clinicalTrials.url,
    message: "已取得最新公开登记",
  });
});

test("没填药物名：跳过 openFDA，不发请求", async () => {
  const calls = stubUpstream({ "clinicaltrials.gov": emptyTrials });
  const body = await (await post({ condition: "Obesity", intervention: "" })).json();

  assert.ok(calls.every((u) => u.hostname !== "api.fda.gov"));
  assert.deepEqual(body.labels, []);
  assert.equal(body.sources.openFda.ok, true);
  assert.match(body.sources.openFda.message, /跳过/);
  assert.equal(body.sources.clinicalTrials.message, "未找到匹配研究");
});

test("openFDA：通用名 404 时改用商品名检索，并解析标签字段", async () => {
  const longText = `  ${"适应证 ".repeat(200)}  `;
  const calls = stubUpstream({
    "clinicaltrials.gov": emptyTrials,
    "api.fda.gov": (u) =>
      u.searchParams.get("search").startsWith("openfda.generic_name")
        ? json({ error: { code: "NOT_FOUND" } }, 404)
        : json({
            meta: { results: { total: 3 } },
            results: [
              {
                id: "label-1",
                set_id: "set-1",
                version: "7",
                effective_time: "20260101",
                openfda: { brand_name: ["WEGOVY"], generic_name: ["SEMAGLUTIDE"], route: ["SUBCUTANEOUS"] },
                indications_and_usage: [longText],
                boxed_warning: ["  risk of\n\n thyroid   tumors "],
              },
              { id: "label-2" },
            ],
          }),
  });

  const body = await (await post({ condition: "Obesity", intervention: "wegovy" })).json();

  const fda = calls.filter((u) => u.hostname === "api.fda.gov").map((u) => u.searchParams.get("search"));
  assert.deepEqual(fda, ['openfda.generic_name.exact:"WEGOVY"', 'openfda.brand_name.exact:"WEGOVY"']);

  const [label, bare] = body.labels;
  assert.equal(label.setId, "set-1");
  assert.deepEqual(label.brandNames, ["WEGOVY"]);
  assert.equal(label.boxedWarning, "risk of thyroid tumors"); // 空白被压成单个空格
  assert.ok(label.indications.endsWith("…"));
  assert.ok(label.indications.length <= 421);
  assert.equal(label.sourceUrl, "https://api.fda.gov/drug/label.json?search=set_id:set-1");
  assert.equal(bare.setId, "label-2"); // 没有 set_id 时退回 id
  assert.equal(bare.indications, null);
  assert.equal(body.sources.openFda.total, 3);
  assert.equal(body.sources.openFda.ok, true);
});

test("openFDA：两种检索都 404 时如实说明「不等于未获批」，而不是报错", async () => {
  stubUpstream({ "clinicaltrials.gov": emptyTrials, "api.fda.gov": () => json({}, 404) });
  const body = await (await post({ condition: "Obesity", intervention: "nothing" })).json();
  assert.equal(body.sources.openFda.ok, true);
  assert.match(body.sources.openFda.message, /不等于药物未获批/);
});

test("上游出错：ClinicalTrials 500 与 openFDA 503 各自标成失败，接口本身仍回 200", async () => {
  const calls = stubUpstream({
    "clinicaltrials.gov": () => new Response("boom", { status: 500 }),
    "api.fda.gov": () => new Response("down", { status: 503 }),
  });
  const response = await post({ condition: "Obesity", intervention: "semaglutide" });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(body.trials, []);
  assert.equal(body.sources.clinicalTrials.ok, false);
  assert.match(body.sources.clinicalTrials.message, /500/);
  assert.equal(body.sources.openFda.ok, false);
  assert.match(body.sources.openFda.message, /503/);
  // 非 404 错误不应再去试商品名
  assert.equal(calls.filter((u) => u.hostname === "api.fda.gov").length, 1);
  assert.equal(body.cautions.length, 3);
});
