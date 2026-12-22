// node --test .github/scripts/wording-check.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { addedLines, devLogRows, findBanned, shouldCheck, stripComments } from "./wording-check.mjs";

test("화면 문구의 쓰지 않는 말을 찾고 대신 쓸 말을 알려 준다", () => {
  const hits = findBanned(`const msg = "기록을 다시 골라 주세요.";`);
  assert.equal(hits.length, 1);
  assert.equal(hits[0][0], "골라");
  assert.match(hits[0][1], /선택/);
});

test("맞는 말만 쓴 줄은 통과한다", () => {
  assert.deepEqual(findBanned(`<p>근무지를 선택하세요. 저장됩니다.</p>`), []);
});

test("코드 주석은 검사하지 않는다 — 줄 주석 · 블록 주석 · JSX 주석", () => {
  const text = [
    `// 고른 값은 그대로 둔다`,
    `const a = 1; // 남습니다`,
    `/* 여러 줄`,
    `   빠집니다 */`,
    `{/* 담습니다 */}`,
    `const b = "선택하세요";`,
  ].join("\n");
  const rows = stripComments(text, ".tsx");
  assert.deepEqual(rows.flatMap((r) => findBanned(r)), []);
});

test("문자열 안의 주석 기호는 주석이 아니다", () => {
  const rows = stripComments(`const url = "https://a.b/c"; const m = "그대로 둡니다";`, ".ts");
  assert.equal(findBanned(rows[0]).length, 1);
});

test("템플릿 문자열의 여러 줄도 문자열로 본다", () => {
  const rows = stripComments("const m = `첫 줄\n값은 그대로 둡니다`;", ".ts");
  assert.equal(findBanned(rows[1]).length, 1);
});

test("YAML · SQL 주석은 넘어가고 값은 검사한다", () => {
  const yml = stripComments(`# 키는 job 에 둔다\nname: "그대로 둡니다"`, ".yml");
  assert.equal(findBanned(yml[0]).length, 0);
  assert.equal(findBanned(yml[1]).length, 1);
  const sql = stripComments(`-- 남습니다\nCOMMENT ON TYPE "X" IS '고른 값';`, ".sql");
  assert.equal(findBanned(sql[0]).length, 0);
  assert.equal(findBanned(sql[1]).length, 1);
});

test("Markdown 문서는 모든 줄을 검사한다", () => {
  const rows = stripComments(`- 행을 지우지 않고 남는다`, ".md");
  assert.equal(findBanned(rows[0]).length, 1);
});

test("무시 표시는 주석에 붙여도 그 줄만 넘어간다", () => {
  const raw = `prompt: "고르다 · 둡니다 는 쓰지 않는다" # wording-check-ignore`;
  const [row] = stripComments(raw, ".yml");
  assert.deepEqual(findBanned(row, raw), []);
});

test("개발자 로그 줄은 검사하지 않는다", () => {
  assert.deepEqual(findBanned(`console.warn("지금 팝업을 둔다", e);`), []);
});

test("규칙 문서 · 원자료 · 테스트 · 잠금 파일은 검사하지 않는다", () => {
  for (const p of ["AGENTS.md", "docs/raw/회의록.md", "src/a.test.ts", "test/widget_test.dart", "pnpm-lock.yaml", "a.png"]) {
    assert.equal(shouldCheck(p), false, p);
  }
  for (const p of ["src/app/page.tsx", "okf/log.md", "lib/main.dart", "prisma/migrations/1/migration.sql"]) {
    assert.equal(shouldCheck(p), true, p);
  }
});

test("diff 에서 새로 넣은 줄 번호만 모은다", () => {
  const diff = [
    "diff --git a/x.md b/x.md",
    "--- a/x.md",
    "+++ b/x.md",
    "@@ -3,0 +4,2 @@",
    "+가",
    "+나",
    "@@ -10 +12 @@",
    "-다",
    "+라",
    "@@ -20,3 +23,0 @@",
  ].join("\n");
  assert.deepEqual([...addedLines(diff).get("x.md")], [4, 5, 12]);
});

test("내용이 「++ 」로 시작하는 줄을 파일 머리말로 보지 않는다", () => {
  const diff = ["diff --git a/x.md b/x.md", "--- a/x.md", "+++ b/x.md", "@@ -0,0 +1,2 @@", "+++ 고른", "+가", "@@ -5 +6 @@", "+나"].join("\n");
  assert.deepEqual([...addedLines(diff).get("x.md")], [1, 2, 6]);
});

