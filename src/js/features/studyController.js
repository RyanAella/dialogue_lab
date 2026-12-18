
/**
 * @module StudyController
 * Study flow for the allyship-bystander edition.
 * Activated in app.js when DIALOGUE_LAB_CONFIG.MODE === "allyship-only".
 *
 * URL: https://ryanaella.github.io/dialogue_lab/allyship-bystander/?id=<SoSci-ID>&mode=study|practice
 *
 * Flow per specification:
 *   Load:        greeting (fixed wording) -> situation 1
 *   Per answer:  study:          "Vielen Dank für Ihre Antwort." + LLM output
 *                study-no: "Vielen Dank für Ihre Antwort." (no LLM call)
 *   Then:        next situation (all situations, randomized order) or completion screen.
 *
 * Experimental group (allyship situations): conditions "study" (with LLM
 * feedback) and "study-no" (same flow, no feedback -> isolates the
 * feedback effect). Control group ("practice"): knowledge quiz instead.
 * Practice / control condition: instead of the allyship situations, participants
 * work through general knowledge questions (scenarios/survey/knowledge_questions.json),
 * same UI flow (welcome screen, one question per screen, sticky progress bar,
 * next button), no LLM feedback. Question order is FIXED (no randomization),
 * all wording per the instrument specification (Allgemeinwissensquiz prompt).
 * Logged with the same session envelope (category "Wissensfrage", question ids
 * in the situation_order field).
 */

import { API } from "../services/api.js";
import { APP_CONFIG } from "../core/config.js";

