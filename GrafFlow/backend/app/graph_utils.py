"""
Graph utility functions for cycle detection, available task computation,
and status summary. Optimized for graphs up to 1000 nodes / 5000 edges.
"""
from collections import defaultdict, deque
from typing import List, Dict, Tuple, Optional, Set


def build_adjacency(tasks: List[dict], dependencies: List[dict]) -> Tuple[Dict, Dict]:
    """
    Build adjacency lists from task and dependency dicts.
    Returns (adj_forward, adj_backward):
      adj_forward[task_id]  = list of task_ids that depend ON task_id (successors)
      adj_backward[task_id] = list of task_ids that task_id depends ON (prerequisites)
    """
    adj_forward: Dict[int, List[int]] = defaultdict(list)
    adj_backward: Dict[int, List[int]] = defaultdict(list)

    task_ids = {t['id'] for t in tasks}

    for dep in dependencies:
        src = dep['depends_on_task_id']  # prerequisite
        dst = dep['task_id']             # dependent
        if src in task_ids and dst in task_ids:
            adj_forward[src].append(dst)
            adj_backward[dst].append(src)

    return adj_forward, adj_backward


def detect_cycle_with_new_edge(
    tasks: List[dict],
    dependencies: List[dict],
    new_from: int,
    new_to: int
) -> Tuple[bool, List[int]]:
    """
    Check if adding edge new_from -> new_to (new_to depends on new_from)
    would create a cycle. Returns (has_cycle, cycle_path).
    Uses DFS from new_to to see if we can reach new_from.
    """
    if new_from == new_to:
        return True, [new_from]

    adj_forward, _ = build_adjacency(tasks, dependencies)

    # Temporarily add the new edge
    adj_forward[new_from].append(new_to)

    # DFS from new_to to find if new_from is reachable
    visited: Set[int] = set()
    path: List[int] = []

    def dfs(node: int) -> bool:
        if node == new_from:
            return True
        if node in visited:
            return False
        visited.add(node)
        path.append(node)
        for neighbor in adj_forward.get(node, []):
            if dfs(neighbor):
                return True
        path.pop()
        return False

    has_cycle = dfs(new_to)
    cycle_path = [new_from] + path + [new_from] if has_cycle else []

    return has_cycle, cycle_path


def compute_available_tasks(tasks: List[dict], dependencies: List[dict]) -> Set[int]:
    """
    A task is 'available' (light-purple) if:
    - Its status is 'waiting'
    - ALL its prerequisites have status 'done'
    """
    _, adj_backward = build_adjacency(tasks, dependencies)
    status_map = {t['id']: t['status'] for t in tasks}

    available = set()
    for task in tasks:
        tid = task['id']
        if task['status'] != 'waiting':
            continue
        prereqs = adj_backward.get(tid, [])
        if all(status_map.get(p) == 'done' for p in prereqs):
            available.add(tid)

    return available


def compute_status_summary(tasks: List[dict], dependencies: List[dict]) -> dict:
    """
    Returns counts per visual color and completion percentage.
    Colors:
      green  = done
      yellow = in_progress
      purple = available (waiting + all prereqs done)
      black  = blocked (waiting + at least one prereq not done)
    """
    available = compute_available_tasks(tasks, dependencies)
    status_map = {t['id']: t['status'] for t in tasks}

    counts = {'green': 0, 'yellow': 0, 'purple': 0, 'black': 0}
    total = len(tasks)

    for task in tasks:
        tid = task['id']
        s = task['status']
        if s == 'done':
            counts['green'] += 1
        elif s == 'in_progress':
            counts['yellow'] += 1
        elif s == 'waiting':
            if tid in available:
                counts['purple'] += 1
            else:
                counts['black'] += 1

    completion = round((counts['green'] / total) * 100, 1) if total > 0 else 0

    return {
        'total': total,
        'done': counts['green'],
        'in_progress': counts['yellow'],
        'available': counts['purple'],
        'blocked': counts['black'],
        'completion_percentage': completion
    }


