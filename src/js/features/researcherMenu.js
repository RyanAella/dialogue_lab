/**
 * @module ResearcherMenu
 * Handles the researcher menu UI and token management.
 */

import { DATA_LOGGER_CONFIG, APP_CONFIG } from "../core/config.js";
import { DataLogger } from "../services/dataLogger.js";

const { STORAGE_KEYS } = DATA_LOGGER_CONFIG;

// Load JSZip from CDN for ZIP export
let JSZip;
async function loadJSZip() {
  if (!JSZip) {
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
    await new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
    JSZip = window.JSZip;
  }
  return JSZip;
}

/**
 * Creates a ZIP file from multiple JSON files.
 * @param {Array} conversations - Array of conversation data
 * @param {string} filenamePrefix - Prefix for the ZIP filename
 * @returns {Promise<void>}
 */
async function downloadAsZIP(conversations, filenamePrefix = "dialogue_lab_researcher") {
  try {
    const JSZipLib = await loadJSZip();
    const zip = new JSZipLib();
    
    conversations.forEach((conversation, index) => {
      const filename = `${conversation.metadata?.mode || 'conversation'}_${conversation.metadata?.scenarioId || 'unknown'}_${index + 1}.json`;
      const content = JSON.stringify(conversation, null, 2);
      zip.file(filename, content);
    });
    
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filenamePrefix}_${new Date().toISOString().split('T')[0]}.zip`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error('Error creating ZIP:', error);
    // Fallback to JSON export
    alert('ZIP-Export fehlgeschlagen. Verwende stattdessen JSON-Export.');
    DataLogger.exportAllAsJSON(filenamePrefix);
  }
}

/**
 * Opens the admin token dialog and, on confirm, deletes all server dialogue logs.
 * The admin token is deliberately NOT taken from the URL or localStorage;
 * it is entered manually and held in memory only for the duration of the request.
 */
async function deleteServerData() {
  const adminToken = promptAdminToken();
  if (!adminToken) return; // dialog cancelled

  const backendUrl = DataLogger._backendEndpoint || APP_CONFIG.DATALOGGER_BACKEND;
  if (!backendUrl) {
    alert('❌ Backend-Endpoint nicht konfiguriert.');
    return;
  }
  const deleteEndpoint = backendUrl.replace('save_dialogue.php', 'delete_dialogue.php');

  try {
    // 1) Dry run: how many files would be deleted?
    const countRes = await fetch(deleteEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminToken },
      body: JSON.stringify({ action: 'count' })
    });
    if (countRes.status === 429) { alert('⛔ Zu viele Versuche. Bitte später erneut versuchen.'); return; }
    if (countRes.status === 403) { alert('❌ Admin-Token ungültig.'); return; }
    if (!countRes.ok) throw new Error(`Server: ${countRes.status}`);
    const countData = await countRes.json();
    const n = countData.count ?? 0;

    // 2) Explicit confirm with real number
    if (!confirm(`Es werden ${n} gespeicherte Konversation(en) auf dem Server UNWIDERRUFLICH gelöscht. Fortfahren?`)) return;

    // 3) Delete
    const res = await fetch(deleteEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminToken },
      body: JSON.stringify({ action: 'delete_all' })
    });
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({ error: `Server: ${res.status}` }));
      throw new Error(errorData.error || `Server: ${res.status}`);
    }
    const result = await res.json();
    alert(result.success ? `✅ Server-Daten gelöscht!\n${result.deleted || 0} Dateien entfernt.` : `❌ ${result.error}`);
  } catch (error) {
    alert(`❌ Fehler beim Löschen: ${error.message}`);
  }
}

/**
 * Minimal dialog that asks for the admin token.
 * Returns the token or null if cancelled/empty.
 */
function promptAdminToken(label) {
  const token = window.prompt(label || 'Admin-Token für Server-Löschung eingeben:');
  return token && token.trim() ? token.trim() : null;
}

/**
 * Displays researcher statistics: the TRUE server state (admin token),
 * plus local browser state. Falls back to local-only if the server
 * is unreachable.
 */
async function showResearcherStats() {
  const failedUploads = JSON.parse(localStorage.getItem(STORAGE_KEYS.FAILED_UPLOADS) || '[]');
  const localStats =
    `\nLokal (dieser Browser):\n` +
    `Ausstehende Uploads: ${failedUploads.length}\n` +
    `Backend konfiguriert: ${DataLogger._backendEndpoint ? 'Ja' : 'Nein'}`;

  const backendUrl = DataLogger._backendEndpoint || APP_CONFIG.DATALOGGER_BACKEND;
  if (!backendUrl) {
    alert(`📊 Statistiken:\n\n⚠️ Kein Backend-Endpoint konfiguriert.${localStats}`);
    return;
  }
  const statsEndpoint = backendUrl.replace('save_dialogue.php', 'stats.php');

  const adminToken = promptAdminToken('Admin-Token für Statistiken eingeben:');
  if (!adminToken) return; // dialog cancelled

  try {
    const res = await fetch(statsEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminToken }
    });
    if (res.status === 403) { alert('❌ Admin-Token ungültig.'); return; }
    if (!res.ok) throw new Error(`Server: ${res.status}`);

    const s = await res.json();
    const bc = s.by_condition || {};
    alert(`📊 Statistiken (Server, live):\n\n` +
      `Sessions gesamt: ${s.sessions_total ?? 0}\n` +
      `· Study (Feedback): ${bc.study ?? 0}\n` +
      `· Study NoFeedback: ${bc['study-nofeedback'] ?? 0}\n` +
      `· Übung: ${bc.practice ?? 0}\n` +
      `· Unbekannt: ${bc.unknown ?? 0}\n\n` +
      `Vollständig / abgebrochen: ${s.sessions_complete ?? 0} / ${s.sessions_aborted ?? 0}\n\n` +
      `Reaktionen gesamt: ${s.reactions_total ?? 0}\n` +
      `Bewertet / offen: ${s.scored ?? 0} / ${s.unscored ?? 0}\n` +
      `Letzte Aktivität: ${s.last_activity || '—'}${localStats}`);
  } catch (error) {
    alert(`⚠️ Server-Statistiken nicht erreichbar (${error.message}).${localStats}`);
  }
}


/**
 * Checks if a researcher token is present in the URL.
 * @returns {boolean}
 */
function hasResearcherToken() {
  const urlParams = new URLSearchParams(window.location.search);
  return !!urlParams.get('token');
}

/**
 * Downloads all data of one application part from the server.
 * The backend (download_dialogues.php) filters by the part URL parameter:
 *   part=allyship       -> study_*.json (Allyship-Studie)
 *   part=simulation     -> legacy simulation logs
 *   part=transformation -> legacy transformation logs
 *   part=all / omitted  -> everything
 * @param {string} part - one of: allyship, simulation, transformation, all
 */
function downloadServerData(part = 'all') {
  const urlParams = new URLSearchParams(window.location.search);
  const token = urlParams.get('token');
  if (!token) {
    alert('Kein Forscher-Token in der URL gefunden.');
    return;
  }
  const backendUrl = DataLogger._backendEndpoint || APP_CONFIG.DATALOGGER_BACKEND;
  if (!backendUrl) {
    alert('Backend-Endpoint nicht konfiguriert.');
    return;
  }
  const downloadEndpoint = backendUrl.replace('save_dialogue.php', 'download_dialogues.php');
  window.location.href = `${downloadEndpoint}?token=${encodeURIComponent(token)}&part=${encodeURIComponent(part)}`;
}

/**
 * Creates the researcher menu UI element.
 */
function createResearcherMenu() {
  // Check if menu already exists
  if (document.getElementById('researcher-menu')) {
    return;
  }
  
  const menu = document.createElement('div');
  menu.id = 'researcher-menu';
  menu.className = 'fixed bottom-4 right-4 z-[120] bg-white rounded-xl shadow-2xl border border-blue-200 p-4 max-w-xs w-64';
  menu.style.display = 'none';
  
  menu.innerHTML = `
    <div class="flex items-center justify-between mb-3 border-b border-blue-100 pb-2">
      <h3 class="font-bold text-blue-800">🔬 Forscher-Menü</h3>
      <button id="researcher-menu-close" class="text-blue-400 hover:text-blue-600 text-xl" title="Schließen">&times;</button>
    </div>
    <div class="space-y-2">
      <button id="researcher-export-zip" class="w-full flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded-lg text-sm transition-colors">
        <span>📦</span> Lokale Daten als ZIP
      </button>
      <button id="researcher-export-json" class="w-full flex items-center gap-2 bg-slate-700 hover:bg-slate-800 text-white px-3 py-2 rounded-lg text-sm transition-colors">
        <span>📄</span> Lokale Daten als JSON
      </button>
      <p class='text-[10px] text-blue-400 leading-tight px-1'>
        Lokale Daten = nur die Konversationen dieses Browsers. Studiendaten bitte über den Server-Download beziehen.
      </p>
      <div class="border-t border-blue-100 my-2"></div>
      <label for='researcher-server-part' class='block text-[11px] font-semibold text-blue-700'>Server-Daten herunterladen:</label>
      <select id='researcher-server-part' class='w-full border border-blue-200 rounded-lg px-2 py-1.5 text-sm bg-white'>
        <option value='allyship'>Allyship-Studie</option>
        <option value='simulation'>Simulation</option>
        <option value='transformation'>Transformation</option>
        <option value='all'>Alle Anwendungsteile</option>
      </select>
      <button id='researcher-server-download' class='w-full flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded-lg text-sm transition-colors'>
        <span>Server-Download starten</span>
      </button>
      <div class='border-t border-blue-100 my-2'></div>
      <button id="researcher-delete-server" class="w-full flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded-lg text-sm transition-colors">
        <span>🗑️</span> Server-Daten löschen
      </button>
      <div class="border-t border-blue-100 my-2"></div>
      <button id="researcher-stats" class="w-full flex items-center gap-2 bg-blue-50 hover:bg-blue-100 text-blue-800 px-3 py-2 rounded-lg text-sm transition-colors">
        <span>ℹ️</span> Statistiken
      </button>
    </div>
    <div class="mt-3 pt-3 border-t border-blue-100 text-[10px] text-blue-500 text-center">
      Forscher-Token aktiv · Export: URL-Token · Löschen: Admin-Token
    </div>
  `;
  
  document.body.appendChild(menu);
  
  // Add event listeners
  document.getElementById('researcher-menu-close')?.addEventListener('click', () => {
    menu.style.display = 'none';
  });
  
  document.getElementById('researcher-export-zip')?.addEventListener('click', () => {
    const all = DataLogger._allConversations || [];
    downloadAsZIP(all, 'dialogue_lab_researcher');
  });
  
  document.getElementById('researcher-export-json')?.addEventListener('click', () => {
    DataLogger.exportAllAsJSON('dialogue_lab_researcher');
  });

  document.getElementById('researcher-server-download')?.addEventListener('click', () => {
    const part = document.getElementById('researcher-server-part')?.value || 'all';
    downloadServerData(part);
  });

  document.getElementById('researcher-delete-server')?.addEventListener('click', () => {
    deleteServerData();
  });
  
  document.getElementById('researcher-stats')?.addEventListener('click', showResearcherStats);
}

/**
 * Creates the researcher menu toggle button.
 */
function createResearcherToggleButton() {
  // Check if button already exists
  if (document.getElementById('researcher-toggle')) {
    return;
  }
  
  const btn = document.createElement('button');
  btn.id = 'researcher-toggle';
  btn.className = 'fixed bottom-4 right-4 z-[115] bg-blue-600 hover:bg-blue-700 text-white p-3 rounded-full shadow-2xl transition-all hidden';
  btn.title = 'Forscher-Menü öffnen';
  btn.innerHTML = '<span class="text-xl">🔬</span>';
  
  btn.addEventListener('click', () => {
    const menu = document.getElementById('researcher-menu');
    if (menu) {
      menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
    }
  });
  
  document.body.appendChild(btn);
}

/**
 * Checks if researcher token exists in URL and shows/hides the menu accordingly.
 */
function checkAndShowResearcherMenu() {
  const hasToken = hasResearcherToken();
  const toggleBtn = document.getElementById('researcher-toggle');
  
  if (toggleBtn) {
    toggleBtn.classList.toggle('hidden', !hasToken);
  }
}

/**
 * Initializes the researcher menu.
 */
export function initResearcherMenu() {
  createResearcherToggleButton();
  createResearcherMenu();
  checkAndShowResearcherMenu();
}