const STUDY_CONFIG = {
  SITUATIONS_URL: "scenarios/survey/situations.json",
  KNOWLEDGE_QUESTIONS_URL: "scenarios/survey/knowledge_questions.json",
  EVAL_PROMPT_URL: "prompts/survey/feedback_prompt.txt",
  PARAM_ID: "id",
  PARAM_CONDITION: "mode",
  CONDITIONS: { STUDY: "study", STUDY_NOFEEDBACK: "study-no", PRACTICE: "practice" },
  DEFAULT_CONDITION: "practice",
  ID_PATTERN: /^[A-Za-z0-9\-_]{3,64}$/,
  MIN_RESPONSE_LENGTH: 2,
  COMPLETION_CODE_PREFIX: "AL",

  WELCOME_HTML: `
    <h1 class="text-2xl md:text-3xl font-bold text-slate-800 mb-6">Herzlich Willkommen!</h1>
    <p class="text-slate-600 leading-relaxed mb-4">Im Folgenden werden Sie verschiedene Alltagssituationen lesen.
    Stellen Sie sich jeweils vor, dass Sie selbst Teil der Situation sind und das Geschehen beobachten.</p>
    <p class="text-slate-600 leading-relaxed mb-4">Bitte lesen Sie jede Situation aufmerksam durch und formulieren
    Sie anschließend in wörtlicher Rede, was Sie in dieser Situation sagen würden.</p>
    <p class="text-slate-600 leading-relaxed mb-8">Die Bearbeitung dauert etwa 15 bis 20 Minuten. Bitte schließen
    Sie den Tab nicht, bis die Studie abgeschlossen ist.</p>
    <button id="allyship-start" type="button"
      class="bg-blue-600 hover:bg-blue-700 text-white px-8 py-3.5 rounded-xl font-bold text-sm shadow-lg transition-all active:scale-95">
      Training starten
    </button>`,

  WELCOME_CONTROL_HTML: `
    <h1 class="text-2xl md:text-3xl font-bold text-slate-800 mb-6">Herzlich Willkommen!</h1>
    <p class="text-slate-600 leading-relaxed mb-4">Sie werden nun ein paar Fragen zu allgemeinem Wissen
    beantworten. Es kommt nicht darauf an, alles genau zu wissen: Schreiben Sie so gut es geht,
    wie Sie es sich erklären. Bitte nutzen Sie keine Hilfsmittel.</p>
    <p class="text-slate-600 leading-relaxed mb-4">Schreiten Sie nun mit der ersten Frage fort und
    beantworten Sie die Fragen über die Texteingabe sorgfältig und in wenigen Sätzen.</p>
    <p class="text-slate-600 leading-relaxed mb-8">Bitte schließen Sie den Tab nicht, bis die Studie abgeschlossen ist.</p>
    <button id="allyship-start" type="button"
      class="bg-blue-600 hover:bg-blue-700 text-white px-8 py-3.5 rounded-xl font-bold text-sm shadow-lg transition-all active:scale-95">
      Bearbeitung starten
    </button>`,

  GREETING_HTML: `
    <p class="text-slate-500 text-sm leading-relaxed mb-8">Sie werden nun mit einer Reihe von alltagsnahen
    Situationen konfrontiert. Bitte lesen Sie die Situation durch und formulieren Sie in wörtlicher Rede,
    was Sie als Beobachter*in dieser Situation sagen würden.</p>
    <p class="mb-5"><strong>Bitte beginnen Sie jetzt mit folgender Situation:</strong></p>`,

  // Verbatim per instrument specification: the continue sentence after thanks
  // and feedback is carried by the continue button of the feedback screen.
  CONTINUE_NEXT_SITUATION_HTML: `Bitte schreiten Sie nun mit der nächsten Situation fort.`,
  CONTINUE_NEXT_QUESTION_HTML: `Bitte schreiten Sie mit der nächsten Frage fort.`,

  MISSING_ID_HTML: `
    <p><strong>Bitte starten Sie die Anwendung über den Fragebogen.</strong></p>
    <p>Ohne gültige Teilnahme-ID kann die Anwendung nicht gestartet werden.</p>`,

  COMPLETION_HTML: `
    <p><strong>Sie haben die Aufgabe nun abgeschlossen.</strong></p>
    <p>Bitte schließen Sie nun diesen Tab und kehren zum Fragebogen zum Abschluss der Studie zurück.</p>
`,

  COMPLETION_STUDY_HTML: `
    <p><strong>Sie haben die Übung nun abgeschlossen.</strong></p>
    <p>Bitte schließen Sie nun diesen Tab und kehren zum Fragebogen zum Abschluss der Studie zurück.</p>
`,

  COMPLETION_NOFEEDBACK_HTML: `
    <p><strong>Sie haben die Aufgabe nun abgeschlossen.</strong></p>
    <p>Bitte schließen Sie nun diesen Tab und kehren zum Fragebogen zum Abschluss der Studie zurück.</p>
`,
};

const StudyState = {
  vpId: null,
  sessionId: null,
  completionCode: null,
  condition: STUDY_CONFIG.DEFAULT_CONDITION,
  conditionFallback: false,
  situations: [],
  situationOrder: [],
  currentIndex: 0,
  questions: [],
  questionOrder: [],
  currentQuestionIndex: 0,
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
  // Legacy alias: links distributed before the rename may still say
  // 'study-nofeedback'; map them to the new name instead of
  // falling back to the default condition (wrong group assignment).
  if (rawCondition === 'study-nofeedback') rawCondition = 'study-no';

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
  document.querySelectorAll("aside, header, .sidebar-section, footer.input-area").forEach(el => {
    el.style.display = "none";
  });
  // Neutral browser tab title: participants see "Online-Studie" instead of
  // the app's "Gesprächstraining" branding, which would be misleading
  // especially for the control group (knowledge quiz).
  document.title = "Online-Studie";

  // Constant layout width: always reserve scrollbar space on the study
  // scroll container so content does not reflow between screens
  // (situation pages scroll, short thanks/feedback pages do not).
  const scrollMain = document.querySelector(".chat-main-container");
  if (scrollMain) {
    scrollMain.style.overflowY = "scroll";
    scrollMain.style.scrollbarGutter = "stable";
  }

  // Also reserve space at window level: some layouts scroll the page
  // (html/body) instead of the container, which shifts content the same way.
  document.documentElement.style.scrollbarGutter = "stable";
  document.body.style.overflowY = "scroll";
}

