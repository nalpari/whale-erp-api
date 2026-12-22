// node --test .github/scripts/wording-check.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { addedLines, findBanned, shouldCheck, stripComments } from "./wording-check.mjs";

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
  const rows = stripComments("const m = `첫 줄\n// 둡니다 는 주석이 아니다`;", ".ts");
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
