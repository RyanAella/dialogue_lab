import {API} from "../services/api.js";
import { DataLogger } from "../services/dataLogger.js";
import { APP_CONFIG, APP_MODES, EXERCISE_TYPES, UI_TEXTS, PROMPT_TEMPLATES } from "./config.js";
import "../ui/windowHandlers.js";
import {getProfilePool} from "../features/profiles.js";
import {ScenarioService} from "../features/scenario.js";
import {UI} from "../ui/ui.js";
import {Utils} from "../utils/utils.js";
import { handleFeedback, closeFeedbackModal } from "../features/feedback.js";
import { downloadCurrentTranscript } from "../features/export.js";
import { handleSend, handleNextExercise } from "../utils/messageHandlers.js";
import { appendPartnerMessage, updateInputAndStatus, showBriefingError } from "../ui/uiHelpers.js";
import { setupEventListeners } from "../utils/eventListeners.js";
import { initScenarioDropdown, initExerciseDropdown } from "../utils/dropdowns.js";
import { loadContent } from "../services/contentLoader.js";
import {
  resetAppForMode,
  loadExercises,
  switchToRoleplayMode,
  switchToSimulationMode,
  switchToTransformationMode,
  initializeCurrentMode,
  restartTransformationExercise
} from "./modeManager.js";
import { initResearcherMenu } from "../features/researcherMenu.js";
import { startStudyFlow } from "../features/studyController.js";

/**
 * @module App
 * Main controller for the Dialogue Lab application.
 * Orchestrates state management, scenario loading, and user interactions.
 */

/**
 * 1. Loads exercises.
 * 2. Initializes UI.
 * 3. Binds events.
 * 4. Sets initial mode.
 */
async function startApp() {
  DataLogger.setBackendEndpoint(APP_CONFIG.DATALOGGER_BACKEND);
  DataLogger.setAutoUpload(true);
  DataLogger.init();

  // Thesis edition: study flow instead of the regular lab UI
  // TODO(test-only): remove the ?study=1 fallback before merging to main
  if (window.DIALOGUE_LAB_CONFIG?.MODE === "allyship-only" ||
      new URLSearchParams(window.location.search).has("study")) {
    await startStudyFlow();
    return;
  }

  const exercisesLoaded = await loadExercises();
  if (!exercisesLoaded) {
    UI.updateStatus("error", UI_TEXTS.errors.exercisesLoadFailed);
    return;
  }

  await UI.init();
  setupEventListeners({
    switchToTransformationMode,
    switchToRoleplayMode,
    switchToSimulationMode,
    loadContent
  });
  await initializeCurrentMode();
  initResearcherMenu();
}

// Initialization on DOM ready. app.js is loaded dynamically by index.html,
// so DOMContentLoaded may already have fired when this module executes.
async function init() {
  try {
    await startApp();
  } catch (error) {
    console.error("Critical initialization error:", error);
    UI.updateStatus("error", UI_TEXTS.errors.initializationError);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

// Make key functions globally available for export.js and onclick attributes in index.html
window.restartTransformationExercise = restartTransformationExercise;
window.switchToRoleplayMode = switchToRoleplayMode;
window.switchToTransformationMode = switchToTransformationMode;
window.handleNextExercise = handleNextExercise;
window.handleSend = handleSend;
window.loadContent = loadContent;
