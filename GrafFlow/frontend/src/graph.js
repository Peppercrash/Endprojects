/**
 * Cytoscape.js graph manager for GrafFlow.
 * Handles rendering, interaction, and visual state of the dependency graph.
 */

import { toastError, toastWarning } from './toast.js';
import { dependencies as depsApi, tasks as tasksApi } from './api.js';
import { getState, setState, markDirty } from './store.js';

// Color map — reads from CSS variables for theme support
function getThemeColors() {
  const s = getComputedStyle(document.documentElement);
  const v = (name) => s.getPropertyValue(name).trim();
  return {
    done:        { bg: v('--node-done-bg'),      border: v('--node-done-border'),      text: v('--node-done-text') },
    in_progress: { bg: v('--node-progress-bg'),  border: v('--node-progress-border'),  text: v('--node-progress-text') },
    available:   { bg: v('--node-available-bg'), border: v('--node-available-border'), text: v('--node-available-text') },
    blocked:     { bg: v('--node-blocked-bg'),   border: v('--node-blocked-border'),   text: v('--node-blocked-text') },
  };
}

function getEdgeColor() {
  return getComputedStyle(document.documentElement).getPropertyValue('--edge-color').trim() || '#374151';
}

// Fallback static colors (used before DOM is ready)
const COLORS_FALLBACK = {
  done:        { bg: '#1a3a2a', border: '#4ade80', text: '#4ade80' },
  in_progress: { bg: '#3a3010', border: '#facc15', text: '#facc15' },
  available:   { bg: '#2a1f4a', border: '#c4b5fd', text: '#c4b5fd' },
  blocked:     { bg: '#1a1f2e', border: '#374151', text: '#94a3b8' },
};

function COLORS() {
  try {
    const c = getThemeColors();
    // If CSS vars not loaded yet, fall back
    if (!c.done.bg) return COLORS_FALLBACK;
    return c;
  } catch { return COLORS_FALLBACK; }
}

function getColorKey(task) {
  if (task.color) return task.color === 'green' ? 'done'
    : task.color === 'yellow' ? 'in_progress'
    : task.color === 'purple' ? 'available'
    : 'blocked';
  if (task.status === 'done') return 'done';
  if (task.status === 'in_progress') return 'in_progress';
  return 'blocked';
}

let cy = null;
let edgeSourceId = null;
let connectModeActive = false;
let onTaskClick = null;
let onEdgeCreated = null;
let onNodeMoved = null;

// UI elements for connect mode
function getOverlay() { return document.getElementById('edge-overlay'); }
function getConnectBtn() { return document.getElementById('connect-mode-btn'); }

export function initGraph(container, callbacks = {}) {
  onTaskClick = callbacks.onTaskClick || null;
  onEdgeCreated = callbacks.onEdgeCreated || null;
  onNodeMoved = callbacks.onNodeMoved || null;

  cy = cytoscape({
    container,
    style: buildStyle(),
    layout: { name: 'preset' },
    wheelSensitivity: 0.3,
    minZoom: 0.1,
    maxZoom: 3,
    boxSelectionEnabled: false,
  });

  cy.on('tap', 'node', handleNodeTap);
  cy.on('dragfreeon', 'node', handleNodeDragEnd);
  cy.on('tap', function(e) {
    if (e.target === cy && connectModeActive && edgeSourceId === null) {
      // clicked empty canvas — cancel connect mode
      exitConnectMode();
    }
  });

  // Edge right-click to delete (registered once)
  cy.on('cxttap', 'edge', async (e) => {
    const edge = e.target;
    const depId = edge.data('depId');
    if (!depId) return;
    if (!confirm('Удалить эту зависимость?')) return;
    try {
      const result = await depsApi.delete(depId);
      if (onEdgeCreated) onEdgeCreated(result);
    } catch (err) {
      toastError(err.message);
    }
  });

  // Keyboard: Esc cancels, C activates connect mode
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') exitConnectMode();
    if ((e.key === 'c' || e.key === 'с') && !e.target.matches('input,textarea,[contenteditable]')) {
      toggleConnectMode();
    }
  });

  return cy;
}

