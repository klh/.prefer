# `.prefer`

**Let a repository say which AI models fit its work.** When a gateway offers many models, a tool should not have to guess which one to try for every project. Put a `.prefer` file in the repo or a parent directory, pass the available model catalogue to `prefer-format`, and get an ordered fallback list: try the first model, then the second if it fails, then the third.

The file can also carry a short `tag` and a `color` so tools can identify the project consistently in lists and dashboards. A hub is a model provider. Parent and child `.prefer` files can snap together, so one directory can set a provider default for every repository beneath it. The file contains preferences and selection limits, not credentials or an authorization system.

## A `.prefer` file

```ini
# Only these models may be selected for this repository.
must=desktop/glm-5.3-flash,cloud/claude-sonnet-5

# Try the cloud model first when it is available.
prefer=cloud/claude-sonnet-5
routing=decision

tag="research"
color="#2F6F8F"
```

The `must` list is a hard allow list. `prefer` ranks eligible models without excluding other allowed fallbacks. If there is no `must`, every available model remains eligible. Optional `hub=` and `model=` lines narrow the list further. A target can be `hub/model` or a bare model ID that matches on any hub.

### Wildcards

Use `*` in `hub`, `model`, `must`, or `prefer` to match zero or more characters:

```ini
must=openai/gpt-6*-sol
prefer=openai/gpt-6.2*-sol
```

This allows `openai/gpt-6-sol` and `openai/gpt-6.2-sol`, then ranks the latter first. `hub=azure-*` and `model=gpt-6*-sol` work the same way. Patterns match the whole hub or model name; a wildcard in the hub part does not cross the `/` separator. When a pattern matches several models at the same rank, their catalogue order is retained.

## Parent and child files compose

Place a `.prefer` above several repositories or at a monorepo root. A parent can set only the shared identity and provider:

```ini
# /work/.prefer
hub=mscopilot
tag="corporate"
color="#123456"
```

A repository or subdirectory can then choose a model, routing hint, and its own colour:

```ini
# /work/repo/.prefer
model=sonnet
routing=decision
color="#AABBCC"
```

`resolvePrefer("/work/repo/src", available)` reads both files. If `mscopilot/sonnet` is available, the result contains that model with `meta: { tag: "corporate", color: "#AABBCC", routing: "decision" }`. The parent's `hub=mscopilot` applies wherever a child has not specified its own hub. If a child sets `hub=other`, that choice replaces the parent's hub. The same nearest-definition rule applies to `must`, `model`, `prefer`, `tag`, `color`, and `routing`. This is inheritance with overrides, not an access-control boundary; applications that need an unbreakable corporate policy must enforce it separately.

### CorporateGovernance: only one provider is approved

Suppose CorporateGovernance approves only `mscopilot` for company code. A shared parent file gives every repository that default:

```ini
# /company/.prefer
hub=mscopilot
tag="corporate"
color="#0058A3"
```

One repository can narrow the model family and choose its own routing hint:

```ini
# /company/catalog/.prefer
model=gpt-6*-sol
prefer=mscopilot/gpt-6.2-sol
routing=decision
```

The system enforcing CorporateGovernance supplies only approved live models to the parser:

```js
import { resolvePrefer } from "prefer-format";

const liveModels = [
  { hub: "mscopilot", model: "gpt-6.2-sol" },
  { hub: "mscopilot", model: "gpt-6-sol" },
  { hub: "openai", model: "gpt-6.2-sol" },
];
const approvedLiveModels = liveModels.filter(({ hub }) => hub === "mscopilot");
const selection = resolvePrefer("/company/catalog", approvedLiveModels);
```

With `mscopilot/gpt-6.2-sol` and `mscopilot/gpt-6-sol` available, the result lists those two in that order. If a child overrides `hub=openai`, the result is empty because the governed catalogue contains no OpenAI models. The `.prefer` parent expresses the shared default; the caller's catalogue is what enforces the company rule.

## Install and use

```sh
npm install prefer-format
```

```js
import { loadPrefer } from "prefer-format";

const available = [
  "desktop/glm-5.3-flash",
  { hub: "cloud", model: "claude-sonnet-5" },
  "cloud/other-model",
];

const result = loadPrefer("./.prefer", available);
for (const candidate of result.models) {
  // Call candidate. On a retryable failure, continue to the next one.
  console.log(candidate.priority, candidate.hub, candidate.model);
}
console.log(result.meta); // { tag, color, routing }
```

`result.models` is `[ { priority: 0, hub: "cloud", model: "claude-sonnet-5" }, { priority: 1, hub: "desktop", model: "glm-5.3-flash" } ]` for the example. It is a whitelist of eligible models in retry order. Unavailable or disallowed models do not appear. If the result is empty, the caller should report that no allowed model is available instead of silently choosing another.

`parsePrefer` returns line-numbered issues for inspection. `loadPrefer`, `rankModels`, and `resolvePrefer` throw if the file has any issues, so an invalid allow list cannot widen selection.

`routing=none|auto|decision` is carried in `result.meta`, defaulting to `none`. The package does not classify an ask or implement a decision router. The consuming application can use the hint when it chooses among `result.models`.

### Other APIs

- `parsePrefer(text, source?)` parses text without filesystem access and returns directives plus line-numbered issues. All public shapes have exported Zod v4 schemas; TypeScript types are inferred from them.
- `rankModels(document, available)` filters and sorts a catalogue from a parsed document.
- `resolvePrefer(startDirectory, available)` walks upward across repository boundaries, combines keys from parent and child files, and returns the ordered model whitelist.

Available entries may be `"hub/model"` strings or `{ hub, model }` objects. For model IDs containing `/`, use object form to avoid ambiguity. Duplicate catalogue entries collapse to one candidate. The parser does not call providers, retry requests, or judge which failures are retryable.

See the [version 1 specification](SPEC.md), [example file](examples/prefer.example), and [published guide](https://klh.github.io/.prefer/).

## Scope

This package contains the portable model routing format and project metadata. Other configuration formats are outside v1. The parser reports unsupported keys and returns no candidates until the file is corrected.

## License

MIT. See [LICENSE](LICENSE).

The IKEA logo shown on the site remains a trademark of Inter IKEA Systems B.V. and is not licensed under MIT.
