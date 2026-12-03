/**
 * @module StudyController
 * Study flow for the allyship-bystander edition.
 * Activated in app.js when DIALOGUE_LAB_CONFIG.MODE === "allyship-only".
 *
 * URL: https://ryanaella.github.io/dialogue_lab/allyship-bystander/?id=<SoSci-ID>&mode=study|practice
 *
 * Flow per specification:
 *   Load:        greeting (fixed wording) -> situation 1
 *   Per answer:  study:   "Vielen Dank für Ihre Antwort." + LLM output
 *                practice: "Vielen Dank für Ihre Antwort."
 *   Then:        next situation (all situations, randomized order) or completion screen.
 */

import { API } from "../services/api.js";
import { APP_CONFIG } from "../core/config.js";

const STUDY_CONFIG = {
  SITUATIONS_URL: "scenarios/survey/situations.json",
  EVAL_PROMPT_URL: "prompts/survey/feedback_prompt.txt",
  PARAM_ID: "id",
  PARAM_CONDITION: "mode",
  CONDITIONS: { STUDY: "study", PRACTICE: "practice" },
  DEFAULT_CONDITION: "practice",
  ID_PATTERN: /^[A-Za-z0-9\-_]{3,64}$/,
  MIN_RESPONSE_LENGTH: 2,

  WELCOME_HTML: `
    <h1 class="text-2xl md:text-3xl font-bold text-slate-800 mb-6">Herzlich willkommen zum Situationstraining!</h1>
    <p class="text-slate-600 leading-relaxed mb-4">Im Folgenden werden Sie verschiedene Alltagssituationen lesen.
    Stellen Sie sich jeweils vor, dass Sie selbst Teil der Situation sind und das Geschehen beobachten.</p>
    <p class="text-slate-600 leading-relaxed mb-4">Bitte lesen Sie jede Situation aufmerksam durch und formulieren
    Sie anschließend in wörtlicher Rede, was Sie in dieser Situation sagen würden.</p>
    <p class="text-slate-600 leading-relaxed mb-8">Die Bearbeitung dauert etwa 15 bis 20 Minuten. Bitte schließen
    Sie das Browserfenster nicht, bis die Studie abgeschlossen ist.</p>
    <button id="allyship-start" type="button"
      class="bg-blue-600 hover:bg-blue-700 text-white px-8 py-3.5 rounded-xl font-bold text-sm shadow-lg transition-all active:scale-95">
      Training starten
    </button>`,

  GREETING_HTML: `
    <p class="text-slate-500 text-sm leading-relaxed mb-8">Sie werden nun mit einer Reihe von alltagsnahen
    Situationen konfrontiert. Bitte lesen Sie die Situation durch und formulieren Sie in wörtlicher Rede,
    was Sie als Beobachter*in dieser Situation sagen würden.</p>
    <p class="mb-5"><strong>Bitte beginnen Sie jetzt mit folgender Situation:</strong></p>`,

  NEXT_SITUATION_HTML: `<p class="mb-6"><strong>Bitte schreiten Sie nun mit der nächsten Situation fort.</strong></p>`,

  MISSING_ID_HTML: `
    <p><strong>Bitte starten Sie die Anwendung über den Fragebogen.</strong></p>
    <p>Ohne gültige Teilnahme-ID kann die Anwendung nicht gestartet werden.</p>`,

  COMPLETION_HTML: `
    <p><strong>Sie haben die Aufgabe nun abgeschlossen.</strong></p>
    <p>Bitte schließen Sie jetzt dieses Browserfenster und kehren zum
    Fragebogen von vorher zurück. Dort werden Sie noch eine letzte Situation
    bearbeiten und weitere Fragen zu sich selbst beantworten.</p>`,

  COMPLETION_STUDY_HTML: `
    <p><strong>Sie haben die Übung nun abgeschlossen.</strong></p>
    <p>Bitte schließen Sie nun dieses Browserfenster und kehren zum
    Fragebogen von vorher zurück. Dort werden Sie noch eine letzte Situation
    bearbeiten und weitere Fragen zu sich selbst beantworten.</p>`,
};

const StudyState = {
  vpId: null,
  sessionId: null,
  condition: STUDY_CONFIG.DEFAULT_CONDITION,
  conditionFallback: false,
  situations: [],
  situationOrder: [],
  currentIndex: 0,
  evalPrompt: "",
  results: [], // { situationId, response, evaluation|null, timestamp }
};

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

