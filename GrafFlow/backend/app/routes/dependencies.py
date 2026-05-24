from flask import Blueprint, request, jsonify
from flask_jwt_extended import jwt_required, get_jwt_identity
from app import db
from app.models import Project, Task, Dependency
from app.graph_utils import detect_cycle_with_new_edge, compute_available_tasks, get_visual_color, compute_status_summary
from app.decorators import dependency_owner_required

dependencies_bp = Blueprint('dependencies', __name__)


@dependencies_bp.route('', methods=['POST'])
@jwt_required()
def create_dependency():
    user_id = int(get_jwt_identity())
    data = request.get_json()
    if not data:
        return jsonify({'error': 'Нет данных'}), 400

    task_id = data.get('task_id')
    depends_on_id = data.get('depends_on_task_id')

    if not task_id or not depends_on_id:
        return jsonify({'error': 'task_id и depends_on_task_id обязательны'}), 400

    if task_id == depends_on_id:
        return jsonify({'error': 'Задача не может зависеть от самой себя'}), 422

    task = Task.query.get(task_id)
    depends_on = Task.query.get(depends_on_id)

    if not task or not depends_on:
        return jsonify({'error': 'Задача не найдена'}), 404

    if task.project_id != depends_on.project_id:
        return jsonify({'error': 'Задачи должны принадлежать одному проекту'}), 422

    project = Project.query.filter_by(id=task.project_id, user_id=user_id).first()
    if not project:
        return jsonify({'error': 'Доступ запрещён'}), 403

    project_id = task.project_id

    existing = Dependency.query.filter_by(task_id=task_id, depends_on_task_id=depends_on_id).first()
    if existing:
        return jsonify({'error': 'Такая зависимость уже существует'}), 422

    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=project_id).all()]

    has_cycle, cycle_path = detect_cycle_with_new_edge(tasks, deps, depends_on_id, task_id)
    if has_cycle:
        cycle_str = ' → '.join(str(x) for x in cycle_path)
        return jsonify({'error': f'Создание этой зависимости образует цикл: {cycle_str}'}), 422

    dep = Dependency(task_id=task_id, depends_on_task_id=depends_on_id, project_id=project_id)
    db.session.add(dep)
    db.session.commit()

    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=project_id).all()]
    available = compute_available_tasks(tasks, deps)
    summary = compute_status_summary(tasks, deps)
    tasks_with_color = [{**t, 'color': get_visual_color(t['id'], t['status'], available)} for t in tasks]

    from app.websocket import notify_dependency_changed
    notify_dependency_changed(project_id, tasks_with_color, deps, summary)

    return jsonify({'dependency': dep.to_dict(), 'tasks': tasks_with_color, 'summary': summary}), 201


@dependencies_bp.route('/<int:dep_id>', methods=['DELETE'])
@dependency_owner_required
def delete_dependency(dep_id, dep, project, user_id):
    project_id = dep.project_id
    db.session.delete(dep)
    db.session.commit()

    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=project_id).all()]
    available = compute_available_tasks(tasks, deps)
    summary = compute_status_summary(tasks, deps)
    tasks_with_color = [{**t, 'color': get_visual_color(t['id'], t['status'], available)} for t in tasks]

    from app.websocket import notify_dependency_changed
    notify_dependency_changed(project_id, tasks_with_color, deps, summary)

    return jsonify({'tasks': tasks_with_color, 'dependencies': deps, 'summary': summary}), 200
