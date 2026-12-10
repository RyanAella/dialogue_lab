#!/usr/bin/env node
/**
 * Post-hoc reaction scoring for the allyship-bystander study.
 *
 * Reads session JSON files (as saved by save_dialogue.php on kite2), sends every
 * allyship reaction through the scoring prompt (prompts/survey/scoring_prompt.txt)
 * and writes two CSV exports:
 *
 *   scores_all.csv          - one row per scored reaction (all groups, all positions)
 *   scores_first_last.csv   - only the first and last situation per session (Julie)
 *
 * Provider (default): the study's own hardened proxy chat.php on kite2 - no API
 * key needed. Set SCORING_ENDPOINT and SCORING_ORIGIN to override. The proxy
 * enforces its model whitelist (gpt-4o) and rate limits.
 * Provider (fallback): if OPENAI_API_KEY is set, the script calls
 * api.openai.com directly (model via --model, default gpt-4o).
 *
 * Write-back: with --write-back and DL_SCORING_TOKEN set, every computed score is
 * also merged into the session file on the server via save_dialogue.php
 * (type "allyship-study-score", admin-token protected), so the server-side
 * study_*.json contains the score next to the reaction.
 *
 * IMPORTANT (methods): the aggregation from C1-C4 to a single `score` is
 * PRELIMINARY (mean of C1-C4 for reaction types A and C, only the Ansprache
 * strand per scoring spec; types B, D, E score 0). Confirm the final rule with
 * Julie/Nicola before reporting; the script is re-runnable at any time.
 *
 * Usage:
 *   node tools/score_reactions.mjs <sessions-dir> [--model gpt-4o] [--out <outdir>]
 *   node tools/score_reactions.mjs <sessions-dir> --write-back   (needs DL_SCORING_TOKEN)
 *   OPENAI_API_KEY=sk-... node tools/score_reactions.mjs <sessions-dir> [...]
 *
 * sessions-dir: folder containing study_<vp>_<timestamp>.json session files.
 * A scoring cache (.scoring_cache.json in the out dir) makes re-runs cheap.
 */

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCORING_PROMPT = readFileSync(join(ROOT, "prompts", "survey", "scoring_prompt.txt"), "utf8");
const SITUATIONS = JSON.parse(readFileSync(join(ROOT, "scenarios", "survey", "situations.json"), "utf8"));
const SITUATION_BY_ID = new Map(SITUATIONS.situations.map(s => [s.id, s]));

// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const sessionsDir = args[0];
if (!sessionsDir) {
  console.error("Usage: node tools/score_reactions.mjs <sessions-dir> [--model <model>] [--out <outdir>] [--write-back]");
  process.exit(1);
}
const getOpt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const hasFlag = name => args.includes(name);

const USE_DIRECT = Boolean(process.env.OPENAI_API_KEY);
const API_KEY = process.env.OPENAI_API_KEY || "";
const ENDPOINT = USE_DIRECT
  ? "https://api.openai.com/v1/chat/completions"
  : (process.env.SCORING_ENDPOINT || "https://kite2.site/dialogue_lab/chat.php");
const ORIGIN = process.env.SCORING_ORIGIN || "https://kite2.site";
const MODEL = getOpt("--model", process.env.SCORING_MODEL || "gpt-4o");

const WRITE_BACK = hasFlag("--write-back") || process.env.SCORING_WRITEBACK === "1";
const SCORING_TOKEN = process.env.DL_SCORING_TOKEN || "";
const SAVE_ENDPOINT = process.env.SAVE_ENDPOINT || "https://kite2.site/dialogue_lab/save_dialogue.php";
if (WRITE_BACK && !SCORING_TOKEN) {
  console.error("--write-back requires DL_SCORING_TOKEN (the save_dialogue.php scoring token).");
  process.exit(1);
}

console.log(USE_DIRECT
  ? `Scoring via direct OpenAI API (${MODEL})`
  : `Scoring via chat.php proxy (${ENDPOINT}, model ${MODEL}, Origin: ${ORIGIN})`);
console.log(WRITE_BACK ? `Write-back ON: merging scores into server session files via ${SAVE_ENDPOINT}` : "Write-back OFF (local CSV only)");

