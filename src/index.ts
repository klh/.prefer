import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";

export const ModelSchema = z.strictObject({ hub: z.string().min(1), model: z.string().min(1) });
export const AvailableModelSchema = z.union([z.string().regex(/^[^/]+\/.+$/), ModelSchema]);
export const IssueSchema = z.strictObject({ source: z.string(), line: z.number().int().positive(), message: z.string() });
export const TargetSchema = z.strictObject({ value: z.string().min(1), line: z.number().int().positive(), position: z.number().int().nonnegative() });
export const RoutingModeSchema = z.enum(["auto", "decision", "none"]);
export const PreferDocumentSchema = z.strictObject({
  source: z.string(), must: z.array(TargetSchema), prefer: z.array(TargetSchema),
  hub: z.string().nullable(), model: z.string().nullable(),
  routing: RoutingModeSchema.nullable(),
  tag: z.string().nullable(), color: z.string().nullable(), issues: z.array(IssueSchema),
});
export const RankedModelSchema = z.strictObject({ priority: z.number().int().nonnegative(), hub: z.string().min(1), model: z.string().min(1) });
export const ModelSelectionSchema = z.strictObject({
  meta: z.strictObject({ tag: z.string().nullable(), color: z.string().nullable(), routing: RoutingModeSchema }),
  models: z.array(RankedModelSchema),
});
export type Model = z.infer<typeof ModelSchema>;
export type AvailableModel = z.infer<typeof AvailableModelSchema>;
export type Issue = z.infer<typeof IssueSchema>;
export type Target = z.infer<typeof TargetSchema>;
export type RoutingMode = z.infer<typeof RoutingModeSchema>;
export type PreferDocument = z.infer<typeof PreferDocumentSchema>;
export type RankedModel = z.infer<typeof RankedModelSchema>;
export type ModelSelection = z.infer<typeof ModelSelectionSchema>;

/** Match a whole value, with * standing for zero or more characters. */
function wildcardMatches(pattern: string, value: string): boolean {
  let patternIndex = 0;
  let valueIndex = 0;
  let starIndex = -1;
  let retryIndex = 0;
  while (valueIndex < value.length) {
    if (pattern[patternIndex] === value[valueIndex]) { patternIndex++; valueIndex++; }
    else if (pattern[patternIndex] === "*") { starIndex = patternIndex++; retryIndex = valueIndex; }
    else if (starIndex >= 0) { patternIndex = starIndex + 1; valueIndex = ++retryIndex; }
    else return false;
  }
  while (pattern[patternIndex] === "*") patternIndex++;
  return patternIndex === pattern.length;
}

/** A target is a model pattern or an explicit hub/model pattern. */
function matches(target: string, candidate: Model): boolean {
  const slash = target.indexOf("/");
  return slash < 0
    ? wildcardMatches(target, candidate.model)
    : wildcardMatches(target.slice(0, slash), candidate.hub) && wildcardMatches(target.slice(slash + 1), candidate.model);
}

function valueOf(raw: string): string {
  if (!raw.startsWith('"')) return raw;
  const end = raw.indexOf('"', 1);
  return end < 0 ? "" : raw.slice(1, end);
}

/** Parse the public, portable line-format subset of .prefer. */
export function parsePrefer(text: string, source = ".prefer"): PreferDocument {
  const document: PreferDocument = { source, must: [], prefer: [], hub: null, model: null, routing: null, tag: null, color: null, issues: [] };
  const issue = (line: number, message: string): void => { document.issues.push({ source, line, message }); };
  if (text.trimStart().startsWith("{")) {
    issue(1, "JSON documents are outside the .prefer v1 format");
    return PreferDocumentSchema.parse(document);
  }
  for (const [index, original] of text.split(/\r?\n/).entries()) {
    const line = index + 1;
    const trimmed = original.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) { issue(line, "expected key=value"); continue; }
    const key = trimmed.slice(0, eq).trim();
    const raw = trimmed.slice(eq + 1).trim();
    if (!raw) { issue(line, `${key}= needs a value`); continue; }
    if (key === "tag" || key === "color") {
      const value = valueOf(raw);
      if ((key === "tag" && document.tag !== null) || (key === "color" && document.color !== null)) {
        issue(line, `${key}= set more than once (first wins)`); continue;
      }
      if (key === "tag" && !/^[a-z0-9][a-z0-9-]{0,31}$/i.test(value)) issue(line, "tag must be 1–32 letters, digits or hyphens");
      else if (key === "color" && !/^#[0-9a-fA-F]{6}$/.test(value)) issue(line, "color must be #RRGGBB");
      else document[key] = value;
      continue;
    }
    if (!["must", "prefer", "hub", "model", "routing"].includes(key)) { issue(line, `unsupported key: ${key}`); continue; }
    if (raw.startsWith('"') || /\s/.test(raw)) { issue(line, `${key}= needs an unquoted token`); continue; }
    if (key === "routing") {
      const mode = RoutingModeSchema.safeParse(raw);
      if (!mode.success) issue(line, "routing must be auto, decision, or none");
      else document.routing = mode.data;
      continue;
    }
    if (key === "must" || key === "prefer") {
      const targets = raw.split(",");
      if (targets.some((target) => !target)) { issue(line, `${key}= contains an empty target`); continue; }
      targets.forEach((value, position) => document[key].push({ value, line, position }));
    } else if (key === "hub") document.hub = raw;
    else document.model = raw;
  }
  return PreferDocumentSchema.parse(document);
}

