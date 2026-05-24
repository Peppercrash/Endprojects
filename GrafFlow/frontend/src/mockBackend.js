/**
 * Mock backend using localStorage.
 * Activated when the real Flask backend is unreachable.
 * Implements the same API surface as api.js.
 */

import {
  computeStatusSummary, computeAvailableTasks, getColorKey,
  detectCycleWithNewEdge, parseTextImport, computeLayout
} from './graphLocal.js';

const DB_KEY = 'gf_mock_db';

function loadDB() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    return raw ? JSON.parse(raw) : { users: [], projects: [], tasks: [], dependencies: [], exports: [] };
  } catch { return { users: [], projects: [], tasks: [], dependencies: [], exports: [] }; }
}

function saveDB(db) {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
}

function nextId(arr) {
  return arr.length ? Math.max(...arr.map(x => x.id)) + 1 : 1;
}

function now() { return new Date().toISOString(); }

let _currentUserId = null;
const SESSION_KEY = 'gf_mock_session';

function getSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { return null; }
}
function setSession(userId) {
  if (userId) localStorage.setItem(SESSION_KEY, JSON.stringify({ userId }));
  else localStorage.removeItem(SESSION_KEY);
}

function requireAuth() {
  const s = getSession();
  if (!s) throw new Error('Не авторизован');
  return s.userId;
}

function enrichTasks(tasks, deps) {
  const available = computeAvailableTasks(tasks, deps);
  const colorMap = { done: 'green', in_progress: 'yellow', available: 'purple', blocked: 'black' };
  return tasks.map(t => {
    const ck = getColorKey(t, available);
    return { ...t, color: colorMap[ck] };
  });
}

// ===== AUTH =====
export const auth = {
  register(username, email, password) {
    const db = loadDB();
    if (db.users.find(u => u.username === username))
      throw new Error('Пользователь с таким именем уже существует');
    if (db.users.find(u => u.email === email))
      throw new Error('Пользователь с таким email уже существует');
    const user = { id: nextId(db.users), username, email, password_hash: btoa(password), created_at: now() };
    db.users.push(user);
    saveDB(db);
    setSession(user.id);
    const token = btoa(JSON.stringify({ userId: user.id }));
    return { token, user: { id: user.id, username: user.username, email: user.email, created_at: user.created_at } };
  },
  login(username, password) {
    const db = loadDB();
    const user = db.users.find(u => u.username === username);
    if (!user || user.password_hash !== btoa(password))
      throw new Error('Неверное имя пользователя или пароль');
    setSession(user.id);
    const token = btoa(JSON.stringify({ userId: user.id }));
    return { token, user: { id: user.id, username: user.username, email: user.email, created_at: user.created_at } };
  },
  logout() { setSession(null); return { message: 'Выход выполнен' }; },
  me() {
    const userId = requireAuth();
    const db = loadDB();
    const user = db.users.find(u => u.id === userId);
    if (!user) throw new Error('Пользователь не найден');
    return { user: { id: user.id, username: user.username, email: user.email, created_at: user.created_at } };
  },
};

