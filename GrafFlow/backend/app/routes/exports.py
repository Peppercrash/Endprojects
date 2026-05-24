from flask import Blueprint, request, jsonify
from flask_jwt_extended import jwt_required, get_jwt_identity
from app.models import Project

exports_bp = Blueprint('exports', __name__)


@exports_bp.route('/projects/<int:project_id>/export/image', methods=['POST'])
@jwt_required()
def export_image(project_id):
    """
    Export is handled client-side via Cytoscape.js png() method.
    This endpoint is a stub for future server-side export via Celery.
    """
    user_id = int(get_jwt_identity())
    project = Project.query.filter_by(id=project_id, user_id=user_id).first()
    if not project:
        return jsonify({'error': 'Проект не найден'}), 404

    return jsonify({'message': 'Экспорт выполняется на стороне клиента'}), 200
