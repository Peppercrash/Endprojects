"""
Reusable decorators for GrafFlow routes.
Eliminates repetitive ownership checks across blueprints.
"""
from functools import wraps
from flask import jsonify
from flask_jwt_extended import get_jwt_identity
from app.models import Project, Task, Dependency


def project_owner_required(f):
    """
    Decorator that loads the project by <project_id> route param,
    verifies the current JWT user owns it, and injects `project` into kwargs.
    Returns 404 if not found or not owned by the user.
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        from flask_jwt_extended import verify_jwt_in_request
        verify_jwt_in_request()
        user_id = int(get_jwt_identity())
        project_id = kwargs.get('project_id')
        project = Project.query.filter_by(id=project_id, user_id=user_id).first()
        if not project:
            return jsonify({'error': 'Проект не найден'}), 404
        kwargs['project'] = project
        kwargs['user_id'] = user_id
        return f(*args, **kwargs)
    return decorated


def task_owner_required(f):
    """
    Decorator that loads the task by <task_id> route param,
    verifies the current JWT user owns the parent project,
    and injects `task` and `project` into kwargs.
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        from flask_jwt_extended import verify_jwt_in_request
        verify_jwt_in_request()
        user_id = int(get_jwt_identity())
        task_id = kwargs.get('task_id')
        task = Task.query.get(task_id)
        if not task:
            return jsonify({'error': 'Задача не найдена'}), 404
        project = Project.query.filter_by(id=task.project_id, user_id=user_id).first()
        if not project:
            return jsonify({'error': 'Доступ запрещён'}), 403
        kwargs['task'] = task
        kwargs['project'] = project
        kwargs['user_id'] = user_id
        return f(*args, **kwargs)
    return decorated


def dependency_owner_required(f):
    """
    Decorator that loads the dependency by <dep_id> route param,
    verifies the current JWT user owns the parent project,
    and injects `dep` and `project` into kwargs.
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        from flask_jwt_extended import verify_jwt_in_request
        verify_jwt_in_request()
        user_id = int(get_jwt_identity())
        dep_id = kwargs.get('dep_id')
        dep = Dependency.query.get(dep_id)
        if not dep:
            return jsonify({'error': 'Зависимость не найдена'}), 404
        project = Project.query.filter_by(id=dep.project_id, user_id=user_id).first()
        if not project:
            return jsonify({'error': 'Доступ запрещён'}), 403
        kwargs['dep'] = dep
        kwargs['project'] = project
        kwargs['user_id'] = user_id
        return f(*args, **kwargs)
    return decorated


def validate_json(*required_fields):
    """
    Decorator that ensures request has JSON body and required fields are present.
    Usage: @validate_json('title', 'project_id')
    """
    def decorator(f):
        @wraps(f)
        def decorated(*args, **kwargs):
            from flask import request
            data = request.get_json()
            if not data:
                return jsonify({'error': 'Тело запроса должно быть JSON'}), 400
            missing = [field for field in required_fields if not data.get(field)]
            if missing:
                return jsonify({'error': f'Обязательные поля: {", ".join(missing)}'}), 400
            kwargs['json_data'] = data
            return f(*args, **kwargs)
        return decorated
    return decorator