const OUT_DIR = getOpt("--out", join(sessionsDir, "scores"));
mkdirSync(OUT_DIR, { recursive: true });
const CACHE_PATH = join(OUT_DIR, ".scoring_cache.json");
const cache = existsSync(CACHE_PATH) ? JSON.parse(readFileSync(CACHE_PATH, "utf8")) : {};

// ---------------------------------------------------------------------------

function parseSessionFile(text) {
  // Robust against a single record, an array of records, or JSONL.
  const trimmed = text.trim();
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return trimmed.split(/\n+/).filter(Boolean).map(line => JSON.parse(line));
  }
}

function isValidLevel(v) {
  return v === -1 || v === 0 || v === 1 || v === 2;
}

function computeScore(typ, c) {
  // PRELIMINARY aggregation rule - confirm with Julie/Nicola before reporting.
  if ((typ === "A" || typ === "C") && [c.c1, c.c2, c.c3, c.c4].every(isValidLevel)) {
    return Math.round(((c.c1 + c.c2 + c.c3 + c.c4) / 4) * 100) / 100;
  }
  return 0;
}

function extractJson(text) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try { return JSON.parse(match[0]); } catch { /* fall through */ }
  }
  return null;
}

async function callScoringApi(record) {
  const situation = SITUATION_BY_ID.get(record.situation_id);
  if (!situation) throw new Error(`Unknown situation_id: ${record.situation_id}`);
  const prompt = SCORING_PROMPT
    .replaceAll("{{Kategorie}}", situation.category)
    .replaceAll("{{Situation}}", situation.text)
    .replaceAll("{{Reaktion der Vpn}}", record.response || "");

  const headers = { "Content-Type": "application/json" };
  if (USE_DIRECT) headers["Authorization"] = `Bearer ${API_KEY}`;
  else headers["Origin"] = ORIGIN; // chat.php origin allowlist (CLI sends none by default)

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!res.ok) {
      if (attempt < maxAttempts && (res.status >= 500 || res.status === 429)) {
        await new Promise(r => setTimeout(r, 2000 * attempt));
        continue;
      }
      throw new Error(`API ${res.status}: ${await res.text()}`);
    }
    const data = await res.json();
    const parsed = extractJson(data.choices?.[0]?.message?.content || "");
    if (!parsed) {
      if (attempt < maxAttempts) continue;
      throw new Error(`Unparseable scoring output for ${record.situation_id}`);
    }
    const typ = String(parsed.reaktionstyp || "").toUpperCase();
    if (!["A", "B", "C", "D", "E"].includes(typ)) throw new Error(`Invalid reaktionstyp: ${parsed.reaktionstyp}`);
    const toLevel = v => (v === null || v === undefined || !isValidLevel(v)) ? null : v;
    const coded = {
      reaktionstyp: typ,
      c1: toLevel(parsed.c1), c2: toLevel(parsed.c2), c3: toLevel(parsed.c3), c4: toLevel(parsed.c4),
      konfrontationsstil: parsed.konfrontationsstil || null,
      bemerkung: parsed.bemerkung || "",
    };
    return { ...coded, score: computeScore(typ, coded) };
  }
  throw new Error("unreachable");
}

async function writeBackScore(record, coded) {
  // Merges the score into the server-side session file via save_dialogue.php
  // (type "allyship-study-score"; requires the X-Scoring-Token).
  const payload = {
    type: "allyship-study-score",
    session_id: record.session_id,
    situation_id: record.situation_id,
    score: coded.score,
    reaktionstyp: coded.reaktionstyp,
    c1: coded.c1, c2: coded.c2, c3: coded.c3, c4: coded.c4,
    konfrontationsstil: coded.konfrontationsstil,
    bemerkung: coded.bemerkung,
  };
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetch(SAVE_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": ORIGIN,             // origin allowlist (CLI sends none by default)
        "X-Scoring-Token": SCORING_TOKEN,  // separate from the admin token
      },
      body: JSON.stringify(payload),
    });
    if (res.ok) return;
    if (attempt < maxAttempts && (res.status >= 500 || res.status === 429)) {
      await new Promise(r => setTimeout(r, 2000 * attempt));
      continue;
    }
    throw new Error(`Write-back ${res.status}: ${await res.text()}`);
  }
  throw new Error("unreachable");
}

// ---------------------------------------------------------------------------

