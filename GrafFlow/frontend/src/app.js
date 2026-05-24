/**
 * GrafFlow — Main Application Entry Point
 * Orchestrates auth, dashboard, and project editor screens.
 */

import { auth, projects as projectsApi, tasks as tasksApi, dependencies as depsApi, setToken, getToken, isUsingMock } from './api.js';
import { getState, setState, subscribe, startAutosave, stopAutosave, saveToLocal, markDirty } from './store.js';
import { toastSuccess, toastError, toastWarning, toastInfo } from './toast.js';
import {
  initGraph, renderGraph, updateNodeColor, updateNodeLabel,
  addNode, removeNode, addEdge, removeEdge, focusNode,
  fitGraph, runLayout, cancelEdgeCreation, exitConnectMode, toggleConnectMode, getCy
} from './graph.js';
import {
  computeStatusSummary, computeAvailableTasks, getColorKey,
  parseTextImport, computeLayout, detectCycleWithNewEdge
} from './graphLocal.js';

// WebSocket — loaded lazily to avoid breaking app if Socket.IO CDN fails
let wsModule = null;
async function getWS() {
  if (!wsModule) {
    try { wsModule = await import('./websocket.js'); } catch { wsModule = {}; }
  }
  return wsModule;
}
const noop = () => {};
const ws = {
  init: async (token) => { const m = await getWS(); (m.initWebSocket || noop)(token); },
  join: async (id) => { const m = await getWS(); (m.joinProject || noop)(id); },
  leave: async (id) => { const m = await getWS(); (m.leaveProject || noop)(id); },
  onTaskUpdated: async (fn) => { const m = await getWS(); (m.onTaskUpdated || noop)(fn); },
  onDependencyChanged: async (fn) => { const m = await getWS(); (m.onDependencyChanged || noop)(fn); },
  onTaskCreated: async (fn) => { const m = await getWS(); (m.onTaskCreated || noop)(fn); },
  onTaskDeleted: async (fn) => { const m = await getWS(); (m.onTaskDeleted || noop)(fn); },
};

// ===== THEME SWITCHER =====
const THEME_KEY = 'gf_theme';

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(THEME_KEY, theme);

  // Sync all theme buttons
  document.querySelectorAll('.theme-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.theme === theme);
  });

  // Update Cytoscape graph colors if open
  updateGraphTheme(theme);

  // Rebuild demo graph with new colors
  if (document.getElementById('dashboard-screen').classList.contains('active')) {
    initDemoGraph();
  }
}

function updateGraphTheme(theme) {
  const cy = getCy();
  if (!cy) return;

  const style = getComputedStyle(document.documentElement);
  const colors = {
    done:      { bg: style.getPropertyValue('--node-done-bg').trim(),      border: style.getPropertyValue('--node-done-border').trim(),      text: style.getPropertyValue('--node-done-text').trim() },
    in_progress:{ bg: style.getPropertyValue('--node-progress-bg').trim(), border: style.getPropertyValue('--node-progress-border').trim(),  text: style.getPropertyValue('--node-progress-text').trim() },
    available: { bg: style.getPropertyValue('--node-available-bg').trim(), border: style.getPropertyValue('--node-available-border').trim(), text: style.getPropertyValue('--node-available-text').trim() },
    blocked:   { bg: style.getPropertyValue('--node-blocked-bg').trim(),   border: style.getPropertyValue('--node-blocked-border').trim(),   text: style.getPropertyValue('--node-blocked-text').trim() },
  };
  const edgeColor = style.getPropertyValue('--edge-color').trim();

  cy.nodes().forEach(node => {
    const ck = node.data('colorKey') || 'blocked';
    const c = colors[ck] || colors.blocked;
    node.data('bgColor', c.bg);
    node.data('borderColor', c.border);
    node.data('textColor', c.text);
  });

  cy.edges().forEach(edge => {
    edge.style('line-color', edgeColor);
    edge.style('target-arrow-color', edgeColor);
  });
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY) || 'dark';
  applyTheme(saved);
}

// Attach theme button listeners (works for both switchers)
document.querySelectorAll('.theme-btn').forEach(btn => {
  btn.addEventListener('click', () => applyTheme(btn.dataset.theme));
});

// ===== SCREEN MANAGEMENT =====
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