// Completion code, same scheme as cyberball: prefix + 5 characters
// from a confusion-safe alphabet (no I, O, 0, 1). Generated once per
// session when the completion screen is shown.
function generateCompletionCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return STUDY_CONFIG.COMPLETION_CODE_PREFIX + "-" + code;
}

function completionCodeHtml(code) {
  return `
    <div class="mt-8 p-6 bg-blue-50 border border-blue-200 rounded-2xl text-center">
      <p class="text-slate-600 mb-2">Ihr Bestätigungscode:</p>
      <p class="text-2xl font-bold tracking-widest text-slate-800 mb-3">${code}</p>
      <button type="button"
        class="mb-3 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-semibold transition-all active:scale-95"
        onclick="navigator.clipboard.writeText(this.previousElementSibling.textContent.trim()).then(()=>{this.textContent=String.fromCharCode(75,111,112,105,101,114,116,32,8730)}).catch(()=>{this.textContent=String.fromCharCode(75,111,112,105,101,114,101,110,32,110,105,99,104,116,32,109,246,103,108,105,99,104)})">Code kopieren</button>
      <p class="text-sm text-slate-600">Bitte notieren Sie sich den Code oder kopieren Sie ihn in die Zwischenablage – Sie benötigen ihn noch im Fragebogen.</p>
    </div>`;
}

// Logs the completion code so codes entered in the questionnaire can be
// verified against the backend records (same envelope as the other logs).
async function logCompletion(code) {
  const payload = {
    type: "allyship-completion",
    vp_id: StudyState.vpId,
    session_id: StudyState.sessionId,
    condition: StudyState.condition,
    condition_fallback: StudyState.conditionFallback,
    completion_code: code,
    timestamp: new Date().toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }),
  };
  try {
    await fetch(APP_CONFIG.DATALOGGER_BACKEND, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    console.error("Completion code logging failed:", error);
  }
}

function renderScreen(html, opts = {}) {
  // Unhide the app shell once the study flow renders its first screen
  // (see boot rules in index.html; only relevant in allyship mode).
  document.body.classList.add("app-ready");
  const main = document.querySelector(".chat-main-container");
  main.innerHTML = `
    <div class="w-full max-w-3xl mx-auto px-8 md:px-14">
      ${opts.progress ? `
      <div class="sticky top-0 z-20 -mx-2 px-2 bg-white pt-6 pb-4 shadow-[0_10px_16px_-14px_rgba(15,23,42,0.35)]">
        ${opts.progress}
      </div>` : ""}
      <div class="py-8 md:py-10">
        <div class="bg-white border border-slate-200 rounded-2xl shadow-sm p-8 md:p-12">${html}</div>
      </div>
    </div>`;
  if (opts.focusId) document.getElementById(opts.focusId)?.focus();
  main.scrollTop = 0;
}

function progressHtml(label, index, total) {
  const current = Math.min(index + 1, total);
  const percent = Math.round((current / total) * 100);
  return `
    <div>
      <div class="flex items-center justify-between mb-3">
        <span class="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-700 border border-blue-100">
          ${label} ${current} von ${total}
        </span>
      </div>
      <div class="h-1.5 bg-slate-100 rounded-full overflow-hidden">
        <div class="h-full bg-blue-600 rounded-full transition-all duration-500" style="width:${percent}%"></div>
      </div>
    </div>`;
}

function situationProgressHtml() {
  return progressHtml("Situation", StudyState.currentIndex, StudyState.situations.length);
}

