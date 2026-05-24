"""
WebSocket events for GrafFlow.
Provides real-time notifications when tasks/dependencies change.
Clients join a room per project_id to receive targeted updates.
"""
from flask_socketio import SocketIO, join_room, leave_room, emit
from flask_jwt_extended import decode_token
from jwt.exceptions import InvalidTokenError

socketio = SocketIO(cors_allowed_origins="*", async_mode='eventlet')


def init_socketio(app):
    socketio.init_app(app)
    return socketio


@socketio.on('connect')
def on_connect(auth):
    """Client connects. Optionally authenticate via token in auth payload."""
    token = (auth or {}).get('token')
    if token:
        try:
            decoded = decode_token(token)
            user_id = decoded.get('sub')
            emit('connected', {'user_id': user_id, 'status': 'ok'})
        except (InvalidTokenError, Exception):
            emit('connected', {'status': 'anonymous'})
    else:
        emit('connected', {'status': 'anonymous'})


@socketio.on('disconnect')
def on_disconnect():
    pass


@socketio.on('join_project')
def on_join_project(data):
    """Join a project room to receive updates for that project."""
    project_id = data.get('project_id')
    if project_id:
        join_room(f'project_{project_id}')
        emit('joined', {'project_id': project_id})


@socketio.on('leave_project')
def on_leave_project(data):
    """Leave a project room."""
    project_id = data.get('project_id')
    if project_id:
        leave_room(f'project_{project_id}')


def notify_task_updated(project_id, task_data, summary):
    """Broadcast task update to all clients in the project room."""
    socketio.emit('task_updated', {
        'task': task_data,
        'summary': summary
    }, room=f'project_{project_id}')


def notify_dependency_changed(project_id, tasks, dependencies, summary):
    """Broadcast dependency change to all clients in the project room."""
    socketio.emit('dependency_changed', {
        'tasks': tasks,
        'dependencies': dependencies,
        'summary': summary
    }, room=f'project_{project_id}')


def notify_task_created(project_id, task_data):
    """Broadcast new task to all clients in the project room."""
    socketio.emit('task_created', {
        'task': task_data
    }, room=f'project_{project_id}')


def notify_task_deleted(project_id, task_id, summary):
    """Broadcast task deletion to all clients in the project room."""
    socketio.emit('task_deleted', {
        'task_id': task_id,
        'summary': summary
    }, room=f'project_{project_id}')