// ===== AUTH =====
const authTabs = document.querySelectorAll('.auth-tab');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const loginError = document.getElementById('login-error');
const registerError = document.getElementById('register-error');

authTabs.forEach(tab => {
  tab.addEventListener('click', () => {
    authTabs.forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const target = tab.dataset.tab;
    loginForm.classList.toggle('active', target === 'login');
    registerForm.classList.toggle('active', target === 'register');
    loginError.classList.add('hidden');
    registerError.classList.add('hidden');
  });
});

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.classList.add('hidden');
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  try {
    const data = await auth.login(username, password);
    setToken(data.token);
    setState({ user: data.user });
    ws.init(data.token);
    setupWebSocketHandlers();
    await loadDashboard();
    showScreen('dashboard-screen');
    if (isUsingMock()) {
      toastInfo('Автономный режим: данные хранятся в браузере');
    }
  } catch (err) {
    loginError.textContent = err.message;
    loginError.classList.remove('hidden');
  }
});

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  registerError.classList.add('hidden');
  const username = document.getElementById('reg-username').value.trim();
  const email = document.getElementById('reg-email').value.trim();
  const password = document.getElementById('reg-password').value;
  try {
    const data = await auth.register(username, email, password);
    setToken(data.token);
    setState({ user: data.user });
    ws.init(data.token);
    setupWebSocketHandlers();
    await loadDashboard();
    showScreen('dashboard-screen');
    if (isUsingMock()) {
      toastInfo('Автономный режим: данные хранятся в браузере');
    }
  } catch (err) {
    registerError.textContent = err.message;
    registerError.classList.remove('hidden');
  }
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  try { await auth.logout(); } catch {}
  setToken(null);
  setState({ user: null, projects: [], currentProject: null, tasks: [], dependencies: [] });
  stopAutosave();
  ws.leave(getState().currentProject?.id);
  showScreen('auth-screen');
});

// ===== DASHBOARD =====
async function loadDashboard() {
  const { user } = getState();
  document.getElementById('header-username').textContent = user?.username || '';

  try {
    const data = await projectsApi.list();
    setState({ projects: data.projects });
    renderProjectCards(data.projects);
  } catch (err) {
    toastError('Не удалось загрузить проекты: ' + err.message);
  }

  initDemoGraph();
}

// ===== DEMO GRAPH =====
let demoCy = null;
let demoAnimTimer = null;

