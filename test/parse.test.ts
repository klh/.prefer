import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPrefer, parsePrefer, rankModels, resolvePrefer } from "../src/index.ts";

const scratch: string[] = [];
afterEach(() => { for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true }); });

test("filters by must and orders by prefer, then must, without inventing models", () => {
  const file = parsePrefer('must=desktop/fast,cloud/slow\nprefer=cloud/slow\nrouting=decision\ntag="research"\ncolor="#2F6F8F"\n');
  const selected = rankModels(file, ["desktop/fast", { hub: "cloud", model: "slow" }, "cloud/unlisted"]);
  expect(selected.models).toEqual([{ priority: 0, hub: "cloud", model: "slow" }, { priority: 1, hub: "desktop", model: "fast" }]);
  expect(selected.meta).toEqual({ tag: "research", color: "#2F6F8F", routing: "decision" });
});

test("later lines win; comma order is left first; unmentioned models remain soft fallbacks", () => {
  const file = parsePrefer('prefer=one,two\nprefer=three,four\n');
  const selected = rankModels(file, ["h/two", "h/four", "h/other", "h/three", "h/one"]);
  expect(selected.models.map((model) => model.model)).toEqual(["three", "four", "one", "two", "other"]);
});

test("reads the actual file and combines inherited metadata with child choices", () => {
  const root = mkdtempSync(join(tmpdir(), "prefer-format-")); scratch.push(root);
  const inner = join(root, "project", "worktree"); mkdirSync(inner, { recursive: true });
  writeFileSync(join(root, ".prefer"), 'must=hub/outer,hub/inner\ntag="outer"\ncolor="#123456"\n');
  writeFileSync(join(root, "project", ".prefer"), 'must=hub/inner\nprefer=hub/inner\n');
  const available = ["hub/outer", "hub/inner", "hub/other"];
  expect(loadPrefer(join(root, "project", ".prefer"), available).models).toEqual([{ priority: 0, hub: "hub", model: "inner" }]);
  const resolved = resolvePrefer(inner, available);
  expect(resolved.models).toEqual([{ priority: 0, hub: "hub", model: "inner" }]);
  expect([resolved.meta.tag, resolved.meta.color]).toEqual(["outer", "#123456"]);
});

test("a parent hub is inherited until a child replaces it", () => {
  const root = mkdtempSync(join(tmpdir(), "prefer-corporate-")); scratch.push(root);
  const project = join(root, "project");
  const child = join(project, "src"); mkdirSync(child, { recursive: true });
  writeFileSync(join(root, ".prefer"), 'hub=mscopilot\ntag="corporate"\ncolor="#123456"\n');
  writeFileSync(join(project, ".prefer"), 'model=sonnet\nrouting=decision\ncolor="#AABBCC"\n');
  const available = ["mscopilot/sonnet", "mscopilot/other", "cloud/sonnet"];
  expect(resolvePrefer(child, available)).toEqual({
    meta: { tag: "corporate", color: "#AABBCC", routing: "decision" },
    models: [{ priority: 0, hub: "mscopilot", model: "sonnet" }],
  });
  writeFileSync(join(project, ".prefer"), 'hub=cloud\nmodel=sonnet\n');
  expect(resolvePrefer(child, available)).toEqual({
    meta: { tag: "corporate", color: "#123456", routing: "none" },
    models: [{ priority: 0, hub: "cloud", model: "sonnet" }],
  });
});

test("a child must list replaces a parent must list", () => {
  const root = mkdtempSync(join(tmpdir(), "prefer-allow-")); scratch.push(root);
  const child = join(root, "child"); mkdirSync(child);
  writeFileSync(join(root, ".prefer"), "must=corp/one,corp/two\n");
  writeFileSync(join(child, ".prefer"), "must=corp/two,public/three\n");
  expect(resolvePrefer(child, ["corp/one", "corp/two", "public/three"]).models).toEqual([
    { priority: 0, hub: "corp", model: "two" },
    { priority: 1, hub: "public", model: "three" },
  ]);
});

test("hub and model narrow the list; duplicate available rows collapse", () => {
  const selected = rankModels(parsePrefer('hub=a\nmodel=x\n'), ["a/x", "b/x", "a/x", "a/y"]);
  expect(selected.models).toEqual([{ priority: 0, hub: "a", model: "x" }]);
  expect(selected.meta.routing).toBe("none");
});

test("routing enum inherits from a parent and leaves candidate order unchanged", () => {
  const root = mkdtempSync(join(tmpdir(), "prefer-routing-")); scratch.push(root);
  const inner = join(root, "project"); mkdirSync(inner);
  writeFileSync(join(root, ".prefer"), "routing=auto\n");
  writeFileSync(join(inner, ".prefer"), "prefer=second\n");
  const selected = resolvePrefer(inner, ["h/first", "h/second"]);
  expect(selected.meta.routing).toBe("auto");
  expect(selected.models.map((model) => model.model)).toEqual(["second", "first"]);
  expect(() => rankModels(parsePrefer("routing=invalid\n"), ["h/first"])).toThrow("routing must be");
});

test("unsupported keys and JSON documents fail closed", () => {
  const file = parsePrefer('unrecognised=value\nmust=cloud/ok\n');
  expect(file.issues.map((issue) => issue.line)).toEqual([1]);
  expect(() => rankModels(file, ["cloud/ok", "cloud/no"])).toThrow("unsupported key");
  expect(() => rankModels(parsePrefer('{"other":true}'), ["cloud/ok"])).toThrow("JSON documents");
  expect(() => rankModels(parsePrefer('must=\n'), ["cloud/ok"])).toThrow("must= needs a value");
});

test("rejects malformed catalogue entries and retains valid file diagnostics", () => {
  expect(() => rankModels(parsePrefer(""), ["missing-slash"])).toThrow(TypeError);
  const file = parsePrefer('tag="good"\ntag="again"\ncolor="red"\n');
  expect(file.tag).toBe("good");
  expect(file.issues.map((issue) => issue.line)).toEqual([2, 3]);
});