// ===== PROJECTS =====
export const projects = {
  list() {
    const userId = requireAuth();
    const db = loadDB();
    const userProjects = db.projects.filter(p => p.user_id === userId);
    return {
      projects: userProjects.map(p => {
        const tasks = db.tasks.filter(t => t.project_id === p.id);
        const deps = db.dependencies.filter(d => d.project_id === p.id);
        const summary = computeStatusSummary(tasks, deps);
        return { ...p, completion_percentage: summary.completion_percentage, task_count: tasks.length };
      })
    };
  },
  create(name, description) {
    const userId = requireAuth();
    const db = loadDB();
    const project = { id: nextId(db.projects), name, description: description || '', user_id: userId, created_at: now(), updated_at: now() };
    db.projects.push(project);
    saveDB(db);
    return { project };
  },
  get(id) {
    const userId = requireAuth();
    const db = loadDB();
    const project = db.projects.find(p => p.id === id && p.user_id === userId);
    if (!project) throw new Error('Проект не найден');
    const tasks = db.tasks.filter(t => t.project_id === id);
    const deps = db.dependencies.filter(d => d.project_id === id);
    const enriched = enrichTasks(tasks, deps);
    const summary = computeStatusSummary(tasks, deps);
    return { project, tasks: enriched, dependencies: deps, summary };
  },
  update(id, data) {
    const userId = requireAuth();
    const db = loadDB();
    const project = db.projects.find(p => p.id === id && p.user_id === userId);
    if (!project) throw new Error('Проект не найден');
    if (data.name) project.name = data.name;
    if (data.description !== undefined) project.description = data.description;
    project.updated_at = now();
    saveDB(db);
    return { project };
  },
  delete(id) {
    const userId = requireAuth();
    const db = loadDB();
    const idx = db.projects.findIndex(p => p.id === id && p.user_id === userId);
    if (idx === -1) throw new Error('Проект не найден');
    db.projects.splice(idx, 1);
    db.tasks = db.tasks.filter(t => t.project_id !== id);
    db.dependencies = db.dependencies.filter(d => d.project_id !== id);
    saveDB(db);
    return { message: 'Проект удалён' };
  },
  statusSummary(id) {
    const userId = requireAuth();
    const db = loadDB();
    const project = db.projects.find(p => p.id === id && p.user_id === userId);
    if (!project) throw new Error('Проект не найден');
    const tasks = db.tasks.filter(t => t.project_id === id);
    const deps = db.dependencies.filter(d => d.project_id === id);
    return { summary: computeStatusSummary(tasks, deps) };
  },
  availableTasks(id) {
    const userId = requireAuth();
    const db = loadDB();
    const project = db.projects.find(p => p.id === id && p.user_id === userId);
    if (!project) throw new Error('Проект не найден');
    const tasks = db.tasks.filter(t => t.project_id === id);
    const deps = db.dependencies.filter(d => d.project_id === id);
    const available = computeAvailableTasks(tasks, deps);
    return { available_tasks: tasks.filter(t => available.has(t.id)) };
  },
  importText(id, text) {
    const userId = requireAuth();
    const db = loadDB();
    const project = db.projects.find(p => p.id === id && p.user_id === userId);
    if (!project) throw new Error('Проект не найден');

    const { tasks: parsedTasks, deps: parsedDeps, errors } = parseTextImport(text);
    if (errors.length) throw new Error(errors.join('; '));

    const idMap = {};
    const newTaskObjs = [];

    for (const pt of parsedTasks) {
      const task = {
        id: nextId([...db.tasks, ...newTaskObjs]),
        project_id: id,
        title: pt.title.slice(0, 200),
        description: '',
        status: 'waiting',
        position_x: 100,
        position_y: 100,
        created_at: now(),
        updated_at: now(),
      };
      idMap[pt.id] = task;
      newTaskObjs.push(task);
    }

    // Compute layout
    const layoutTasks = newTaskObjs.map(t => ({ id: t.id }));
    const layoutDeps = parsedDeps
      .filter(d => idMap[d.from] && idMap[d.to])
      .map(d => ({ depends_on_task_id: idMap[d.from].id, task_id: idMap[d.to].id }));
    const positions = computeLayout(layoutTasks, layoutDeps);
    for (const t of newTaskObjs) {
      const pos = positions[t.id];
      if (pos) { t.position_x = pos.x; t.position_y = pos.y; }
    }

    db.tasks.push(...newTaskObjs);

    const existingDeps = db.dependencies.filter(d => d.project_id === id);
    const warnings = [];
    let createdDepsCount = 0;
    // Track newly added deps for cycle detection within the same import
    const addedDeps = [...existingDeps];
    const allProjectTasks = db.tasks.filter(t => t.project_id === id);

    for (const pd of parsedDeps) {
      if (!idMap[pd.from] || !idMap[pd.to]) continue;
      const srcId = idMap[pd.from].id;
      const dstId = idMap[pd.to].id;

      const { hasCycle, path } = detectCycleWithNewEdge(allProjectTasks, addedDeps, srcId, dstId);
      if (hasCycle) {
        warnings.push(`Цикл: ${path.join(' → ')}`);
        continue;
      }

      const dep = {
        id: nextId(db.dependencies),
        task_id: dstId,
        depends_on_task_id: srcId,
        project_id: id,
        created_at: now(),
      };
      db.dependencies.push(dep);
      addedDeps.push(dep);
      createdDepsCount++;
    }

    saveDB(db);

    const allTasks = db.tasks.filter(t => t.project_id === id);
    const allDeps = db.dependencies.filter(d => d.project_id === id);
    const enriched = enrichTasks(allTasks, allDeps);
    const summary = computeStatusSummary(allTasks, allDeps);

    const result = {
      tasks: enriched,
      dependencies: allDeps,
      summary,
      imported: { tasks: newTaskObjs.length, dependencies: createdDepsCount },
    };
    if (warnings.length) result.warnings = warnings;
    return result;
  },
};