function questionProgressHtml() {
  return progressHtml("Frage", StudyState.currentQuestionIndex, StudyState.questions.length);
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
  // The continue sentence lives on the feedback screen's button (per spec);
  // only the very first situation carries the greeting header.
  const header = index === 0 ? STUDY_CONFIG.GREETING_HTML : "";
  renderScreen(header + situationHtml(StudyState.situations[index]), { progress: situationProgressHtml() });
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
    ? `       <p class="mb-3 text-slate-600">Hier ist Ihr Feedback zu Ihrer Antwort. Bitte lesen Sie es sich aufmerksam durch.</p>
       <div class="mb-2 p-6 bg-white border border-slate-200 rounded-2xl shadow-sm text-slate-700 leading-loose whitespace-pre-line">${evaluation}</div>`
    : "";

  const nextIndex = StudyState.currentIndex + 1;
  if (nextIndex < StudyState.situations.length) {
    renderScreen(
      thanks + evalHtml +
      `<div class="my-10 border-t border-slate-100"></div>` +
      `<button id="allyship-next" type="button"
        class="bg-blue-600 hover:bg-blue-700 text-white px-8 py-3.5 rounded-xl font-bold text-sm shadow-lg transition-all active:scale-95">
        ${STUDY_CONFIG.CONTINUE_NEXT_SITUATION_HTML}
      </button>`,
      { progress: situationProgressHtml() }
    );
    document.getElementById("allyship-next").addEventListener("click", () => renderSituation(nextIndex));
  } else {
    const completionHtml = StudyState.condition === STUDY_CONFIG.CONDITIONS.STUDY
      ? STUDY_CONFIG.COMPLETION_STUDY_HTML
      : STUDY_CONFIG.COMPLETION_NOFEEDBACK_HTML;
    StudyState.completionCode = StudyState.completionCode || generateCompletionCode();
    logCompletion(StudyState.completionCode);
    renderScreen(thanks + evalHtml + `<div class="my-10 border-t border-slate-100"></div>` + completionHtml + completionCodeHtml(StudyState.completionCode), { progress: situationProgressHtml() });
  }

  // Every new screen (including the feedback screen) starts at the top.
  document.querySelector(".chat-main-container")?.scrollTo({ top: 0 });
}

// ---------------------------------------------------------------------------
// Knowledge-question flow (practice / control condition)
// Mirrors the situation flow: one question per screen, own welcome screen,
// sticky progress bar, explicit next button, no LLM feedback.
// ---------------------------------------------------------------------------

function questionHtml(question) {
  return `
    <div class="bg-slate-50 border-l-4 border-blue-600 rounded-r-xl p-6 md:p-7 mb-8">
      <p class="text-slate-700 leading-loose text-[1.05rem]">${question.text}</p>
    </div>
    <label for="allyship-response" class="block font-semibold mb-3 text-slate-700 text-sm">
      Ihre Antwort:
    </label>
    <textarea id="allyship-response" rows="5"
      class="w-full border border-slate-300 rounded-xl p-4 text-base shadow-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 mb-6 transition"
      placeholder="Wie erklären Sie sich das?"></textarea>
    <button id="allyship-submit" type="button"
      class="bg-blue-600 hover:bg-blue-700 text-white px-6 py-3.5 rounded-xl font-bold text-sm shadow-lg transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed">
      Antwort abschicken
    </button>`;
}

function renderQuestion(index) {
  StudyState.currentQuestionIndex = index;
  // Fixed question order (per instrument specification, no randomization).
  renderScreen(questionHtml(StudyState.questions[index]), { progress: questionProgressHtml() });
  document.getElementById("allyship-submit").addEventListener("click", handleSubmitKnowledgeResponse);
}