function buildStyle() {
  return [
    {
      selector: 'node',
      style: {
        'width': 160,
        'height': 48,
        'shape': 'roundrectangle',
        'background-color': 'data(bgColor)',
        'border-color': 'data(borderColor)',
        'border-width': 2,
        'label': 'data(label)',
        'color': 'data(textColor)',
        'font-size': 12,
        'font-family': 'Inter, sans-serif',
        'font-weight': 500,
        'text-valign': 'center',
        'text-halign': 'center',
        'text-wrap': 'ellipsis',
        'text-max-width': 140,
        'cursor': 'pointer',
        'transition-property': 'background-color, border-color',
        'transition-duration': '0.2s',
      }
    },
    {
      selector: 'node:selected',
      style: {
        'border-width': 3,
        'border-color': '#a78bfa',
        'background-color': '#2d1f5e',
      }
    },
    {
      selector: 'node.edge-source',
      style: {
        'border-width': 3,
        'border-color': '#a78bfa',
        'border-style': 'dashed',
      }
    },
    {
      selector: 'node.edge-target-hover',
      style: {
        'border-width': 3,
        'border-color': '#c4b5fd',
      }
    },
    {
      selector: 'edge',
      style: {
        'width': 2,
        'line-color': '#374151',
        'target-arrow-color': '#374151',
        'target-arrow-shape': 'triangle',
        'curve-style': 'bezier',
        'arrow-scale': 1.2,
        'opacity': 0.8,
      }
    },
    {
      selector: 'edge:selected',
      style: {
        'line-color': '#a78bfa',
        'target-arrow-color': '#a78bfa',
        'width': 2.5,
      }
    },
  ];
}

function handleNodeTap(e) {
  const node = e.target;
  const taskId = parseInt(node.id());

  // In connect mode: first click = source, second click = target
  if (connectModeActive) {
    if (edgeSourceId === null) {
      // Select source
      setEdgeSource(taskId, node);
    } else if (edgeSourceId === taskId) {
      // Clicked same node — deselect source, stay in connect mode
      clearEdgeSource();
    } else {
      // Select target — create edge
      finishEdgeCreation(taskId);
    }
    return;
  }

  // Also support Shift+click as shortcut (kept for power users)
  if (e.originalEvent && e.originalEvent.shiftKey) {
    if (!connectModeActive) enterConnectMode();
    if (edgeSourceId === null) {
      setEdgeSource(taskId, node);
    } else {
      finishEdgeCreation(taskId);
    }
    return;
  }

  // Normal click — open task modal
  if (onTaskClick) onTaskClick(taskId);
}

export function toggleConnectMode() {
  if (connectModeActive) exitConnectMode();
  else enterConnectMode();
}

export function enterConnectMode() {
  connectModeActive = true;
  edgeSourceId = null;
  getConnectBtn()?.classList.add('active');
  getOverlay()?.classList.remove('hidden');
  updateOverlayStep(1);
  // Change cursor on all nodes
  cy.nodes().style('cursor', 'crosshair');
}

export function exitConnectMode() {
  connectModeActive = false;
  clearEdgeSource();
  getConnectBtn()?.classList.remove('active');
  getOverlay()?.classList.add('hidden');
  cy.nodes().style('cursor', 'pointer');
}

function setEdgeSource(taskId, node) {
  // Clear previous source highlight
  if (edgeSourceId !== null) {
    cy.$(`#${edgeSourceId}`).removeClass('edge-source');
  }
  edgeSourceId = taskId;
  const n = node || cy.$(`#${taskId}`);
  n.addClass('edge-source');

  // Update overlay
  updateOverlayStep(2);
  const labelEl = document.getElementById('edge-source-label');
  const nameEl = document.getElementById('edge-source-name');
  if (labelEl && nameEl) {
    nameEl.textContent = n.data('label');
    labelEl.classList.remove('hidden');
  }

  // Hover effect on other nodes
  cy.nodes().not(`#${taskId}`).on('mouseover', addHoverClass);
  cy.nodes().not(`#${taskId}`).on('mouseout', removeHoverClass);
}

function clearEdgeSource() {
  if (edgeSourceId !== null) {
    cy.$(`#${edgeSourceId}`).removeClass('edge-source');
    cy.nodes().removeClass('edge-target-hover');
    cy.nodes().off('mouseover', addHoverClass);
    cy.nodes().off('mouseout', removeHoverClass);
    edgeSourceId = null;
  }
  document.getElementById('edge-source-label')?.classList.add('hidden');
  if (connectModeActive) updateOverlayStep(1);
}

function updateOverlayStep(step) {
  const s1num = document.querySelector('#edge-step-1 .edge-step-num');
  const s2num = document.querySelector('#edge-step-2 .edge-step-num');
  if (!s1num || !s2num) return;
  if (step === 1) {
    s1num.className = 'edge-step-num active';
    s2num.className = 'edge-step-num';
  } else {
    s1num.className = 'edge-step-num done';
    s2num.className = 'edge-step-num active';
  }
}

