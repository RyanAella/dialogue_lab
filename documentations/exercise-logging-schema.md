# Exercise Logging Schema (Unified)

Design note for a unified logging format across all exercise types of
Dialogue Lab: simulations, transformations, and the allyship study.

Status: **Design** – implementation happens after the Bachelor thesis edition
is frozen and in the field. The allyship study branch of `save_dialogue.php`
is already live and follows this schema (type `allyship-study`).

## 1. Goal

One self-describing record format per completed exercise, so that analysis
never has to join data against frontend files (`situations.json`, scenario
`.txt` files) to interpret a record. Every record carries its own exercise
id, category, response, and feedback.

## 2. The core schema (all types)

```jsonc
{
  "type": "simulation | transformation | allyship-study",
  "exercise_id": "<stable id, e.g. 'difficulties', 'ich_botschaft_3', 'S01'>",
  "category": "<content classification, see per-type notes>",
  "vp_id": "<participant id or null for anonymous lab use>",
  "condition": "<study | practice | null>",
  "response": { /* type-specific, see section 3 */ },
  "feedback": { /* LLM output or null when none was given */ },
  "timestamp": "<ISO 8601>",
  "_uploadMetadata": { "uploadedAt": "...", "origin": "...", "ip": "...", "token": "..." }
}
```

Shared invariants:

- `type` decides how `response` and `feedback` are shaped (discriminated union).
- `feedback` is **always present**, `null` when no feedback was given
  (control group, practice condition, failed LLM call). Missing feedback is
  information, never an absence of data.
- Identifiers are sanitized to `[A-Za-z0-9-_]` before use in file names.
- One file per completed exercise, never per message.

## 3. Per-type shapes

### simulation

Multi-turn roleplay with partner/mentor (e.g. `difficulties`, `reporting`).

```jsonc
"exercise_id": "difficulties",
"category": "Frühzeitiges Melden bei Schwierigkeiten",  // scenario title
"response": {
  "messages": [ { "role": "...", "content": "...", "timestamp": "..." }, ... ]
},
"feedback": { "mentorSummary": "..." }   // mentor/coach output, if any
```

- Logged once per **completed conversation**, not per turn.
- Replaces today's dialogue format: `conversationId` becomes an internal
  detail (`response.messages` keeps it as `conversationId` field), the
  record itself is what analysis consumes.

### transformation

Rewriting exercises (Ich-Botschaft, positive Unterstellung).

```jsonc
"exercise_id": "ich_botschaft_3",
"category": "Ich-Botschaft",             // the trained skill
"response": {
  "source": "<original statement shown to the user>",
  "transformed": "<user's rewritten version>"
},
"feedback": null                          // currently no LLM feedback in lab mode
```

- The **pair** (source, transformed) is the analysis object; never store the
  rewrite alone.
- One record per statement, or one record per exercise session with an
  array of pairs – to be decided at implementation time; pairs-array is
  preferred (fewer files, session context preserved).

### allyship-study (live today)

Single-response bystander-intervention exercise. Already implemented in
`studyController.js` + the study branch of `save_dialogue.php`:

```jsonc
"exercise_id": "S01",
"category": "Unterbrechen",               // discrimination category from prompt knowledge base
"response": { "text": "<user's verbatim answer>" },
"feedback": { "text": "<LLM feedback>" }  // null in practice condition
```

Current field mapping for compatibility: `situation_id` == `exercise_id`,
`evaluation` == `feedback.text`, `response` is a plain string. These are
aliases, not divergences; the unified backend accepts both and writes the
canonical shape.

## 4. Backend plan

`save_dialogue.php` keeps a single logging endpoint and branches on `type`:

1. Shared security layers (unchanged): origin allowlist, rate limit, payload cap.
2. `type` whitelist: `simulation`, `transformation`, `allyship-study`.
3. Per-type validation of the discriminated `response` shape.
4. Storage: one JSON file per record in `dialogue_logs/`:
   `{type}_{exercise_id}_{vp|anon}_{YYYY-MM-DD_HH-MM-SS}.json`
5. The legacy dialogue branch (conversationId format) stays accepted during a
   migration window so deployed older frontends keep working; removal is a
   separate cleanup with a version note in the changelog.

## 5. Migration steps (after thesis freeze)

1. Backend: add `simulation` and `transformation` branches (validation only,
   storage identical to the study branch).
2. `dataLogger.js`: emit unified records instead of the dialogue envelope;
   keep the offline queue/retry logic unchanged.
3. `scenario.js` / transformation flow: attach `exercise_id` + `category`
   (from `### META ###` title) to every queued record.
4. Export/CSV tooling: regenerate headers from the unified fields
   (`conversationId,role,timestamp,content` → type-specific columns).
5. Deploy backend first, then frontend (backend is backward compatible).
6. Changelog: `feat(logging): unified exercise record schema`.