function initDemoGraph() {
  const container = document.getElementById('demo-cy');
  if (!container || !window.cytoscape) return;

  // Destroy previous instance
  if (demoCy) { demoCy.destroy(); demoCy = null; }
  if (demoAnimTimer) { clearInterval(demoAnimTimer); demoAnimTimer = null; }

  const s = getComputedStyle(document.documentElement);
  const v = (name) => s.getPropertyValue(name).trim();

  const COLORS = {
    done:      { bg: v('--node-done-bg')      || '#1a3a2a', border: v('--node-done-border')      || '#4ade80', text: v('--node-done-text')      || '#4ade80' },
    progress:  { bg: v('--node-progress-bg')  || '#3a3010', border: v('--node-progress-border')  || '#facc15', text: v('--node-progress-text')  || '#facc15' },
    available: { bg: v('--node-available-bg') || '#2a1f4a', border: v('--node-available-border') || '#c4b5fd', text: v('--node-available-text') || '#c4b5fd' },
    blocked:   { bg: v('--node-blocked-bg')   || '#1a1f2e', border: v('--node-blocked-border')   || '#374151', text: v('--node-blocked-text')   || '#6b7280' },
  };
  const edgeCol = v('--edge-color') || '#374151';

  // 9 nodes: mobile app release project
  const nodes = [
    { id: 'n1', label: 'Дизайн UI',       color: 'done',      x: 80,  y: 100 },
    { id: 'n2', label: 'API сервер',       color: 'done',      x: 80,  y: 200 },
    { id: 'n3', label: 'База данных',      color: 'done',      x: 80,  y: 300 },
    { id: 'n4', label: 'iOS разработка',   color: 'progress',  x: 260, y: 60  },
    { id: 'n5', label: 'Android разраб.',  color: 'progress',  x: 260, y: 160 },
    { id: 'n6', label: 'Авторизация',      color: 'available', x: 260, y: 260 },
    { id: 'n7', label: 'Push-уведомления', color: 'blocked',   x: 440, y: 110 },
    { id: 'n8', label: 'Тестирование',     color: 'blocked',   x: 440, y: 230 },
    { id: 'n9', label: 'Публикация',       color: 'blocked',   x: 620, y: 170 },
  ];

  const edges = [
    { src: 'n1', tgt: 'n4' },
    { src: 'n1', tgt: 'n5' },
    { src: 'n2', tgt: 'n6' },
    { src: 'n2', tgt: 'n7' },
    { src: 'n3', tgt: 'n6' },
    { src: 'n4', tgt: 'n7' },
    { src: 'n5', tgt: 'n8' },
    { src: 'n6', tgt: 'n8' },
    { src: 'n7', tgt: 'n9' },
    { src: 'n8', tgt: 'n9' },
  ];

  const elements = [
    ...nodes.map(n => ({
      group: 'nodes',
      data: {
        id: n.id, label: n.label,
        bgColor: COLORS[n.color].bg,
        borderColor: COLORS[n.color].border,
        textColor: COLORS[n.color].text,
        colorKey: n.color,
      },
      position: { x: n.x, y: n.y },
    })),
    ...edges.map((e, i) => ({
      group: 'edges',
      data: { id: `de${i}`, source: e.src, target: e.tgt },
    })),
  ];

  demoCy = cytoscape({
    container,
    elements,
    style: [
      {
        selector: 'node',
        style: {
          'width': 140, 'height': 40,
          'shape': 'roundrectangle',
          'background-color': 'data(bgColor)',
          'border-color': 'data(borderColor)',
          'border-width': 2,
          'label': 'data(label)',
          'color': 'data(textColor)',
          'font-size': 11,
          'font-family': 'Inter, sans-serif',
          'font-weight': 500,
          'text-valign': 'center',
          'text-halign': 'center',
          'text-wrap': 'ellipsis',
          'text-max-width': 124,
        }
      },
      {
        selector: 'node.pulse',
        style: { 'border-width': 3, 'border-color': '#a78bfa' }
      },
      {
        selector: 'edge',
        style: {
          'width': 1.5,
          'line-color': edgeCol,
          'target-arrow-color': edgeCol,
          'target-arrow-shape': 'triangle',
          'curve-style': 'bezier',
          'arrow-scale': 1,
          'opacity': 0.7,
        }
      },
    ],
    layout: { name: 'preset' },
    userZoomingEnabled: false,
    userPanningEnabled: false,
    boxSelectionEnabled: false,
    autoungrabify: true,
  });

  demoCy.fit(undefined, 24);

  // Animate: cycle through "in progress" nodes with a pulse
  const animNodes = ['n4', 'n5', 'n6'];
  let animIdx = 0;
  demoAnimTimer = setInterval(() => {
    demoCy.nodes().removeClass('pulse');
    demoCy.$(`#${animNodes[animIdx]}`).addClass('pulse');
    animIdx = (animIdx + 1) % animNodes.length;
  }, 1400);
}

function renderProjectCards(projectsList) {
  const grid = document.getElementById('projects-grid');
  const empty = document.getElementById('projects-empty');

  // Remove old cards (keep empty placeholder)
  grid.querySelectorAll('.project-card').forEach(c => c.remove());

  if (!projectsList.length) {
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  for (const p of projectsList) {
    const card = document.createElement('div');
    card.className = 'project-card';
    card.dataset.id = p.id;
    const pct = p.completion_percentage ?? 0;
    card.innerHTML = `
      <button class="project-card-delete" title="Удалить проект" data-id="${p.id}">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/>
          <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
        </svg>
      </button>
      <div class="project-card-name">${escHtml(p.name)}</div>
      <div class="project-card-desc">${escHtml(p.description || 'Нет описания')}</div>
      <div class="project-card-meta">
        <span>${p.task_count ?? 0} задач</span>
        <div class="project-card-progress">
          <div class="project-mini-bar">
            <div class="project-mini-fill" style="width:${pct}%"></div>
          </div>
          <span>${pct}%</span>
        </div>
      </div>
    `;

    card.addEventListener('click', (e) => {
      if (e.target.closest('.project-card-delete')) return;
      openProject(p.id);
    });

    card.querySelector('.project-card-delete').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm(`Удалить проект "${p.name}"? Это действие необратимо.`)) return;
      try {
        await projectsApi.delete(p.id);
        toastSuccess('Проект удалён');
        await loadDashboard();
      } catch (err) {
        toastError(err.message);
      }
    });

    grid.appendChild(card);
  }
}