def get_visual_color(task_id: int, task_status: str, available_ids: Set[int]) -> str:
    """Map task status + availability to a color name."""
    if task_status == 'done':
        return 'green'
    if task_status == 'in_progress':
        return 'yellow'
    if task_id in available_ids:
        return 'purple'
    return 'black'


def parse_text_import(text: str) -> Tuple[List[dict], List[Tuple[str, str]], List[str]]:
    """
    Parse text import format.
    Tasks format:  - [ID] Task title
    Deps format:   ID1 -> ID2  or  ID1 → ID2  or  ID1-ID2
    Returns (tasks_list, deps_list, errors)
    """
    import re

    tasks = []
    deps = []
    errors = []
    task_ids: Set[str] = set()

    lines = text.strip().split('\n')

    for line in lines:
        line = line.strip()
        if not line:
            continue

        # Task line: - [ID] Title
        task_match = re.match(r'^-\s*\[([^\]]+)\]\s*(.+)$', line)
        if task_match:
            task_id = task_match.group(1).strip()
            title = task_match.group(2).strip()
            if task_id in task_ids:
                errors.append(f"Дублирующийся идентификатор задачи: {task_id}")
            else:
                task_ids.add(task_id)
                tasks.append({'id': task_id, 'title': title})
            continue

        # Dependency line: A -> B or A → B or A-B (numeric shorthand)
        dep_match = re.match(r'^([^\s\-→>]+)\s*(?:->|→|-)\s*([^\s]+)$', line)
        if dep_match:
            src = dep_match.group(1).strip()
            dst = dep_match.group(2).strip()
            deps.append((src, dst))
            continue

        # Numeric shorthand: 1-2, 1-3 (comma separated on one line)
        if re.match(r'^[\d\s,\-]+$', line):
            parts = [p.strip() for p in line.split(',')]
            for part in parts:
                num_match = re.match(r'^(\d+)-(\d+)$', part.strip())
                if num_match:
                    deps.append((num_match.group(1), num_match.group(2)))

    # Validate dependency references
    for src, dst in deps:
        if src not in task_ids:
            errors.append(f"Идентификатор задачи '{src}' в зависимости не найден в списке задач")
        if dst not in task_ids:
            errors.append(f"Идентификатор задачи '{dst}' в зависимости не найден в списке задач")

    return tasks, deps, errors


def compute_layout(tasks: List[dict], dependencies: List[dict]) -> Dict[int, Tuple[float, float]]:
    """
    Compute a simple layered (topological) layout for imported graphs.
    Returns {task_id: (x, y)}
    """
    if not tasks:
        return {}

    _, adj_backward = build_adjacency(tasks, dependencies)
    task_ids = [t['id'] for t in tasks]

    # Compute in-degree for topological sort
    in_degree = {tid: 0 for tid in task_ids}
    adj_forward, _ = build_adjacency(tasks, dependencies)

    for tid in task_ids:
        for succ in adj_forward.get(tid, []):
            in_degree[succ] = in_degree.get(succ, 0) + 1

    # BFS layering
    layers: Dict[int, int] = {}
    queue = deque()

    for tid in task_ids:
        if in_degree.get(tid, 0) == 0:
            queue.append(tid)
            layers[tid] = 0

    while queue:
        node = queue.popleft()
        for succ in adj_forward.get(node, []):
            layers[succ] = max(layers.get(succ, 0), layers[node] + 1)
            in_degree[succ] -= 1
            if in_degree[succ] == 0:
                queue.append(succ)

    # Assign positions
    layer_counts: Dict[int, int] = defaultdict(int)
    positions: Dict[int, Tuple[float, float]] = {}

    H_SPACING = 220
    V_SPACING = 130

    for tid in task_ids:
        layer = layers.get(tid, 0)
        col = layer_counts[layer]
        layer_counts[layer] += 1
        x = layer * H_SPACING + 80
        y = col * V_SPACING + 80
        positions[tid] = (x, y)

    return positions