function initParams() {
  const params = new URLSearchParams(window.location.search);
  const rawId = params.get(STUDY_CONFIG.PARAM_ID);
  const rawCondition = params.get(STUDY_CONFIG.PARAM_CONDITION);

  if (!rawId || !STUDY_CONFIG.ID_PATTERN.test(rawId)) return false;
  StudyState.vpId = rawId;
  // Berlin local time, ISO-like, filesystem-safe: vpId_YYYY-MM-DD_HH-MM-SS
  StudyState.sessionId = rawId + "_" + new Date()
      .toLocaleString("sv-SE", { timeZone: "Europe/Berlin" })
      .replace(/[: ]/g, "-");

  if (Object.values(STUDY_CONFIG.CONDITIONS).includes(rawCondition)) {
    StudyState.condition = rawCondition;
  } else {
    StudyState.condition = STUDY_CONFIG.DEFAULT_CONDITION;
    StudyState.conditionFallback = true;
  }
  return true;
}

function shuffle(array) {
  const copy = array.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// ---------------------------------------------------------------------------
// UI helpers (render into the existing main container, hide lab UI)
// ---------------------------------------------------------------------------

function hideLabUI() {
  document.querySelectorAll("aside, .sidebar-section, footer.input-area").forEach(el => {
    el.style.display = "none";
  });
}

function renderScreen(html, opts = {}) {
  const main = document.querySelector(".chat-main-container");
  main.innerHTML = `
    <div class="max-w-3xl mx-auto px-8 md:px-14">
      ${opts.progress ? `
      <div class="sticky top-0 z-20 -mx-2 px-2 bg-white pt-6 pb-4 shadow-[0_10px_16px_-14px_rgba(15,23,42,0.35)]">
        ${opts.progress}
      </div>` : ""}
      <div class="py-8 md:py-10">
        <div class="bg-white border border-slate-200 rounded-2xl shadow-sm p-8 md:p-12">${html}</div>
      </div>
    </div>`;
  if (opts.focusId) document.getElementById(opts.focusId)?.focus();
  window.scrollTo({ top: 0 });
}

function progressHtml() {
  const total = StudyState.situations.length;
  const current = Math.min(StudyState.currentIndex + 1, total);
  const percent = Math.round((current / total) * 100);
  return `
    <div>
      <div class="flex items-center justify-between mb-3">
        <span class="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-700 border border-blue-100">
          Situation ${current} von ${total}
        </span>
      </div>
      <div class="h-1.5 bg-slate-100 rounded-full overflow-hidden">
        <div class="h-full bg-blue-600 rounded-full transition-all duration-500" style="width:${percent}%"></div>
      </div>
    </div>`;
}

function situationHtml(situation) {
  return `
    <div class="bg-slate-50 border-l-4 border-blue-600 rounded-r-xl p-6 md:p-7 mb-8">
      <p class="text-slate-700 leading-loose text-[1.05rem]">${situation.text}</p>
    </div>
    <label for="allyship-response" class="block font-semibold mb-3 text-slate-700 text-sm">
      Ihre Antwort (wörtliche Rede):
    </label>
    <textarea id="allyship-response" rows="5"
      class="w-full border border-slate-300 rounded-xl p-4 text-base shadow-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 mb-6 transition"
      placeholder="Was würden Sie sagen?"></textarea>
    <button id="allyship-submit" type="button"
      class="bg-blue-600 hover:bg-blue-700 text-white px-6 py-3.5 rounded-xl font-bold text-sm shadow-lg transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed">
      Antwort abschicken
    </button>`;
}

// ---------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------

function renderSituation(index) {
  StudyState.currentIndex = index;
  const header = index === 0
      ? STUDY_CONFIG.GREETING_HTML
      : STUDY_CONFIG.NEXT_SITUATION_HTML;
  renderScreen(header + situationHtml(StudyState.situations[index]), { progress: progressHtml() });
  document.getElementById("allyship-submit").addEventListener("click", handleSubmitResponse);
}

async function handleSubmitResponse() {
  const textarea = document.getElementById("allyship-response");
  const button = document.getElementById("allyship-submit");
  const response = (textarea.value || "").trim();
  if (response.length < STUDY_CONFIG.MIN_RESPONSE_LENGTH) {
    textarea.focus();
    textarea.classList.add("border-red-400");
    return;
  }
  button.disabled = true;
  button.textContent = "Bitte warten …";

  const situation = StudyState.situations[StudyState.currentIndex];
  let evaluation = null;

  if (StudyState.condition === STUDY_CONFIG.CONDITIONS.STUDY) {
    evaluation = await evaluateResponse(situation, response);
  }

  StudyState.results.push({
    situationId: situation.id,
    response,
    evaluation,
    timestamp: new Date().toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }),
  });
  logSituation(situation, response, evaluation);

  const thanks = `<p class="font-semibold text-slate-800 mb-5">Vielen Dank für Ihre Antwort.</p>`;
  const evalHtml = evaluation
      ? `<div id="allyship-feedback" class="mb-3 inline-flex items-center gap-2">
         <span class="bg-blue-50 border border-blue-100 text-blue-700 px-4 py-1.5 rounded-full text-xs font-medium">✓ Ihr Feedback</span>
       </div>
       <div class="mb-2 p-6 bg-white border border-slate-200 rounded-2xl shadow-sm text-slate-700 leading-loose">${evaluation}</div>`
      : "";

  const nextIndex = StudyState.currentIndex + 1;
  if (nextIndex < StudyState.situations.length) {
    renderScreen(
        thanks + evalHtml +
        `<div class="my-10 border-t border-slate-100"></div>` +
        `<button id="allyship-next" type="button"
        class="bg-blue-600 hover:bg-blue-700 text-white px-8 py-3.5 rounded-xl font-bold text-sm shadow-lg transition-all active:scale-95">
        Weiter zur nächsten Situation
      </button>`,
        { progress: progressHtml() }
    );
    document.getElementById("allyship-next").addEventListener("click", () => renderSituation(nextIndex));
  } else {
    const completionHtml = StudyState.condition === STUDY_CONFIG.CONDITIONS.STUDY
        ? STUDY_CONFIG.COMPLETION_STUDY_HTML
        : STUDY_CONFIG.COMPLETION_HTML;
    renderScreen(thanks + evalHtml + `<div class="my-10 border-t border-slate-100"></div>` + completionHtml, { progress: progressHtml() });
  }

  // Every new screen (including the feedback screen) starts at the top.
  window.scrollTo({ top: 0 });
}