// New project modal
const newProjectModal = document.getElementById('new-project-modal');
document.getElementById('new-project-btn').addEventListener('click', () => {
  document.getElementById('new-project-name').value = '';
  document.getElementById('new-project-desc').value = '';
  document.getElementById('new-project-error').classList.add('hidden');
  newProjectModal.classList.remove('hidden');
  setTimeout(() => document.getElementById('new-project-name').focus(), 50);
});
document.getElementById('new-project-modal-close').addEventListener('click', () => newProjectModal.classList.add('hidden'));
document.getElementById('new-project-cancel').addEventListener('click', () => newProjectModal.classList.add('hidden'));
document.getElementById('new-project-create').addEventListener('click', async () => {
  const name = document.getElementById('new-project-name').value.trim();
  const desc = document.getElementById('new-project-desc').value.trim();
  const errEl = document.getElementById('new-project-error');
  errEl.classList.add('hidden');
  if (!name) { errEl.textContent = 'Введите название'; errEl.classList.remove('hidden'); return; }
  try {
    const data = await projectsApi.create(name, desc);
    newProjectModal.classList.add('hidden');
    toastSuccess('Проект создан');
    await loadDashboard();
    openProject(data.project.id);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
});

// ===== PROJECT EDITOR =====
let graphInitialized = false;

async function openProject(projectId) {
  // Stop demo animation when entering editor
  if (demoAnimTimer) { clearInterval(demoAnimTimer); demoAnimTimer = null; }
  if (demoCy) { demoCy.destroy(); demoCy = null; }

  try {
    const data = await projectsApi.get(projectId);
    setState({
      currentProject: data.project,
      tasks: data.tasks,
      dependencies: data.dependencies,
      summary: data.summary,
    });

    document.getElementById('editor-project-name').textContent = data.project.name;
    showScreen('editor-screen');

    if (!graphInitialized) {
      initGraph(document.getElementById('cy-container'), {
        onTaskClick: openTaskModal,
        onEdgeCreated: handleEdgeResult,
        onNodeMoved: handleNodeMoved,
      });
      graphInitialized = true;
    }

    renderGraph(data.tasks, data.dependencies);
    updateSidebar(data.summary, data.tasks, data.dependencies);
    startAutosave();
    ws.join(projectId);
    switchEditorView('graph');
  } catch (err) {
    toastError('Не удалось открыть проект: ' + err.message);
  }
}

// Back to dashboard
document.getElementById('back-to-dashboard').addEventListener('click', async () => {
  saveToLocal();
  stopAutosave();
  exitConnectMode();
  const { currentProject } = getState();
  if (currentProject) ws.leave(currentProject.id);
  showScreen('dashboard-screen');
  await loadDashboard();
});
// Project name inline edit
const projectNameEl = document.getElementById('editor-project-name');
projectNameEl.addEventListener('blur', async () => {
  const { currentProject } = getState();
  if (!currentProject) return;
  const newName = projectNameEl.textContent.trim();
  if (!newName || newName === currentProject.name) return;
  try {
    await projectsApi.update(currentProject.id, { name: newName });
    setState({ currentProject: { ...currentProject, name: newName } });
    markDirty();
  } catch (err) {
    projectNameEl.textContent = currentProject.name;
    toastError(err.message);
  }
});
projectNameEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); projectNameEl.blur(); }
});

// Editor tabs
document.querySelectorAll('.editor-tab').forEach(tab => {
  tab.addEventListener('click', () => switchEditorView(tab.dataset.view));
});

function switchEditorView(view) {
  document.querySelectorAll('.editor-tab').forEach(t => t.classList.toggle('active', t.dataset.view === view));
  document.getElementById('graph-view').classList.toggle('hidden', view !== 'graph');
  document.getElementById('import-view').classList.toggle('hidden', view !== 'import');
}

