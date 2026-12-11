# `.prefer` format, version 1

## Purpose

A `.prefer` file records repository-level model selection intent. An application supplies the models it currently serves and gets an ordered list of eligible candidates. The application remains responsible for authorization, health checks, actual requests, retry classification, and recording why a fallback occurred.

The file is UTF-8. Each nonempty line is `key=value`; surrounding spaces are allowed. Lines beginning with `#` after optional whitespace are comments. Use full-line comments. No inline comment or escape syntax is defined.

## Keys

| Key | Meaning | Repetition |
| --- | --- | --- |
| `must=<target[,target...]>` | Hard allow list. Only listed models are eligible. Parent allow lists continue to apply. | All valid lines contribute; later lines rank earlier. |
| `prefer=<target[,target...]>` | Soft priority among eligible models. Unmentioned eligible models remain fallbacks. | All valid lines contribute; later lines rank earlier. |
| `hub=<label>` | Filter candidates to one hub. A parent hub remains a hard limit for descendants. | Last valid line wins within a file. |
| `model=<id>` | Filter candidates to one model ID. A parent model remains a hard limit for descendants. | Last valid line wins within a file. |
| `routing=none\|auto\|decision` | Output hint for the consuming router; it does not affect filtering or ordering. | Last valid line wins; default `none`. |
| `tag="name"` | Project tag, 1–32 letters, digits or hyphens. | First valid line wins. |
| `color="#RRGGBB"` | Project colour for visual identification. | First valid line wins. |

A target is either a bare model ID, matching that model on any hub, or an exact `hub/model` pair. A catalogue string is split at its first `/`; use `{ hub, model }` objects for model IDs that themselves contain `/`.

### Selection algorithm

1. Normalize the available catalogue and retain its input order.
2. Apply `hub` and `model` filters if present.
3. If any `must` targets exist, remove every candidate that matches none of them.
4. Sort remaining candidates by `prefer` position, then `must` position, then original catalogue order. Later directive lines have higher priority; within a comma list, the left target comes first. Unmentioned candidates follow mentioned ones.
5. Remove duplicate hub/model pairs, keeping the first occurrence.

The result is a whitelist and retry sequence. Each model has a zero-based `priority` matching its index. If the array is empty, no allowed model is available. The parser never silently widens a `must` constraint.

The result shape is `{ meta: { tag, color, routing }, models: [{ priority, hub, model }] }`. `tag` and `color` are `null` when unspecified; `routing` defaults to `none`. `none` means use the ordered list directly. `auto` and `decision` let a consumer apply its own request and complexity policy among eligible models. This package never makes that policy decision.

## Directory inheritance

`resolvePrefer` searches `.prefer` in the start directory and its parents, up to 64 levels and across repository boundaries. Files compose by key. Every ancestor's hard limits (`hub`, `model`, and `must`) remain in force: a candidate must satisfy **all** of them. A child can narrow those limits but cannot widen them. A conflicting child limit produces an empty model list. `prefer`, `tag`, `color`, and `routing` take the nearest file that defines them. For `prefer`, that file supplies its whole target list; outer priority lines do not append. Within one file, later `hub`, `model`, or `routing` lines win; the first valid `tag` or `color` line wins. Every diagnostic includes its source path and line.

For example, `/work/.prefer` can contain only `hub=mscopilot`, `tag="corporate"`, and `color="#123456"`. Then `/work/repo/.prefer` can contain `model=sonnet`, `routing=decision`, and its own `color="#AABBCC"`. Resolving inside `/work/repo` returns only `mscopilot/sonnet` if that pair is available. The child colour wins, the tag comes from the parent, and the parent hub lock applies to every descendant.

## Errors and extension keys

Malformed or unsupported lines produce issues; valid lines in the same file still parse for diagnostics. **Any issue makes selection throw with file and line information.** This prevents a broken allow list from widening access. Other configuration formats are outside the public v1 format.

## Security

Do not store secrets in `.prefer`. A repository preference cannot grant access to a model or hub that the caller is not authorized to use. Consumers must apply their own policy before or after ranking, and must classify errors before retrying. An authentication or invalid-input error is not made retryable by this format.