function normalize(models: readonly AvailableModel[]): Model[] {
  return models.map((item) => {
    const parsed = AvailableModelSchema.safeParse(item);
    if (!parsed.success) throw new TypeError(`invalid available model: ${z.prettifyError(parsed.error)}`);
    if (typeof parsed.data !== "string") {
      return parsed.data;
    }
    const slash = parsed.data.indexOf("/");
    return ModelSchema.parse({ hub: parsed.data.slice(0, slash), model: parsed.data.slice(slash + 1) });
  });
}

const priority = (targets: readonly Target[], candidate: Model): number => {
  const index = targets.findIndex((target) => matches(target.value, candidate));
  return index < 0 ? Number.POSITIVE_INFINITY : index;
};

/** Filter and sort a catalogue into the retry sequence. */
export function rankModels(document: PreferDocument, available: readonly AvailableModel[]): ModelSelection {
  PreferDocumentSchema.parse(document);
  if (document.issues.length > 0) throw new Error(document.issues.map((issue) => `${issue.source}:${issue.line}: ${issue.message}`).join("\n"));
  const must = [...document.must].sort((a, b) => b.line - a.line || a.position - b.position);
  const prefer = [...document.prefer].sort((a, b) => b.line - a.line || a.position - b.position);
  const models = normalize(available).filter((candidate) =>
    (document.hub === null || wildcardMatches(document.hub, candidate.hub)) &&
    (document.model === null || wildcardMatches(document.model, candidate.model)) &&
    (must.length === 0 || must.some((target) => matches(target.value, candidate))),
  );
  const seen = new Set<string>();
  const ordered = models.map((model, inputOrder) => ({ model, inputOrder }))
      .sort((a, b) => priority(prefer, a.model) - priority(prefer, b.model) || priority(must, a.model) - priority(must, b.model) || a.inputOrder - b.inputOrder)
      .map(({ model }) => model)
      .filter((model) => {
        const key = `${model.hub}\0${model.model}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  return ModelSelectionSchema.parse({
    meta: { routing: document.routing ?? "none", tag: document.tag, color: document.color },
    models: ordered.map((model, priority) => ({ priority, ...model })),
  });
}

/** Read an actual .prefer file and rank the available catalogue. */
export function loadPrefer(path: string, available: readonly AvailableModel[]): ModelSelection {
  return rankModels(parsePrefer(readFileSync(path, "utf8"), path), available);
}

/** Resolve .prefer files upward; the nearest definition of each key wins. */
export function resolvePrefer(startDir: string, available: readonly AvailableModel[], maxDepth = 64): ModelSelection {
  const documents: PreferDocument[] = [];
  let directory = resolve(startDir);
  for (let depth = 0; depth < maxDepth; depth++) {
    const source = join(directory, ".prefer");
    try { documents.push(parsePrefer(readFileSync(source, "utf8"), source)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  const nearest = <T>(select: (document: PreferDocument) => T | null): T | null => {
    for (const document of documents) { const value = select(document); if (value !== null) return value; }
    return null;
  };
  const effective: PreferDocument = {
    source: documents[0]?.source ?? join(resolve(startDir), ".prefer"),
    must: documents.find((document) => document.must.length > 0)?.must ?? [],
    prefer: documents.find((document) => document.prefer.length > 0)?.prefer ?? [],
    hub: nearest((document) => document.hub), model: nearest((document) => document.model),
    routing: nearest((document) => document.routing),
    tag: nearest((document) => document.tag), color: nearest((document) => document.color),
    issues: documents.flatMap((document) => document.issues),
  };
  return rankModels(effective, available);
}