async function handleSubmitKnowledgeResponse() {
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

  const question = StudyState.questions[StudyState.currentQuestionIndex];
  StudyState.results.push({
    questionId: question.id,
    response,
    evaluation: null,
    timestamp: new Date().toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }),
  });
  logKnowledgeQuestion(question, response);

  const thanks = `<p class="font-semibold text-slate-800 mb-5">Danke für Ihre Antwort.</p>`;
  const nextIndex = StudyState.currentQuestionIndex + 1;
  if (nextIndex < StudyState.questions.length) {
    renderScreen(
      thanks +
      `<div class="my-10 border-t border-slate-100"></div>` +
      `<button id="allyship-next" type="button"
        class="bg-blue-600 hover:bg-blue-700 text-white px-8 py-3.5 rounded-xl font-bold text-sm shadow-lg transition-all active:scale-95">
        ${STUDY_CONFIG.CONTINUE_NEXT_QUESTION_HTML}
      </button>`,
      { progress: questionProgressHtml() }
    );
    document.getElementById("allyship-next").addEventListener("click", () => renderQuestion(nextIndex));
  } else {
    StudyState.completionCode = StudyState.completionCode || generateCompletionCode();
    logCompletion(StudyState.completionCode);
    renderScreen(thanks + `<div class="my-10 border-t border-slate-100"></div>` + STUDY_CONFIG.COMPLETION_HTML + completionCodeHtml(StudyState.completionCode), { progress: questionProgressHtml() });
  }

  document.querySelector(".chat-main-container")?.scrollTo({ top: 0 });
}

async function logKnowledgeQuestion(question, response) {
  // Same session envelope as the situation records; the control condition is
  // identifiable via `condition`, the question id replaces the situation id.
  const payload = {
    type: "allyship-study",
    vp_id: StudyState.vpId,
    session_id: StudyState.sessionId,
    condition: StudyState.condition,
    condition_fallback: StudyState.conditionFallback,
    situation_id: question.id,
    category: "Wissensfrage",
    situation_order: StudyState.questionOrder,
    response,
    evaluation: null,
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

  if (StudyState.condition === STUDY_CONFIG.CONDITIONS.PRACTICE) {
    await startKnowledgeFlow(base);
  } else {
    await startAllyshipFlow(base);
  }
}

// ---------------------------------------------------------------------------
// Allyship situation flow (study condition: situations + LLM feedback)
// ---------------------------------------------------------------------------

async function startAllyshipFlow(base) {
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
  // AI disclosure on the welcome screen: only in the feedback condition,
  // appended to the end of the second paragraph, before the first answer.
  const welcomeHtml = StudyState.condition === STUDY_CONFIG.CONDITIONS.STUDY
    ? STUDY_CONFIG.WELCOME_HTML.replace(
        "was Sie in dieser Situation sagen würden.</p>",
        "was Sie in dieser Situation sagen würden. Nach jeder Ihrer Antworten erhalten Sie Rückmeldung, die von einer KI erstellt wird.</p>")
    : STUDY_CONFIG.WELCOME_HTML;
  renderScreen(welcomeHtml);
  document.getElementById("allyship-start")?.addEventListener("click", () => {
    renderSituation(0);
  });
}

// ---------------------------------------------------------------------------
// Knowledge-question flow (practice / control condition)
// ---------------------------------------------------------------------------

async function startKnowledgeFlow(base) {
  const [questionsRes] = await Promise.allSettled([
    fetch(`${base}${STUDY_CONFIG.KNOWLEDGE_QUESTIONS_URL}`),
  ]);

  if (!questionsRes.value?.ok) {
    renderScreen("<p><strong>Fehler:</strong> Fragen konnten nicht geladen werden.</p>");
    return;
  }
  const data = await questionsRes.value.json();
  // Fixed order per instrument specification: the questions are presented
  // exactly in the order defined in knowledge_questions.json (no shuffle).
  StudyState.questions = data.questions;
  StudyState.questionOrder = StudyState.questions.map(q => q.id);

  if (StudyState.questions.length === 0) {
    renderScreen("<p><strong>Fehler:</strong> Keine Fragen definiert.</p>");
    return;
  }

  // Welcome screen first; the first question starts on its own screen after the start button.
  renderScreen(STUDY_CONFIG.WELCOME_CONTROL_HTML);
  document.getElementById("allyship-start")?.addEventListener("click", () => {
    renderQuestion(0);
  });
}
