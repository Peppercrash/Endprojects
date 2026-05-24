from flask import Blueprint, request, jsonify
from flask_jwt_extended import jwt_required, get_jwt_identity
from app import db
from app.models import Project, Task, Dependency
from app.graph_utils import compute_available_tasks, get_visual_color, compute_status_summary
from app.decorators import task_owner_required

tasks_bp = Blueprint('tasks', __name__)

VALID_STATUSES = {'waiting', 'in_progress', 'done'}


@tasks_bp.route('', methods=['POST'])
@jwt_required()
def create_task():
    user_id = int(get_jwt_identity())
    data = request.get_json()
    if not data:
        return jsonify({'error': 'Нет данных'}), 400

    project_id = data.get('project_id')
    if not project_id:
        return jsonify({'error': 'project_id обязателен'}), 400

    project = Project.query.filter_by(id=project_id, user_id=user_id).first()
    if not project:
        return jsonify({'error': 'Проект не найден'}), 404

    title = data.get('title', '').strip()
    if not title:
        return jsonify({'error': 'Название задачи обязательно'}), 400
    if len(title) > 200:
        return jsonify({'error': 'Название не должно превышать 200 символов'}), 400

    description = data.get('description', '').strip()
    if len(description) > 1000:
        return jsonify({'error': 'Описание не должно превышать 1000 символов'}), 400

    task = Task(
        project_id=project_id, title=title, description=description,
        status='waiting',
        position_x=data.get('position_x', 100),
        position_y=data.get('position_y', 100)
    )
    db.session.add(task)
    db.session.commit()

    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=project_id).all()]
    available = compute_available_tasks(tasks, deps)
    task_dict = task.to_dict()
    task_dict['color'] = get_visual_color(task.id, task.status, available)

    # Notify via WebSocket
    from app.websocket import notify_task_created
    notify_task_created(project_id, task_dict)

    return jsonify({'task': task_dict}), 201


@tasks_bp.route('/<int:task_id>', methods=['GET'])
@task_owner_required
def get_task(task_id, task, project, user_id):
    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=task.project_id).all()]
    available = compute_available_tasks(tasks, deps)
    task_dict = task.to_dict()
    task_dict['color'] = get_visual_color(task.id, task.status, available)
    return jsonify({'task': task_dict}), 200


@tasks_bp.route('/<int:task_id>', methods=['PUT'])
@task_owner_required
def update_task(task_id, task, project, user_id):
    data = request.get_json()
    if not data:
        return jsonify({'error': 'Нет данных'}), 400

    if 'title' in data:
        title = data['title'].strip()
        if not title:
            return jsonify({'error': 'Название задачи обязательно'}), 400
        if len(title) > 200:
            return jsonify({'error': 'Название не должно превышать 200 символов'}), 400
        task.title = title

    if 'description' in data:
        desc = data['description'].strip()
        if len(desc) > 1000:
            return jsonify({'error': 'Описание не должно превышать 1000 символов'}), 400
        task.description = desc

    if 'status' in data:
        status = data['status']
        if status not in VALID_STATUSES:
            return jsonify({'error': f'Недопустимый статус. Допустимые: {", ".join(VALID_STATUSES)}'}), 400
        task.status = status

    if 'position_x' in data:
        task.position_x = float(data['position_x'])
    if 'position_y' in data:
        task.position_y = float(data['position_y'])

    db.session.commit()

    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=task.project_id).all()]
    available = compute_available_tasks(tasks, deps)
    summary = compute_status_summary(tasks, deps)
    task_dict = task.to_dict()
    task_dict['color'] = get_visual_color(task.id, task.status, available)

    # Notify via WebSocket
    from app.websocket import notify_task_updated
    notify_task_updated(task.project_id, task_dict, summary)

    return jsonify({'task': task_dict, 'summary': summary}), 200


@tasks_bp.route('/<int:task_id>', methods=['DELETE'])
@task_owner_required
def delete_task(task_id, task, project, user_id):
    db.session.delete(task)
    db.session.commit()
    return jsonify({'message': 'Задача удалена'}), 200


@tasks_bp.route('/<int:task_id>/status', methods=['GET'])
@task_owner_required
def get_task_status(task_id, task, project, user_id):
    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=task.project_id).all()]
    available = compute_available_tasks(tasks, deps)
    color = get_visual_color(task.id, task.status, available)
    return jsonify({'status': task.status, 'color': color}), 200
