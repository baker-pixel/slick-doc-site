# Social pipeline

One folder per role. Edge functions check access, load data, call a role and save.

| Folder | Role |
|---|---|
| `strategist/` | Pillars, channel split, budget, angles, topic memory |
| `writer/` | Prompts, caption writing, copy checks |
| `designer/` | Image concepts, brand look, image prompts |
| `publisher/` | Claiming, sending to Post for Me, reconnect and reconcile |
| `analyst/` | Post metrics and what they say worked |

`brief.ts` (what one post is meant to do), `contentTypeMap.ts` and `socialStep.ts` are shared and stay here. QA and feedback helpers are used outside social too, so they live in `../copy/`.