// ===== TASKS =====
export const tasks = {
  create(projectId, title, description, posX, posY) {
    const userId = requireAuth();
    const db = loadDB();
    const project = db.projects.find(p => p.id === projectId && p.user_id === userId);
    if (!project) throw new Error('Проект не найден');
    const task = {
      id: nextId(db.tasks),
      project_id: projectId,
      title: title.slice(0, 200),
      description: (description || '').slice(0, 1000),
      status: 'waiting',
      position_x: posX || 100,
      position_y: posY || 100,
      created_at: now(),
      updated_at: now(),
    };
    db.tasks.push(task);
    saveDB(db);
    const allTasks = db.tasks.filter(t => t.project_id === projectId);
    const allDeps = db.dependencies.filter(d => d.project_id === projectId);
    const available = computeAvailableTasks(allTasks, allDeps);
    const colorMap = { done: 'green', in_progress: 'yellow', available: 'purple', blocked: 'black' };
    const ck = getColorKey(task, available);
    return { task: { ...task, color: colorMap[ck] } };
  },
  get(id) {
    const userId = requireAuth();
    const db = loadDB();
    const task = db.tasks.find(t => t.id === id);
    if (!task) throw new Error('Задача не найдена');
    const project = db.projects.find(p => p.id === task.project_id && p.user_id === userId);
    if (!project) throw new Error('Доступ запрещён');
    return { task };
  },
  update(id, data) {
    const userId = requireAuth();
    const db = loadDB();
    const task = db.tasks.find(t => t.id === id);
    if (!task) throw new Error('Задача не найдена');
    const project = db.projects.find(p => p.id === task.project_id && p.user_id === userId);
    if (!project) throw new Error('Доступ запрещён');

    if (data.title !== undefined) task.title = data.title.slice(0, 200);
    if (data.description !== undefined) task.description = data.description.slice(0, 1000);
    if (data.status !== undefined) {
      if (!['waiting', 'in_progress', 'done'].includes(data.status))
        throw new Error('Недопустимый статус');
      task.status = data.status;
    }
    if (data.position_x !== undefined) task.position_x = data.position_x;
    if (data.position_y !== undefined) task.position_y = data.position_y;
    task.updated_at = now();
    saveDB(db);

    const allTasks = db.tasks.filter(t => t.project_id === task.project_id);
    const allDeps = db.dependencies.filter(d => d.project_id === task.project_id);
    const available = computeAvailableTasks(allTasks, allDeps);
    const colorMap = { done: 'green', in_progress: 'yellow', available: 'purple', blocked: 'black' };
    const ck = getColorKey(task, available);
    const summary = computeStatusSummary(allTasks, allDeps);
    return { task: { ...task, color: colorMap[ck] }, summary };
  },
  delete(id) {
    const userId = requireAuth();
    const db = loadDB();
    const idx = db.tasks.findIndex(t => t.id === id);
    if (idx === -1) throw new Error('Задача не найдена');
    const task = db.tasks[idx];
    const project = db.projects.find(p => p.id === task.project_id && p.user_id === userId);
    if (!project) throw new Error('Доступ запрещён');
    db.tasks.splice(idx, 1);
    db.dependencies = db.dependencies.filter(d => d.task_id !== id && d.depends_on_task_id !== id);
    saveDB(db);
    return { message: 'Задача удалена' };
  },
  getStatus(id) {
    const userId = requireAuth();
    const db = loadDB();
    const task = db.tasks.find(t => t.id === id);
    if (!task) throw new Error('Задача не найдена');
    return { status: task.status };
  },
};

// ===== DEPENDENCIES =====
export const dependencies = {
  create(taskId, dependsOnTaskId) {
    const userId = requireAuth();
    const db = loadDB();
    const task = db.tasks.find(t => t.id === taskId);
    if (!task) throw new Error('Задача не найдена');
    const project = db.projects.find(p => p.id === task.project_id && p.user_id === userId);
    if (!project) throw new Error('Доступ запрещён');

    if (taskId === dependsOnTaskId) throw new Error('Задача не может зависеть от самой себя');

    const existing = db.dependencies.find(d => d.task_id === taskId && d.depends_on_task_id === dependsOnTaskId);
    if (existing) throw new Error('Такая зависимость уже существует');

    const projectId = task.project_id;
    const allTasks = db.tasks.filter(t => t.project_id === projectId);
    const allDeps = db.dependencies.filter(d => d.project_id === projectId);

    const { hasCycle, path } = detectCycleWithNewEdge(allTasks, allDeps, dependsOnTaskId, taskId);
    if (hasCycle) {
      throw new Error(`Создание этой зависимости образует цикл: ${path.join(' → ')}`);
    }

    const dep = {
      id: nextId(db.dependencies),
      task_id: taskId,
      depends_on_task_id: dependsOnTaskId,
      project_id: projectId,
      created_at: now(),
    };
    db.dependencies.push(dep);
    saveDB(db);

    const updatedTasks = db.tasks.filter(t => t.project_id === projectId);
    const updatedDeps = db.dependencies.filter(d => d.project_id === projectId);
    const enriched = enrichTasks(updatedTasks, updatedDeps);
    const summary = computeStatusSummary(updatedTasks, updatedDeps);

    return { dependency: dep, tasks: enriched, summary };
  },
  delete(depId) {
    const userId = requireAuth();
    const db = loadDB();
    const idx = db.dependencies.findIndex(d => d.id === depId);
    if (idx === -1) throw new Error('Зависимость не найдена');
    const dep = db.dependencies[idx];
    const project = db.projects.find(p => p.id === dep.project_id && p.user_id === userId);
    if (!project) throw new Error('Доступ запрещён');
    db.dependencies.splice(idx, 1);
    saveDB(db);

    const projectId = dep.project_id;
    const updatedTasks = db.tasks.filter(t => t.project_id === projectId);
    const updatedDeps = db.dependencies.filter(d => d.project_id === projectId);
    const enriched = enrichTasks(updatedTasks, updatedDeps);
    const summary = computeStatusSummary(updatedTasks, updatedDeps);

    return { tasks: enriched, dependencies: updatedDeps, summary };
  },
};
