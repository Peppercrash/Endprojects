/**
 * Client-side graph algorithms (cycle detection, available tasks, layout).
 * Mirrors backend logic for instant UI feedback without a server round-trip.
 */

export function buildAdjacency(tasks, deps) {
  const forward = {};
  const backward = {};
  const taskIds = new Set(tasks.map(t => t.id));

  for (const t of tasks) { forward[t.id] = []; backward[t.id] = []; }

  for (const dep of deps) {
    const src = dep.depends_on_task_id;
    const dst = dep.task_id;
    if (taskIds.has(src) && taskIds.has(dst)) {
      forward[src].push(dst);
      backward[dst].push(src);
    }
  }
  return { forward, backward };
}

export function detectCycleWithNewEdge(tasks, deps, newFrom, newTo) {
  if (newFrom === newTo) return { hasCycle: true, path: [newFrom] };

  const { forward } = buildAdjacency(tasks, deps);
  if (!forward[newFrom]) forward[newFrom] = [];
  forward[newFrom].push(newTo);

  const visited = new Set();
  const path = [];

  function dfs(node) {
    if (node === newFrom) return true;
    if (visited.has(node)) return false;
    visited.add(node);
    path.push(node);
    for (const nb of (forward[node] || [])) {
      if (dfs(nb)) return true;
    }
    path.pop();
    return false;
  }

  const hasCycle = dfs(newTo);
  const cyclePath = hasCycle ? [newFrom, ...path, newFrom] : [];
  return { hasCycle, path: cyclePath };
}

export function computeAvailableTasks(tasks, deps) {
  const { backward } = buildAdjacency(tasks, deps);
  const statusMap = {};
  for (const t of tasks) statusMap[t.id] = t.status;

  const available = new Set();
  for (const t of tasks) {
    if (t.status !== 'waiting') continue;
    const prereqs = backward[t.id] || [];
    if (prereqs.every(p => statusMap[p] === 'done')) {
      available.add(t.id);
    }
  }
  return available;
}

export function computeStatusSummary(tasks, deps) {
  const available = computeAvailableTasks(tasks, deps);
  let done = 0, inProgress = 0, avail = 0, blocked = 0;

  for (const t of tasks) {
    if (t.status === 'done') done++;
    else if (t.status === 'in_progress') inProgress++;
    else if (available.has(t.id)) avail++;
    else blocked++;
  }

  const total = tasks.length;
  return {
    total,
    done,
    in_progress: inProgress,
    available: avail,
    blocked,
    completion_percentage: total > 0 ? Math.round((done / total) * 100 * 10) / 10 : 0,
  };
}

export function getColorKey(task, availableIds) {
  if (task.status === 'done') return 'done';
  if (task.status === 'in_progress') return 'in_progress';
  if (availableIds.has(task.id)) return 'available';
  return 'blocked';
}

export function computeLayout(tasks, deps) {
  if (!tasks.length) return {};

  const { forward } = buildAdjacency(tasks, deps);
  const inDegree = {};
  for (const t of tasks) inDegree[t.id] = 0;
  for (const t of tasks) {
    for (const succ of (forward[t.id] || [])) {
      inDegree[succ] = (inDegree[succ] || 0) + 1;
    }
  }

  const layers = {};
  const queue = [];
  for (const t of tasks) {
    if (inDegree[t.id] === 0) { queue.push(t.id); layers[t.id] = 0; }
  }

  let qi = 0;
  while (qi < queue.length) {
    const node = queue[qi++];
    for (const succ of (forward[node] || [])) {
      layers[succ] = Math.max(layers[succ] || 0, layers[node] + 1);
      inDegree[succ]--;
      if (inDegree[succ] === 0) queue.push(succ);
    }
  }

  const layerCounts = {};
  const positions = {};
  const H = 220, V = 130;

  for (const t of tasks) {
    const layer = layers[t.id] || 0;
    const col = layerCounts[layer] || 0;
    layerCounts[layer] = col + 1;
    positions[t.id] = { x: layer * H + 100, y: col * V + 100 };
  }

  return positions;
}

export function parseTextImport(text) {
  const tasks = [];
  const deps = [];
  const errors = [];
  const taskIds = new Set();

  const lines = text.trim().split('\n');

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Task: - [ID] Title
    const taskMatch = line.match(/^-\s*\[([^\]]+)\]\s*(.+)$/);
    if (taskMatch) {
      const id = taskMatch[1].trim();
      const title = taskMatch[2].trim();
      if (taskIds.has(id)) {
        errors.push(`Дублирующийся идентификатор: ${id}`);
      } else {
        taskIds.add(id);
        tasks.push({ id, title });
      }
      continue;
    }

    // Dependency: A -> B or A → B (with optional spaces)
    const depArrowMatch = line.match(/^(\S+)\s*(?:->|→)\s*(\S+)$/);
    if (depArrowMatch) {
      deps.push({ from: depArrowMatch[1].trim(), to: depArrowMatch[2].trim() });
      continue;
    }

    // Numeric shorthand on one line: 1-2, 1-3, 3-4
    // Only treat as deps if line contains commas OR matches single N-N pattern
    if (/^[\d\s,\-]+$/.test(line)) {
      const parts = line.split(',');
      let foundAny = false;
      for (const part of parts) {
        const nm = part.trim().match(/^(\d+)\s*-\s*(\d+)$/);
        if (nm) {
          deps.push({ from: nm[1], to: nm[2] });
          foundAny = true;
        }
      }
      if (foundAny) continue;
    }
  }

  // Validate dep references
  for (const dep of deps) {
    if (!taskIds.has(dep.from))
      errors.push(`Идентификатор '${dep.from}' в зависимости не найден в списке задач`);
    if (!taskIds.has(dep.to))
      errors.push(`Идентификатор '${dep.to}' в зависимости не найден в списке задач`);
  }

  return { tasks, deps, errors };
}
