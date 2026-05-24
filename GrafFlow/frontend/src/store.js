/**
 * Client-side state store with localStorage autosave.
 * Acts as the single source of truth for the current project view.
 */

const AUTOSAVE_KEY = 'gf_autosave_';
const AUTOSAVE_INTERVAL = 30000; // 30 seconds

let _state = {
  user: null,
  projects: [],
  currentProject: null,
  tasks: [],
  dependencies: [],
  summary: { total: 0, done: 0, in_progress: 0, available: 0, blocked: 0, completion_percentage: 0 },
};

let _listeners = [];
let _autosaveTimer = null;
let _dirty = false;

export function getState() { return _state; }

export function setState(partial) {
  _state = { ..._state, ...partial };
  _dirty = true;
  _listeners.forEach(fn => fn(_state));
}

export function subscribe(fn) {
  _listeners.push(fn);
  return () => { _listeners = _listeners.filter(l => l !== fn); };
}

// ===== AUTOSAVE =====
export function startAutosave() {
  stopAutosave();
  _autosaveTimer = setInterval(() => {
    if (_dirty && _state.currentProject) {
      saveToLocal();
      _dirty = false;
    }
  }, AUTOSAVE_INTERVAL);
}

export function stopAutosave() {
  if (_autosaveTimer) { clearInterval(_autosaveTimer); _autosaveTimer = null; }
}

export function saveToLocal() {
  if (!_state.currentProject) return;
  const key = AUTOSAVE_KEY + _state.currentProject.id;
  const snapshot = {
    tasks: _state.tasks,
    dependencies: _state.dependencies,
    summary: _state.summary,
    savedAt: Date.now(),
  };
  try {
    localStorage.setItem(key, JSON.stringify(snapshot));
  } catch (e) {
    // Storage full — ignore
  }
}

export function loadFromLocal(projectId) {
  const key = AUTOSAVE_KEY + projectId;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearLocal(projectId) {
  localStorage.removeItem(AUTOSAVE_KEY + projectId);
}

export function markDirty() { _dirty = true; }
export function markClean() { _dirty = false; }