// ---------------------------------------------------------------------------
// LLM evaluation (study condition only)
// ---------------------------------------------------------------------------

async function evaluateResponse(situation, response) {
  // The survey feedback prompt is a self-contained template with
  // placeholders: {{Kategorie}}, {{Situation}}, {{Reaktion der Vpn}}.
  const prompt = StudyState.evalPrompt
      .replaceAll("{{Kategorie}}", situation.category)
      .replaceAll("{{Situation}}", situation.text)
      .replaceAll("{{Reaktion der Vpn}}", response);

  const callConfig = {
    proxyUrl: APP_CONFIG.PROXY_URL,
    model: APP_CONFIG.MODEL,
    temperature: APP_CONFIG.COACH_TEMPERATURE,
  };

  // Transient server errors (e.g. HTTP 500) are retried once before giving up.
  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const data = await API.callChatApi(
          [{ role: "user", content: prompt }],
          callConfig,
      );
      return data ? data.choices[0].message.content : null;
    } catch (error) {
      console.error(`Study evaluation failed (attempt ${attempt}/${maxAttempts}):`, error);
      if (attempt === maxAttempts) return null; // study continues without evaluation
    }
  }
}

// ---------------------------------------------------------------------------
// Logging (kite2.site backend; save_dialogue.php needs the new fields)
// ---------------------------------------------------------------------------

async function logSituation(situation, response, evaluation) {
  const payload = {
    type: "allyship-study",
    vp_id: StudyState.vpId,
    session_id: StudyState.sessionId,
    condition: StudyState.condition,
    condition_fallback: StudyState.conditionFallback,
    situation_id: situation.id,
    category: situation.category,
    situation_order: StudyState.situationOrder,
    response,
    evaluation,
    timestamp: new Date().toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }),
  };
  try {
    await fetch(APP_CONFIG.DATALOGGER_BACKEND, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    console.error("Study logging failed:", error);
  }
}

// ---------------------------------------------------------------------------
// Entry point (called from app.js when MODE === "allyship-only")
// ---------------------------------------------------------------------------

export async function startStudyFlow() {
  hideLabUI();
  if (!initParams()) {
    renderScreen(STUDY_CONFIG.MISSING_ID_HTML);
    return;
  }

  const base = window.DIALOGUE_LAB_CONFIG.BASE_PATH;
  const [situationsRes, promptRes] = await Promise.allSettled([
    fetch(`${base}${STUDY_CONFIG.SITUATIONS_URL}`),
    fetch(`${base}${STUDY_CONFIG.EVAL_PROMPT_URL}`),
  ]);

  if (!situationsRes.value?.ok) {
    renderScreen("<p><strong>Fehler:</strong> Situationen konnten nicht geladen werden.</p>");
    return;
  }
  const data = await situationsRes.value.json();
  StudyState.situations = shuffle(data.situations);
  StudyState.situationOrder = StudyState.situations.map(s => s.id);

  if (StudyState.situations.length === 0) {
    renderScreen("<p><strong>Fehler:</strong> Keine Situationen definiert.</p>");
    return;
  }

  StudyState.evalPrompt = promptRes.value?.ok
      ? await promptRes.value.text()
      : "Du bist ein Feedbackgeber für Übungen zu Allyship und Bystander-Intervention.";

  // Welcome screen first; the first situation starts on its own screen after the start button.
  renderScreen(STUDY_CONFIG.WELCOME_HTML);
  document.getElementById("allyship-start")?.addEventListener("click", () => {
    renderSituation(0);
  });
}