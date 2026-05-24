/**
 * GrafFlow API Client
 * Tries to connect to Flask backend. Falls back to localStorage mock automatically.
 */

import * as mock from './mockBackend.js';

const API_BASE = 'http://localhost:5000/api';
const BACKEND_CHECK_KEY = 'gf_backend_available';

let _token = localStorage.getItem('gf_token') || null;
let _useMock = null; // null = not yet determined

export function setToken(token) {
  _token = token;
  if (token) localStorage.setItem('gf_token', token);
  else localStorage.removeItem('gf_token');
}

export function getToken() { return _token; }

export function isUsingMock() { return _useMock === true; }

async function checkBackend() {
  if (_useMock !== null) return !_useMock;
  try {
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`${API_BASE}/auth/me`, {
      method: 'GET',
      signal: ctrl.signal,
      headers: { 'Authorization': 'Bearer invalid' }
    });
    clearTimeout(timeout);
    // Any HTTP response means backend is up
    _useMock = false;
    return true;
  } catch {
    _useMock = true;
    console.info('[GrafFlow] Backend unavailable — using localStorage mock');
    return false;
  }
}

async function request(method, path, body = null) {
  await checkBackend();
  if (_useMock) return null; // signal to use mock

  const headers = { 'Content-Type': 'application/json' };
  if (_token) headers['Authorization'] = `Bearer ${_token}`;

  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(`${API_BASE}${path}`, opts);
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const msg = data.error || data.message || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

// Wrap: try real API, fall back to mock on network error
async function call(method, path, body, mockFn) {
  await checkBackend();
  if (_useMock) {
    // Mock functions are synchronous but we wrap in try/catch
    try {
      return mockFn();
    } catch (err) {
      throw err;
    }
  }
  try {
    return await request(method, path, body);
  } catch (err) {
    // If it's a network error, switch to mock
    if (err.name === 'TypeError' || err.message.includes('fetch')) {
      _useMock = true;
      return mockFn();
    }
    throw err;
  }
}

// ===== AUTH =====
export const auth = {
  register: (username, email, password) =>
    call('POST', '/auth/register', { username, email, password },
      () => mock.auth.register(username, email, password)),

  login: (username, password) =>
    call('POST', '/auth/login', { username, password },
      () => mock.auth.login(username, password)),

  logout: () =>
    call('POST', '/auth/logout', null, () => mock.auth.logout()),

  me: () =>
    call('GET', '/auth/me', null, () => mock.auth.me()),
};

// ===== PROJECTS =====
export const projects = {
  list: () =>
    call('GET', '/projects', null, () => mock.projects.list()),

  create: (name, description) =>
    call('POST', '/projects', { name, description },
      () => mock.projects.create(name, description)),

  get: (id) =>
    call('GET', `/projects/${id}`, null, () => mock.projects.get(id)),

  update: (id, data) =>
    call('PUT', `/projects/${id}`, data, () => mock.projects.update(id, data)),

  delete: (id) =>
    call('DELETE', `/projects/${id}`, null, () => mock.projects.delete(id)),

  statusSummary: (id) =>
    call('GET', `/projects/${id}/status-summary`, null, () => mock.projects.statusSummary(id)),

  availableTasks: (id) =>
    call('GET', `/projects/${id}/available-tasks`, null, () => mock.projects.availableTasks(id)),

  importText: (id, text) =>
    call('POST', `/projects/${id}/import/text`, { text },
      () => mock.projects.importText(id, text)),
};

// ===== TASKS =====
export const tasks = {
  create: (projectId, title, description, posX, posY) =>
    call('POST', '/tasks', { project_id: projectId, title, description, position_x: posX, position_y: posY },
      () => mock.tasks.create(projectId, title, description, posX, posY)),

  get: (id) =>
    call('GET', `/tasks/${id}`, null, () => mock.tasks.get(id)),

  update: (id, data) =>
    call('PUT', `/tasks/${id}`, data, () => mock.tasks.update(id, data)),

  delete: (id) =>
    call('DELETE', `/tasks/${id}`, null, () => mock.tasks.delete(id)),

  getStatus: (id) =>
    call('GET', `/tasks/${id}/status`, null, () => mock.tasks.getStatus(id)),
};

// ===== DEPENDENCIES =====
export const dependencies = {
  create: (taskId, dependsOnTaskId) =>
    call('POST', '/dependencies', { task_id: taskId, depends_on_task_id: dependsOnTaskId },
      () => mock.dependencies.create(taskId, dependsOnTaskId)),

  delete: (depId) =>
    call('DELETE', `/dependencies/${depId}`, null, () => mock.dependencies.delete(depId)),
};