// Toolbar
document.getElementById('fit-graph-btn').addEventListener('click', fitGraph);
document.getElementById('layout-btn').addEventListener('click', () => { runLayout(); });
document.getElementById('connect-mode-btn').addEventListener('click', toggleConnectMode);
document.getElementById('edge-cancel-btn').addEventListener('click', exitConnectMode);

// Help panel toggle
document.getElementById('help-toggle').addEventListener('click', () => {
  document.getElementById('help-panel').classList.toggle('open');
});
document.getElementById('help-close').addEventListener('click', () => {
  document.getElementById('help-panel').classList.remove('open');
});

// Mobile sidebar toggle
document.getElementById('mobile-sidebar-toggle').addEventListener('click', () => {
  document.querySelector('.editor-sidebar').classList.toggle('mobile-open');
  document.getElementById('sidebar-overlay').classList.toggle('active');
});
document.getElementById('sidebar-overlay').addEventListener('click', () => {
  document.querySelector('.editor-sidebar').classList.remove('mobile-open');
  document.getElementById('sidebar-overlay').classList.remove('active');
});

// Export PNG
document.getElementById('export-png-btn').addEventListener('click', () => {
  const cy = getCy();
  if (!cy) return;
  const png = cy.png({ full: true, scale: 2, bg: '#0f1117' });
  const a = document.createElement('a');
  const { currentProject } = getState();
  a.download = `${currentProject?.name || 'grafflow'}.png`;
  a.href = png;
  a.click();
  toastSuccess('Граф экспортирован');
});

// ===== ADD TASK =====
document.getElementById('add-task-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { currentProject } = getState();
  if (!currentProject) return;

  const title = document.getElementById('new-task-title').value.trim();
  const desc = document.getElementById('new-task-desc').value.trim();
  if (!title) return;

  // Place new node in visible area
  const cy = getCy();
  let posX = 150, posY = 150;
  if (cy) {
    const ext = cy.extent();
    posX = (ext.x1 + ext.x2) / 2 + (Math.random() - 0.5) * 200;
    posY = (ext.y1 + ext.y2) / 2 + (Math.random() - 0.5) * 200;
  }

  try {
    const data = await tasksApi.create(currentProject.id, title, desc, posX, posY);
    const task = data.task;

    const { tasks, dependencies } = getState();
    const newTasks = [...tasks, task];
    const available = computeAvailableTasks(newTasks, dependencies);
    const summary = computeStatusSummary(newTasks, dependencies);

    // Attach correct colorKey before adding to graph
    const ck = getColorKey(task, available);
    const taskWithColor = { ...task, _colorKey: ck };

    setState({ tasks: newTasks, summary });
    addNode(taskWithColor, ck);

    // Recolor ALL nodes since adding a task can affect nothing,
    // but keep it consistent
    refreshAllNodeColors(newTasks, dependencies);
    updateSidebar(summary, newTasks, dependencies);
    markDirty();

    document.getElementById('new-task-title').value = '';
    document.getElementById('new-task-desc').value = '';
    toastSuccess('Задача добавлена');
  } catch (err) {
    toastError(err.message);
  }
});

// ===== TASK MODAL =====
let currentTaskId = null;

async function openTaskModal(taskId) {
  const { tasks, dependencies } = getState();
  const task = tasks.find(t => t.id === taskId);
  if (!task) return;

  currentTaskId = taskId;

  const available = computeAvailableTasks(tasks, dependencies);
  const ck = getColorKey(task, available);
  const colorMap = { done: '#4ade80', in_progress: '#facc15', available: '#c4b5fd', blocked: '#374151' };

  document.getElementById('modal-color-indicator').style.background = colorMap[ck] || '#374151';
  document.getElementById('modal-task-title-display').textContent = task.title;
  document.getElementById('modal-title').value = task.title;
  document.getElementById('modal-description').value = task.description || '';
  document.getElementById('modal-status').value = task.status;

  // Dependencies list
  const depsList = document.getElementById('modal-deps-list');
  depsList.innerHTML = '';
  const prereqs = dependencies.filter(d => d.task_id === taskId);
  if (prereqs.length === 0) {
    depsList.innerHTML = '<span style="font-size:12px;color:var(--text-dim)">Нет зависимостей</span>';
  } else {
    for (const dep of prereqs) {
      const prereqTask = tasks.find(t => t.id === dep.depends_on_task_id);
      if (!prereqTask) continue;
      const tag = document.createElement('div');
      tag.className = 'dep-tag';
      tag.innerHTML = `
        <span>${escHtml(prereqTask.title)}</span>
        <button class="dep-tag-remove" data-dep-id="${dep.id}" title="Удалить зависимость">×</button>
      `;
      tag.querySelector('.dep-tag-remove').addEventListener('click', async (e) => {
        const depId = parseInt(e.target.dataset.depId);
        try {
          const result = await depsApi.delete(depId);
          handleEdgeResult(result);
          openTaskModal(taskId); // refresh modal
        } catch (err) {
          toastError(err.message);
        }
      });
      depsList.appendChild(tag);
    }
  }

  document.getElementById('task-modal').classList.remove('hidden');
}

