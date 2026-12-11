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
  expect(selected.models).toEqual([{ hub: "cloud", model: "slow" }, { hub: "desktop", model: "fast" }]);
  expect([selected.tag, selected.color]).toEqual(["research", "#2F6F8F"]);
  expect(selected.routing).toBe("decision");
});

test("later lines win; comma order is left first; unmentioned models remain soft fallbacks", () => {
  const file = parsePrefer('prefer=one,two\nprefer=three,four\n');
  const selected = rankModels(file, ["h/two", "h/four", "h/other", "h/three", "h/one"]);
  expect(selected.models.map((model) => model.model)).toEqual(["three", "four", "one", "two", "other"]);
});

test("reads the actual file and resolves nearest definitions independently", () => {
  const root = mkdtempSync(join(tmpdir(), "prefer-format-")); scratch.push(root);
  const inner = join(root, "project", "worktree"); mkdirSync(inner, { recursive: true });
  writeFileSync(join(root, ".prefer"), 'must=hub/outer\ntag="outer"\ncolor="#123456"\n');
  writeFileSync(join(root, "project", ".prefer"), 'must=hub/inner\nprefer=hub/inner\n');
  const available = ["hub/outer", "hub/inner", "hub/other"];
  expect(loadPrefer(join(root, "project", ".prefer"), available).models).toEqual([{ hub: "hub", model: "inner" }]);
  const resolved = resolvePrefer(inner, available);
  expect(resolved.models).toEqual([{ hub: "hub", model: "inner" }]);
  expect([resolved.tag, resolved.color, resolved.sources.length]).toEqual(["outer", "#123456", 2]);
});

test("hub and model narrow the list; duplicate available rows collapse", () => {
  const selected = rankModels(parsePrefer('hub=a\nmodel=x\n'), ["a/x", "b/x", "a/x", "a/y"]);
  expect(selected.models).toEqual([{ hub: "a", model: "x" }]);
  expect(selected.routing).toBe("none");
});

test("routing enum inherits from a parent and leaves candidate order unchanged", () => {
  const root = mkdtempSync(join(tmpdir(), "prefer-routing-")); scratch.push(root);
  const inner = join(root, "project"); mkdirSync(inner);
  writeFileSync(join(root, ".prefer"), "routing=auto\n");
  writeFileSync(join(inner, ".prefer"), "prefer=second\n");
  const selected = resolvePrefer(inner, ["h/first", "h/second"]);
  expect(selected.routing).toBe("auto");
  expect(selected.models.map((model) => model.model)).toEqual(["second", "first"]);
  expect(rankModels(parsePrefer("routing=invalid\n"), ["h/first"]).models).toEqual([]);
});

test("unsupported keys and JSON documents fail closed", () => {
  const file = parsePrefer('unrecognised=value\nmust=cloud/ok\n');
  expect(file.issues.map((issue) => issue.line)).toEqual([1]);
  expect(rankModels(file, ["cloud/ok", "cloud/no"]).models).toEqual([]);
  expect(rankModels(parsePrefer('{"other":true}'), ["cloud/ok"]).models).toEqual([]);
  expect(rankModels(parsePrefer('must=\n'), ["cloud/ok"]).models).toEqual([]);
});

test("rejects malformed catalogue entries and retains valid file diagnostics", () => {
  expect(() => rankModels(parsePrefer(""), ["missing-slash"])).toThrow(TypeError);
  const file = parsePrefer('tag="good"\ntag="again"\ncolor="red"\n');
  expect(file.tag).toBe("good");
  expect(file.issues.map((issue) => issue.line)).toEqual([2, 3]);
});