test("공백 · 한글 경로를 그대로 읽는다", () => {
  const diff = ["diff --git a/src/a b.ts b/src/a b.ts", "+++ b/src/a b.ts\t", "@@ -0,0 +1 @@", "+x", "diff --git a/docs/화면.md b/docs/화면.md", "+++ b/docs/화면.md", "@@ -0,0 +3 @@", "+y"].join("\n");
  const files = addedLines(diff);
  assert.deepEqual([...files.keys()], ["src/a b.ts", "docs/화면.md"]);
});

test("HTML 의 script 안 JS 주석은 넘어가고 글자는 검사한다", () => {
  const rows = stripComments(["<p>값을 골라 주세요</p>", "<script>", "  // 없는 것만 고른다", '  const m = "둡니다";', "</script>"].join("\n"), ".html");
  assert.equal(findBanned(rows[0]).length, 1);
  assert.equal(findBanned(rows[2]).length, 0);
  assert.equal(findBanned(rows[3]).length, 1);
});

test("표의 다른 활용형도 찾는다", () => {
  for (const w of ["고르다", "고를 수", "고르시면", "남아.", "섭니다"]) assert.equal(findBanned(w).length, 1, w);
});

test("줄 처음이 아닌 log( 는 로그로 보지 않는다", () => {
  assert.equal(findBanned("const v = Math.log(x) + '고른';").length, 1);
});

test("생성한 데모 · 에이전트 지침은 검사하지 않는다", () => {
  for (const p of ["docs/demo/master/a.html", "docs/demo/assets/kit.js", ".claude/rules/design.md"]) assert.equal(shouldCheck(p), false, p);
  assert.equal(shouldCheck("docs/demo/src/pages/a.mjs"), true);
});

test("HTML 의 style 안 CSS 주석은 넘어간다", () => {
  const rows = stripComments(["<style>", "/* 고른 그룹 줄 */", ".a { color: red }", "</style>"].join("\n"), ".html");
  assert.deepEqual(rows.flatMap((r) => findBanned(r)), []);
});

test("Dockerfile 의 # 주석은 넘어간다", () => {
  const rows = stripComments("# 운영 의존성만 그대로 둔다\nRUN echo ok", "dockerfile");
  assert.deepEqual(rows.flatMap((r) => findBanned(r)), []);
});

test("여러 줄로 나눈 console 호출은 모두 로그로 본다", () => {
  const rows = ["console.error(", '  "그대로 둔다",', "  e,", ");", 'const m = "둡니다";'];
  assert.deepEqual([...devLogRows(rows)], [0, 1, 2, 3]);
});

test("따옴표로 감싼 경로를 푼다", () => {
  const diff = ["diff --git x y", '+++ "b/docs/\\355\\231\\224.md"', "@@ -0,0 +1 @@", "+a"].join("\n");
  assert.deepEqual([...addedLines(diff).keys()], ["docs/화.md"]);
});

test("고르다의 다른 활용형", () => {
  for (const w of ["다시 골랐습니다", "고르지 않으면", "고를지"]) assert.equal(findBanned(w).length, 1, w);
});

test("템플릿 문자열 안에 겹친 템플릿 뒤의 주석도 주석으로 본다", () => {
  const text = ["const h = `<dl>${cells.map((c) => `<div>${c}</div>`).join(\"\")}</dl>`;", "// 분류를 꼭 고르므로", 'const m = "골라 주세요";'].join("\n");
  const rows = stripComments(text, ".mjs");
  assert.equal(findBanned(rows[1]).length, 0);
  assert.equal(findBanned(rows[2]).length, 1);
});

test("고친 줄에 원래 있던 말은 세지 않고 늘어난 말만 센다", () => {
  const diff = ["diff --git a/d.md b/d.md", "+++ b/d.md", "@@ -3 +3 @@", "-값을 그대로 둔다(2026-11-01)", "+값을 그대로 둔다(2026-12-01)"].join("\n");
  const hunks = new Map();
  addedLines(diff, hunks);
  assert.deepEqual(hunks.get("d.md"), [{ added: [3], removed: ["값을 그대로 둔다(2026-11-01)"] }]);
});

test("템플릿 문자열에 넣은 스크립트의 줄 주석은 주석으로 본다", () => {
  const rows = stripComments(["const S = `<script>", "  // 분류를 꼭 고르므로", "  /* 고른 줄", "     남는다 */", "  el.textContent = \"골라 주세요\";", "</script>`;"].join("\n"), ".mjs");
  assert.deepEqual(rows.slice(1, 4).flatMap((r) => findBanned(r)), []);
  assert.equal(findBanned(rows[4]).length, 1);
});

test("표의 기본형 두다 · 남다 · 짜기도 찾고 남다른 은 넘어간다", () => {
  for (const w of ["그대로 두다", "기록이 남다", "근무표 짜기"]) assert.equal(findBanned(w).length, 1, w);
  assert.equal(findBanned("남다른 맛").length, 0);
});