document.getElementById('modal-close-btn').addEventListener('click', closeTaskModal);
document.getElementById('modal-cancel-btn').addEventListener('click', closeTaskModal);
document.getElementById('task-modal').addEventListener('click', (e) => {
  if (e.target === document.getElementById('task-modal')) closeTaskModal();
});

function closeTaskModal() {
  document.getElementById('task-modal').classList.add('hidden');
  currentTaskId = null;
}

document.getElementById('modal-save-btn').addEventListener('click', async () => {
  if (!currentTaskId) return;
  const title = document.getElementById('modal-title').value.trim();
  const description = document.getElementById('modal-description').value.trim();
  const status = document.getElementById('modal-status').value;

  if (!title) { toastError('Название не может быть пустым'); return; }

  try {
    const data = await tasksApi.update(currentTaskId, { title, description, status });
    const updatedTask = data.task;
    const summary = data.summary;

    const { tasks, dependencies } = getState();
    const newTasks = tasks.map(t => t.id === currentTaskId ? updatedTask : t);
    setState({ tasks: newTasks, summary });

    // Recolor ALL nodes — changing one task's status unlocks others
    refreshAllNodeColors(newTasks, dependencies);
    updateNodeLabel(currentTaskId, title);

    updateSidebar(summary, newTasks, dependencies);
    markDirty();
    closeTaskModal();
    toastSuccess('Задача обновлена');
  } catch (err) {
    toastError(err.message);
  }
});

document.getElementById('modal-delete-btn').addEventListener('click', async () => {
  if (!currentTaskId) return;
  if (!confirm('Удалить задачу? Все её зависимости тоже будут удалены.')) return;
  try {
    await tasksApi.delete(currentTaskId);
    const { tasks, dependencies } = getState();
    const newTasks = tasks.filter(t => t.id !== currentTaskId);
    const newDeps = dependencies.filter(d => d.task_id !== currentTaskId && d.depends_on_task_id !== currentTaskId);
    const summary = computeStatusSummary(newTasks, newDeps);
    setState({ tasks: newTasks, dependencies: newDeps, summary });
    removeNode(currentTaskId);
    updateSidebar(summary, newTasks, newDeps);
    markDirty();
    closeTaskModal();
    toastSuccess('Задача удалена');
  } catch (err) {
    toastError(err.message);
  }
});

// ===== EDGE RESULT HANDLER =====
function handleEdgeResult(result) {
  const { tasks: currentTasks, dependencies: currentDeps } = getState();

  if (result.dependency) {
    const newDeps = [...currentDeps, result.dependency];
    addEdge(result.dependency);
    const newTasks = result.tasks || currentTasks;
    const summary = result.summary || computeStatusSummary(newTasks, newDeps);
    setState({ tasks: newTasks, dependencies: newDeps, summary });
    refreshAllNodeColors(newTasks, newDeps);
    updateSidebar(summary, newTasks, newDeps);

  } else if (result.tasks && result.dependencies !== undefined) {
    const newDeps = result.dependencies;
    const newTasks = result.tasks;
    // Remove deleted edges from graph
    for (const oldDep of currentDeps) {
      if (!newDeps.find(d => d.id === oldDep.id)) {
        removeEdge(oldDep.id);
      }
    }
    const summary = result.summary || computeStatusSummary(newTasks, newDeps);
    setState({ tasks: newTasks, dependencies: newDeps, summary });
    refreshAllNodeColors(newTasks, newDeps);
    updateSidebar(summary, newTasks, newDeps);

  } else if (result.tasks) {
    const newTasks = result.tasks;
    const newDeps = currentDeps;
    const summary = result.summary || computeStatusSummary(newTasks, newDeps);
    setState({ tasks: newTasks, summary });
    refreshAllNodeColors(newTasks, newDeps);
    updateSidebar(summary, newTasks, newDeps);
  }

  markDirty();
}

