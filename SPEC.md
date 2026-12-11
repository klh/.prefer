# `.prefer` format, version 1

## Purpose

A `.prefer` file records repository-level model selection intent. An application supplies the models it currently serves and gets an ordered list of eligible candidates. The application remains responsible for authorization, health checks, actual requests, retry classification, and recording why a fallback occurred.

The file is UTF-8. Each nonempty line is `key=value`; surrounding spaces are allowed. Lines beginning with `#` after optional whitespace are comments. Use full-line comments. No inline comment or escape syntax is defined.

## Keys

| Key | Meaning | Repetition |
| --- | --- | --- |
| `must=<target[,target...]>` | Hard allow list within the effective file. Only listed models are eligible. | All valid lines contribute; later lines rank earlier. |
| `prefer=<target[,target...]>` | Soft priority among eligible models. Unmentioned eligible models remain fallbacks. | All valid lines contribute; later lines rank earlier. |
| `hub=<label>` | Filter candidates to one hub. A child can replace a parent's hub. | Last valid line wins within a file. |
| `model=<id>` | Filter candidates to one model ID. A child can replace a parent's model. | Last valid line wins within a file. |
| `routing=none\|auto\|decision` | Output hint for the consuming router; it does not affect filtering or ordering. | Last valid line wins; default `none`. |
| `tag="name"` | Project tag, 1–32 letters, digits or hyphens. | First valid line wins. |
| `color="#RRGGBB"` | Project colour for visual identification. | First valid line wins. |

A target is either a bare model pattern, matching that model on any hub, or a `hub/model` pattern. The keys `hub`, `model`, `must`, and `prefer` support `*` as a wildcard for zero or more characters. A pattern must match the **whole** hub or model name; `openai/gpt-6*-sol` matches `openai/gpt-6-sol` and `openai/gpt-6.2-sol`, but not `other/gpt-6.2-sol` or `openai/gpt-6.2-sol-extra`. In a `hub/model` target, the hub and model patterns are matched separately, so a hub wildcard does not consume the separator. Other glob syntax and escapes are not defined. A catalogue string is split at its first `/`; use `{ hub, model }` objects for model IDs that themselves contain `/`.

### Selection algorithm

1. Normalize the available catalogue and retain its input order.
2. Apply `hub` and `model` filters if present.
3. If any `must` targets exist, remove every candidate that matches none of them.
4. Sort remaining candidates by `prefer` position, then `must` position, then original catalogue order. Later directive lines have higher priority; within a comma list, the left target comes first. Unmentioned candidates follow mentioned ones.
5. Remove duplicate hub/model pairs, keeping the first occurrence.

The result is a whitelist and retry sequence. Each model has a zero-based `priority` matching its index. If the array is empty, no allowed model is available. The parser never silently widens a `must` constraint.

The result shape is `{ meta: { tag, color, routing }, models: [{ priority, hub, model }] }`. `tag` and `color` are `null` when unspecified; `routing` defaults to `none`. `none` means use the ordered list directly. `auto` and `decision` let a consumer apply its own request and complexity policy among eligible models. This package never makes that policy decision.

## Directory inheritance

`resolvePrefer` searches `.prefer` in the start directory and its parents, up to 64 levels and across repository boundaries. Files compose by key: the **nearest file defining a key wins**. A child that sets `hub` replaces the parent's hub; a child that sets `must` replaces the parent's whole allow list. The same rule applies to `model`, `prefer`, `routing`, `tag`, and `color`. If a child omits a key, it inherits that key from the nearest parent that defines it. Within one file, later `hub`, `model`, or `routing` lines win; the first valid `tag` or `color` line wins. All `must` or `prefer` lines in the winning file contribute, with later lines ranked earlier. Every diagnostic includes its source path and line.

For example, `/work/.prefer` can contain only `hub=mscopilot`, `tag="corporate"`, and `color="#123456"`. Then `/work/repo/.prefer` can contain `model=sonnet`, `routing=decision`, and its own `color="#AABBCC"`. Resolving inside `/work/repo` returns only `mscopilot/sonnet` if that pair is available. The child colour wins and the tag and hub come from the parent. If the child also sets `hub=cloud`, its hub replaces `mscopilot` while the inherited tag still applies.

## Errors and extension keys

Malformed or unsupported lines produce issues; valid lines in the same file still parse for diagnostics. **Any issue makes selection throw with file and line information.** This prevents a broken allow list from widening access. Other configuration formats are outside the public v1 format.

## Security

Do not store secrets in `.prefer`. A repository preference cannot grant access to a model or hub that the caller is not authorized to use. Because children can override parents, a parent `.prefer` is a default, not an unbreakable organization policy. Consumers needing a corporate restriction must enforce it separately. Consumers must classify errors before retrying; an authentication or invalid-input error is not made retryable by this format.