function handleNodeDragEnd(e) {
  const node = e.target;
  const pos = node.position();
  const taskId = parseInt(node.id());
  if (onNodeMoved) onNodeMoved(taskId, pos.x, pos.y);
}

function addHoverClass(e) { e.target.addClass('edge-target-hover'); }
function removeHoverClass(e) { e.target.removeClass('edge-target-hover'); }

export function cancelEdgeCreation() { exitConnectMode(); }

async function finishEdgeCreation(targetId) {
  const sourceId = edgeSourceId;
  clearEdgeSource();
  // Stay in connect mode so user can create more edges
  updateOverlayStep(1);

  if (sourceId === targetId) {
    toastError('Задача не может зависеть от самой себя');
    return;
  }

  try {
    const result = await depsApi.create(targetId, sourceId);
    if (onEdgeCreated) onEdgeCreated(result);
  } catch (err) {
    toastError(err.message);
  }
}

export function renderGraph(tasks, deps) {
  if (!cy) return;

  cy.elements().remove();

  // Pre-compute available set for correct coloring
  // tasks may already have .color from server/mock, but recompute to be safe
  const elements = [];

  for (const task of tasks) {
    const ck = getColorKey(task);
    const colors = COLORS();
    const c = colors[ck] || colors.blocked;
    elements.push({
      group: 'nodes',
      data: {
        id: String(task.id),
        label: task.title,
        bgColor: c.bg,
        borderColor: c.border,
        textColor: c.text,
        status: task.status,
        colorKey: ck,
      },
      position: { x: task.position_x || 100, y: task.position_y || 100 },
    });
  }

  for (const dep of deps) {
    const edgeId = `e${dep.id}`;
    // Skip if source or target node doesn't exist
    const srcExists = tasks.some(t => String(t.id) === String(dep.depends_on_task_id));
    const dstExists = tasks.some(t => String(t.id) === String(dep.task_id));
    if (!srcExists || !dstExists) continue;

    elements.push({
      group: 'edges',
      data: {
        id: edgeId,
        source: String(dep.depends_on_task_id),
        target: String(dep.task_id),
        depId: dep.id,
      },
    });
  }

  cy.add(elements);
}

export function updateNodeColor(taskId, colorKey) {
  if (!cy) return;
  const node = cy.$(`#${taskId}`);
  if (!node.length) return;
  const colors = COLORS();
  const c = colors[colorKey] || colors.blocked;
  node.data('bgColor', c.bg);
  node.data('borderColor', c.border);
  node.data('textColor', c.text);
  node.data('colorKey', colorKey);
}

export function updateNodeLabel(taskId, label) {
  if (!cy) return;
  cy.$(`#${taskId}`).data('label', label);
}

export function addNode(task, colorKey) {
  if (!cy) return;
  const ck = colorKey || getColorKey(task);
  const colors = COLORS();
  const c = colors[ck] || colors.blocked;
  cy.add({
    group: 'nodes',
    data: {
      id: String(task.id),
      label: task.title,
      bgColor: c.bg,
      borderColor: c.border,
      textColor: c.text,
      status: task.status,
      colorKey: ck,
    },
    position: { x: task.position_x || 150, y: task.position_y || 150 },
  });
}

export function removeNode(taskId) {
  if (!cy) return;
  cy.$(`#${taskId}`).remove();
}

export function addEdge(dep) {
  if (!cy) return;
  const edgeId = `e${dep.id}`;
  if (cy.$(`#${edgeId}`).length) return;
  cy.add({
    group: 'edges',
    data: {
      id: edgeId,
      source: String(dep.depends_on_task_id),
      target: String(dep.task_id),
      depId: dep.id,
    },
  });
}

export function removeEdge(depId) {
  if (!cy) return;
  cy.$(`#e${depId}`).remove();
}

export function focusNode(taskId) {
  if (!cy) return;
  const node = cy.$(`#${taskId}`);
  if (!node.length) return;
  cy.animate({ center: { eles: node }, zoom: 1.5 }, { duration: 400 });
  node.select();
}

export function fitGraph() {
  if (!cy) return;
  cy.fit(undefined, 40);
}

export function runLayout() {
  if (!cy) return;
  const layout = cy.layout({
    name: 'dagre',
    rankDir: 'LR',
    nodeSep: 60,
    rankSep: 120,
    padding: 40,
    animate: true,
    animationDuration: 400,
  });
  layout.run();
}

export function getCy() { return cy; }