const csvEscape = v => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
const toCsv = rows => rows.map(r => r.map(csvEscape).join(",")).join("\n");

async function main() {
  const files = readdirSync(sessionsDir).filter(f => f.endsWith(".json") && !f.startsWith("."));
  console.log(`Found ${files.length} session file(s) in ${sessionsDir}`);

  const rows = [];
  let scored = 0, cached = 0, failed = 0, writtenBack = 0, writeBackFailed = 0;

  for (const file of files) {
    let records;
    try {
      records = parseSessionFile(readFileSync(join(sessionsDir, file), "utf8"));
    } catch (err) {
      console.error(`SKIP ${file}: ${err.message}`);
      failed++;
      continue;
    }
    // Only allyship reactions, not knowledge-quiz answers (category "Wissensfrage").
    const reactions = records.filter(r =>
      r.type === "allyship-study" && r.category && r.category !== "Wissensfrage" && r.response);

    const order = reactions[0]?.situation_order || [];
    for (let i = 0; i < reactions.length; i++) {
      const r = reactions[i];
      // Position per the participant's randomized order (1-based).
      const position = order.length ? order.indexOf(r.situation_id) + 1 : i + 1;
      const cacheKey = `${r.session_id || file}|${r.situation_id}`;
      let coded;
      if (cache[cacheKey]) {
        coded = cache[cacheKey];
        cached++;
      } else {
        try {
          coded = await callScoringApi(r);
          cache[cacheKey] = coded;
          scored++;
          writeFileSync(CACHE_PATH, JSON.stringify(cache)); // checkpoint per call
          await new Promise(res => setTimeout(res, 300)); // be gentle to rate limits
        } catch (err) {
          console.error(`FAIL ${file} ${r.situation_id}: ${err.message}`);
          failed++;
          continue;
        }
      }

      if (WRITE_BACK) {
        try {
          await writeBackScore(r, coded);
          writtenBack++;
          await new Promise(res => setTimeout(res, 300)); // be gentle to rate limits
        } catch (err) {
          console.error(`WRITE-BACK FAIL ${r.session_id} ${r.situation_id}: ${err.message}`);
          writeBackFailed++;
        }
      }

      const sessionComplete = order.length > 0 && reactions.length === order.length;
      // "Last" = last situation the participant actually completed, not the planned
      // last one: dropouts would otherwise never get an is_last row.
      const positions = reactions.map((rr, ri) => order.length ? order.indexOf(rr.situation_id) + 1 : ri + 1);
      const isLast = position === Math.max(...positions);
      const isFirst = position === 1;
      rows.push({
        vp_id: r.vp_id, session_id: r.session_id, condition: r.condition,
        position, situation_id: r.situation_id,
        is_first: isFirst ? 1 : 0, is_last: isLast ? 1 : 0, session_complete: sessionComplete ? 1 : 0,
        reaktionstyp: coded.reaktionstyp, c1: coded.c1, c2: coded.c2, c3: coded.c3, c4: coded.c4,
        konfrontationsstil: coded.konfrontationsstil, score: coded.score, bemerkung: coded.bemerkung,
        reaction: r.response, llm_feedback: r.evaluation || "",
      });
    }
  }

  rows.sort((a, b) => String(a.session_id).localeCompare(String(b.session_id)) || a.position - b.position);
  const header = Object.keys(rows[0] || { vp_id: "" });

  writeFileSync(join(OUT_DIR, "scores_all.csv"), toCsv([header, ...rows.map(r => header.map(h => r[h]))]));
  const firstLast = rows.filter(r => r.is_first || r.is_last);
  writeFileSync(join(OUT_DIR, "scores_first_last.csv"), toCsv([header, ...firstLast.map(r => header.map(h => r[h]))]));

  console.log(`Scored: ${scored}, from cache: ${cached}, failed: ${failed}`);
  if (WRITE_BACK) console.log(`Written back to server: ${writtenBack}, write-back failures: ${writeBackFailed}`);
  console.log(`Written: ${join(OUT_DIR, "scores_all.csv")} (${rows.length} rows)`);
  console.log(`Written: ${join(OUT_DIR, "scores_first_last.csv")} (${firstLast.length} rows)`);
}

main().catch(err => { console.error(err); process.exit(1); });