// ===== NODE MOVED =====
async function handleNodeMoved(taskId, x, y) {
  try {
    await tasksApi.update(taskId, { position_x: x, position_y: y });
    const { tasks } = getState();
    const newTasks = tasks.map(t => t.id === taskId ? { ...t, position_x: x, position_y: y } : t);
    setState({ tasks: newTasks });
    markDirty();
  } catch {}
}

// ===== SIDEBAR UPDATE =====
function refreshAllNodeColors(tasks, deps) {
  const available = computeAvailableTasks(tasks, deps);
  for (const t of tasks) {
    const ck = getColorKey(t, available);
    updateNodeColor(t.id, ck);
  }
}

function updateSidebar(summary, tasks, deps) {
  document.getElementById('stat-done').textContent = summary.done;
  document.getElementById('stat-progress').textContent = summary.in_progress;
  document.getElementById('stat-available').textContent = summary.available;
  document.getElementById('stat-blocked').textContent = summary.blocked;

  const pct = summary.completion_percentage;
  document.getElementById('progress-pct').textContent = pct + '%';
  document.getElementById('progress-fill').style.width = pct + '%';

  // Available tasks list
  const listEl = document.getElementById('available-tasks-list');
  listEl.innerHTML = '';
  const available = computeAvailableTasks(tasks, deps);
  const availableTasks = tasks.filter(t => available.has(t.id));

  if (!availableTasks.length) {
    listEl.innerHTML = '<p class="empty-hint">Нет доступных задач</p>';
  } else {
    for (const t of availableTasks) {
      const item = document.createElement('div');
      item.className = 'available-task-item';
      item.innerHTML = `
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <circle cx="12" cy="12" r="10"/>
        </svg>
        <span>${escHtml(t.title)}</span>
      `;
      item.addEventListener('click', () => {
        switchEditorView('graph');
        focusNode(t.id);
      });
      listEl.appendChild(item);
    }
  }
}

// ===== IMPORT =====
document.getElementById('import-btn').addEventListener('click', async () => {
  const { currentProject } = getState();
  if (!currentProject) return;

  const text = document.getElementById('import-text').value;
  const errEl = document.getElementById('import-errors');
  errEl.classList.add('hidden');

  if (!text.trim()) {
    errEl.innerHTML = '<p>Введите текст для импорта</p>';
    errEl.classList.remove('hidden');
    return;
  }

  // Client-side validation first
  const { tasks: parsedTasks, deps: parsedDeps, errors } = parseTextImport(text);
  if (errors.length) {
    errEl.innerHTML = '<ul>' + errors.map(e => `<li>${escHtml(e)}</li>`).join('') + '</ul>';
    errEl.classList.remove('hidden');
    return;
  }

  try {
    const data = await projectsApi.importText(currentProject.id, text);

    if (data.warnings?.length) {
      toastWarning('Импорт завершён с предупреждениями');
    } else {
      toastSuccess(`Импортировано: ${data.imported.tasks} задач, ${data.imported.dependencies} зависимостей`);
    }

    setState({
      tasks: data.tasks,
      dependencies: data.dependencies,
      summary: data.summary,
    });

    // Switch to graph view FIRST so Cytoscape container is visible
    switchEditorView('graph');

    // Small delay to let the DOM update before rendering
    await new Promise(r => setTimeout(r, 50));

    renderGraph(data.tasks, data.dependencies);
    // After render, recolor all nodes correctly
    refreshAllNodeColors(data.tasks, data.dependencies);
    updateSidebar(data.summary, data.tasks, data.dependencies);
    markDirty();

    // Fit after layout settles
    setTimeout(fitGraph, 400);
  } catch (err) {
    errEl.innerHTML = `<p>${escHtml(err.message)}</p>`;
    errEl.classList.remove('hidden');
  }
});

document.getElementById('clear-import-btn').addEventListener('click', () => {
  document.getElementById('import-text').value = '';
  document.getElementById('import-errors').classList.add('hidden');
});

