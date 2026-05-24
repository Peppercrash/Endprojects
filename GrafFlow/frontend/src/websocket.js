/**
 * GrafFlow WebSocket client (Socket.IO).
 * Connects to Flask-SocketIO backend for real-time project updates.
 * Falls back gracefully when backend is unavailable.
 */

const WS_URL = 'http://localhost:5000';

let socket = null;
let currentProjectId = null;
let _onTaskUpdated = null;
let _onDependencyChanged = null;
let _onTaskCreated = null;
let _onTaskDeleted = null;
let _connected = false;

export function initWebSocket(token) {
  // Check if Socket.IO is available (loaded via CDN)
  if (typeof window === 'undefined' || typeof window.io === 'undefined') return;
  if (socket) return;

  try {
    socket = window.io(WS_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      timeout: 3000,
      reconnectionAttempts: 3,
    });

    socket.on('connect', () => {
      _connected = true;
      if (currentProjectId) joinProject(currentProjectId);
    });

    socket.on('disconnect', () => {
      _connected = false;
    });

    socket.on('connect_error', () => {
      // Backend unavailable — silent fail, mock mode handles everything
      _connected = false;
    });

    socket.on('task_updated', (data) => {
      if (_onTaskUpdated) _onTaskUpdated(data);
    });

    socket.on('task_created', (data) => {
      if (_onTaskCreated) _onTaskCreated(data);
    });

    socket.on('task_deleted', (data) => {
      if (_onTaskDeleted) _onTaskDeleted(data);
    });

    socket.on('dependency_changed', (data) => {
      if (_onDependencyChanged) _onDependencyChanged(data);
    });

  } catch (e) {
    // Socket.IO unavailable
  }
}

export function joinProject(projectId) {
  currentProjectId = projectId;
  if (socket && _connected) {
    socket.emit('join_project', { project_id: projectId });
  }
}

export function leaveProject(projectId) {
  if (socket && _connected && projectId) {
    socket.emit('leave_project', { project_id: projectId });
  }
  currentProjectId = null;
}

export function onTaskUpdated(fn) { _onTaskUpdated = fn; }
export function onDependencyChanged(fn) { _onDependencyChanged = fn; }
export function onTaskCreated(fn) { _onTaskCreated = fn; }
export function onTaskDeleted(fn) { _onTaskDeleted = fn; }

export function isConnected() { return _connected; }

export function disconnectWebSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
    _connected = false;
  }
}
