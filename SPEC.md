# `.prefer` format, version 1

## Purpose

A `.prefer` file records repository-level model selection intent. An application supplies the models it currently serves and gets an ordered list of eligible candidates. The application remains responsible for authorization, health checks, actual requests, retry classification, and recording why a fallback occurred.

The file is UTF-8. Each nonempty line is `key=value`; surrounding spaces are allowed. Lines beginning with `#` after optional whitespace are comments. Use full-line comments. No inline comment or escape syntax is defined.

## Keys

| Key | Meaning | Repetition |
| --- | --- | --- |
| `must=<target[,target...]>` | Hard allow list. Only listed models are eligible. | All valid lines contribute; later lines rank earlier. |
| `prefer=<target[,target...]>` | Soft priority among eligible models. Unmentioned eligible models remain fallbacks. | All valid lines contribute; later lines rank earlier. |
| `hub=<label>` | Filter candidates to one hub. | Last valid line wins. |
| `model=<id>` | Filter candidates to one model ID. | Last valid line wins. |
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

`resolvePrefer` searches `.prefer` in the start directory and its parents, up to 64 levels and across repository boundaries. The nearest file defining a key wins. For `must` and `prefer`, the nearest file with at least one valid line for that key supplies the whole target list; outer lines do not append. For `hub` and `model`, the last valid line within the winning file wins. `tag` and `color` use their first valid line within the winning file. Every diagnostic includes its source path and line.

## Errors and extension keys

Malformed or unsupported lines produce issues; valid lines in the same file still parse for diagnostics. **Any issue makes selection throw with file and line information.** This prevents a broken allow list from widening access. Other configuration formats are outside the public v1 format.

## Security

Do not store secrets in `.prefer`. A repository preference cannot grant access to a model or hub that the caller is not authorized to use. Consumers must apply their own policy before or after ranking, and must classify errors before retrying. An authentication or invalid-input error is not made retryable by this format.
