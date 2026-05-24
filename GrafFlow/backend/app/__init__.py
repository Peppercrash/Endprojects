from flask import Flask
from flask_sqlalchemy import SQLAlchemy
from flask_jwt_extended import JWTManager
from flask_cors import CORS
from flask_migrate import Migrate
import redis
import os
from dotenv import load_dotenv

load_dotenv()

db = SQLAlchemy()
jwt = JWTManager()
migrate = Migrate()
redis_client = None


def create_app(config=None):
    app = Flask(__name__)

    # Security: require secrets in production
    secret_key = os.getenv('SECRET_KEY')
    jwt_secret = os.getenv('JWT_SECRET_KEY')
    
    if not secret_key or not jwt_secret:
        if os.getenv('FLASK_ENV') == 'production':
            raise RuntimeError(
                "SECRET_KEY and JWT_SECRET_KEY must be set in production! "
                "Copy .env.example and configure properly."
            )
        # Development fallback only
        app.config['SECRET_KEY'] = 'dev-secret-key'
        app.config['JWT_SECRET_KEY'] = 'dev-jwt-secret'
    else:
        app.config['SECRET_KEY'] = secret_key
        app.config['JWT_SECRET_KEY'] = jwt_secret

    app.config['SQLALCHEMY_DATABASE_URI'] = os.getenv(
        'DATABASE_URL', 'postgresql://grafflow:grafflow@localhost:5432/grafflow'
    )
    app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
    app.config['JWT_ACCESS_TOKEN_EXPIRES'] = 86400  # 24 hours

    if config:
        app.config.update(config)

    db.init_app(app)
    jwt.init_app(app)
    migrate.init_app(app, db)
    
    # CORS: restrict to frontend origin in production
    frontend_url = os.getenv('FRONTEND_URL', 'http://localhost:8080')
    CORS(app, 
         resources={r"/api/*": {"origins": frontend_url}},
         supports_credentials=True)

    global redis_client
    try:
        redis_client = redis.from_url(os.getenv('REDIS_URL', 'redis://localhost:6379/0'))
        redis_client.ping()
    except Exception:
        redis_client = None

    # WebSocket
    from app.websocket import init_socketio
    init_socketio(app)

    # Blueprints
    from app.routes.auth import auth_bp
    from app.routes.projects import projects_bp
    from app.routes.tasks import tasks_bp
    from app.routes.dependencies import dependencies_bp
    from app.routes.exports import exports_bp

    app.register_blueprint(auth_bp, url_prefix='/api/auth')
    app.register_blueprint(projects_bp, url_prefix='/api/projects')
    app.register_blueprint(tasks_bp, url_prefix='/api/tasks')
    app.register_blueprint(dependencies_bp, url_prefix='/api/dependencies')
    app.register_blueprint(exports_bp, url_prefix='/api/exports')

    return app
