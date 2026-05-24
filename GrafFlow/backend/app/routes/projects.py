from flask import Blueprint, request, jsonify
from flask_jwt_extended import jwt_required, get_jwt_identity
from app import db
from app.models import Project, Task, Dependency
from app.graph_utils import compute_status_summary, compute_available_tasks, get_visual_color
from app.decorators import project_owner_required, validate_json

projects_bp = Blueprint('projects', __name__)


@projects_bp.route('', methods=['GET'])
@jwt_required()
def list_projects():
    user_id = int(get_jwt_identity())
    projects = Project.query.filter_by(user_id=user_id).order_by(Project.updated_at.desc()).all()

    result = []
    for p in projects:
        data = p.to_dict()
        tasks = [t.to_dict() for t in p.tasks]
        deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=p.id).all()]
        summary = compute_status_summary(tasks, deps)
        data['completion_percentage'] = summary['completion_percentage']
        data['task_count'] = summary['total']
        result.append(data)

    return jsonify({'projects': result}), 200


@projects_bp.route('', methods=['POST'])
@jwt_required()
def create_project():
    user_id = int(get_jwt_identity())
    data = request.get_json()
    if not data:
        return jsonify({'error': 'Нет данных'}), 400

    name = data.get('name', '').strip()
    if not name:
        return jsonify({'error': 'Название проекта обязательно'}), 400
    if len(name) > 200:
        return jsonify({'error': 'Название не должно превышать 200 символов'}), 400

    description = data.get('description', '').strip()
    project = Project(name=name, description=description, user_id=user_id)
    db.session.add(project)
    db.session.commit()
    return jsonify({'project': project.to_dict()}), 201


@projects_bp.route('/<int:project_id>', methods=['GET'])
@project_owner_required
def get_project(project_id, project, user_id):
    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=project_id).all()]

    available = compute_available_tasks(tasks, deps)
    tasks_with_color = [
        {**t, 'color': get_visual_color(t['id'], t['status'], available)}
        for t in tasks
    ]
    summary = compute_status_summary(tasks, deps)

    return jsonify({
        'project': project.to_dict(),
        'tasks': tasks_with_color,
        'dependencies': deps,
        'summary': summary
    }), 200


@projects_bp.route('/<int:project_id>', methods=['PUT'])
@project_owner_required
def update_project(project_id, project, user_id):
    data = request.get_json()
    if not data:
        return jsonify({'error': 'Нет данных'}), 400

    if 'name' in data:
        name = data['name'].strip()
        if not name:
            return jsonify({'error': 'Название проекта обязательно'}), 400
        if len(name) > 200:
            return jsonify({'error': 'Название не должно превышать 200 символов'}), 400
        project.name = name

    if 'description' in data:
        project.description = data['description'].strip()

    db.session.commit()
    return jsonify({'project': project.to_dict()}), 200


@projects_bp.route('/<int:project_id>', methods=['DELETE'])
@project_owner_required
def delete_project(project_id, project, user_id):
    db.session.delete(project)
    db.session.commit()
    return jsonify({'message': 'Проект удалён'}), 200


@projects_bp.route('/<int:project_id>/status-summary', methods=['GET'])
@project_owner_required
def status_summary(project_id, project, user_id):
    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=project_id).all()]
    summary = compute_status_summary(tasks, deps)
    return jsonify({'summary': summary}), 200


@projects_bp.route('/<int:project_id>/available-tasks', methods=['GET'])
@project_owner_required
def available_tasks(project_id, project, user_id):
    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=project_id).all()]
    available_ids = compute_available_tasks(tasks, deps)
    return jsonify({'available_tasks': [t for t in tasks if t['id'] in available_ids]}), 200


@projects_bp.route('/<int:project_id>/import/text', methods=['POST'])
@project_owner_required
def import_text(project_id, project, user_id):
    from app.graph_utils import parse_text_import, compute_layout, detect_cycle_with_new_edge

    data = request.get_json()
    if not data or 'text' not in data:
        return jsonify({'error': 'Поле text обязательно'}), 400

    text = data['text']
    parsed_tasks, parsed_deps, errors = parse_text_import(text)
    if errors:
        return jsonify({'errors': errors}), 422

    id_map = {}
    new_tasks_data = []

    for pt in parsed_tasks:
        task = Task(project_id=project_id, title=pt['title'][:200], status='waiting')
        db.session.add(task)
        db.session.flush()
        id_map[pt['id']] = task
        new_tasks_data.append({'id': task.id, 'status': task.status})

    layout_tasks = [{'id': id_map[pt['id']].id} for pt in parsed_tasks]
    layout_deps = [
        {'depends_on_task_id': id_map[s].id, 'task_id': id_map[d].id}
        for s, d in parsed_deps if s in id_map and d in id_map
    ]
    positions = compute_layout(layout_tasks, layout_deps)

    for pt in parsed_tasks:
        task = id_map[pt['id']]
        pos = positions.get(task.id, (80, 80))
        task.position_x = pos[0]
        task.position_y = pos[1]

    existing_tasks = [t.to_dict() for t in project.tasks]
    existing_deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=project_id).all()]
    dep_errors = []
    created_deps = []

    for src_str, dst_str in parsed_deps:
        if src_str not in id_map or dst_str not in id_map:
            continue
        src_task = id_map[src_str]
        dst_task = id_map[dst_str]
        all_tasks = existing_tasks + new_tasks_data
        all_deps = existing_deps + [d.to_dict() for d in created_deps]
        has_cycle, cycle_path = detect_cycle_with_new_edge(all_tasks, all_deps, src_task.id, dst_task.id)
        if has_cycle:
            dep_errors.append(f"Циклическая зависимость: {' → '.join(str(x) for x in cycle_path)}")
            continue
        dep = Dependency(task_id=dst_task.id, depends_on_task_id=src_task.id, project_id=project_id)
        db.session.add(dep)
        db.session.flush()
        created_deps.append(dep)

    db.session.commit()

    tasks = [t.to_dict() for t in project.tasks]
    deps = [d.to_dict() for d in Dependency.query.filter_by(project_id=project_id).all()]
    available = compute_available_tasks(tasks, deps)
    tasks_with_color = [{**t, 'color': get_visual_color(t['id'], t['status'], available)} for t in tasks]
    summary = compute_status_summary(tasks, deps)

    response = {
        'tasks': tasks_with_color, 'dependencies': deps, 'summary': summary,
        'imported': {'tasks': len(parsed_tasks), 'dependencies': len(created_deps)}
    }
    if dep_errors:
        response['warnings'] = dep_errors
    return jsonify(response), 200