// Import format tabs
document.querySelectorAll('.import-fmt-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.import-fmt-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const fmt = tab.dataset.fmt;
    document.getElementById('import-fmt-structured').classList.toggle('hidden', fmt !== 'structured');
    document.getElementById('import-fmt-numeric').classList.toggle('hidden', fmt !== 'numeric');
  });
});

// Fill example buttons
document.getElementById('fill-example-structured').addEventListener('click', () => {
  document.getElementById('import-text').value =
`- [1] Разработать API
- [2] Написать тесты
- [3] Сверстать интерфейс
- [4] Интеграция
- [5] Документация

1 -> 2
1 -> 4
3 -> 4
4 -> 5`;
  document.getElementById('import-errors').classList.add('hidden');
});

document.getElementById('fill-example-numeric').addEventListener('click', () => {
  document.getElementById('import-text').value =
`- [1] Разработать API
- [2] Написать тесты
- [3] Сверстать интерфейс
- [4] Интеграция
- [5] Документация

1-2, 1-4, 3-4, 4-5`;
  document.getElementById('import-errors').classList.add('hidden');
});

// ===== AUTOSAVE INDICATOR =====
const autosaveDot = document.querySelector('.autosave-dot');
const autosaveText = document.querySelector('.autosave-text');

function setAutosaveState(state) {
  autosaveDot.className = 'autosave-dot' + (state === 'saving' ? ' saving' : state === 'error' ? ' error' : '');
  autosaveText.textContent = state === 'saving' ? 'Сохранение...' : state === 'error' ? 'Ошибка' : 'Сохранено';
}

// ===== WEBSOCKET HANDLERS =====
function setupWebSocketHandlers() {
  ws.onTaskUpdated((data) => {
    const { currentProject, tasks, dependencies } = getState();
    if (!currentProject || !data.task) return;
    if (data.task.project_id !== currentProject.id) return;
    const newTasks = tasks.map(t => t.id === data.task.id ? data.task : t);
    setState({ tasks: newTasks, summary: data.summary });
    refreshAllNodeColors(newTasks, dependencies);
    updateNodeLabel(data.task.id, data.task.title);
    if (data.summary) updateSidebar(data.summary, newTasks, dependencies);
  });

  ws.onTaskCreated((data) => {
    const { currentProject, tasks, dependencies } = getState();
    if (!currentProject || !data.task) return;
    if (data.task.project_id !== currentProject.id) return;
    if (tasks.find(t => t.id === data.task.id)) return;
    const newTasks = [...tasks, data.task];
    const available = computeAvailableTasks(newTasks, dependencies);
    const ck = getColorKey(data.task, available);
    const summary = computeStatusSummary(newTasks, dependencies);
    setState({ tasks: newTasks, summary });
    addNode(data.task, ck);
    refreshAllNodeColors(newTasks, dependencies);
    updateSidebar(summary, newTasks, dependencies);
    toastInfo(`Новая задача: ${data.task.title}`);
  });

  ws.onDependencyChanged((data) => {
    const { currentProject } = getState();
    if (!currentProject) return;
    const newTasks = data.tasks || [];
    const newDeps = data.dependencies || [];
    const { dependencies: currentDeps } = getState();
    for (const oldDep of currentDeps) {
      if (!newDeps.find(d => d.id === oldDep.id)) removeEdge(oldDep.id);
    }
    for (const newDep of newDeps) { addEdge(newDep); }
    setState({ tasks: newTasks, dependencies: newDeps, summary: data.summary });
    refreshAllNodeColors(newTasks, newDeps);
    updateSidebar(data.summary, newTasks, newDeps);
  });
}

// ===== INIT =====
async function init() {
  initTheme();
  const token = getToken();
  if (token) {
    try {
      const data = await auth.me();
      setState({ user: data.user });
      ws.init(token);
      setupWebSocketHandlers();
      await loadDashboard();
      showScreen('dashboard-screen');
      if (isUsingMock()) {
        toastInfo('Работаем в автономном режиме (localStorage). Запустите бэкенд для полной функциональности.');
      }
    } catch {
      setToken(null);
      showScreen('auth-screen');
    }
  } else {
    showScreen('auth-screen');
  }
}

// ===== UTILS =====
function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

init();
