# GrafFlow

Веб-сервис для управления проектами и задачами с визуализацией в виде ориентированного графа зависимостей.

## Безопасность

- **JWT токены** хранятся в `localStorage` — при XSS-атаке токен может быть скомпрометирован. Для продакшена рекомендуется использовать HTTP-only cookies.
- **CORS** настроен на конкретный frontend-домен (по умолчанию `http://localhost:8080`). В продакшене изменить через `FRONTEND_URL` в `.env`.
- **Секретные ключи** обязательны в продакшене. При отсутствии `SECRET_KEY` или `JWT_SECRET_KEY` приложение не запустится.
- **CSRF** неактуален для API с JWT bearer-token авторизацией, так как браузер не отправляет кастомные заголовки `Authorization` автоматически.

## Быстрый старт (без бэкенда)

```bash
cd frontend
python -m http.server 8080
# или
npx serve .
```

Открой `http://localhost:8080` — приложение автоматически переключится в **автономный режим** (данные в localStorage).

---

## Запуск с бэкендом (Docker)

```bash
cd backend
cp .env.example .env        # скопируй и при необходимости отредактируй
# В .env обязательно укажи SECRET_KEY и JWT_SECRET_KEY для продакшена
docker-compose up -d        # запустит PostgreSQL + Redis + Flask + Nginx
```

Фронтенд: `http://localhost:8080`  
API: `http://localhost:5000/api`  
WebSocket: `ws://localhost:5000`

---

## Запуск без Docker

### Требования
- Python 3.11+
- PostgreSQL 15+
- Redis 7+

```bash
cd backend
cp .env.example .env
# Отредактируй DATABASE_URL и REDIS_URL под локальные настройки
# В .env обязательно укажи SECRET_KEY и JWT_SECRET_KEY для продакшена

pip install -r requirements.txt
python run.py
```

---

## Цветовая схема

| Цвет | Статус |
|------|--------|
| 🟢 Зелёный | Задача выполнена |
| 🟡 Жёлтый | Задача в процессе |
| 🟣 Светло-фиолетовый | Можно выполнить (все зависимости выполнены) |
| ⚫ Чёрный | Недоступна (есть невыполненные зависимости) |

---

## Функции

- Регистрация и авторизация (JWT)
- Несколько проектов на пользователя
- Визуализация задач как граф зависимостей (Cytoscape.js)
- Drag & drop перемещение узлов
- Режим создания связей (кнопка «Связать» или клавиша C)
- Правый клик на стрелку → удалить зависимость
- Автоматическое определение доступных задач
- Предотвращение циклических зависимостей
- Импорт графа из текста
- Экспорт в PNG
- Автосохранение каждые 30 секунд
- **WebSocket** — обновления в реальном времени при работе нескольких пользователей
- Статистика и прогресс проекта

---

## Импорт текста

```
- [1] Разработать API
- [2] Написать тесты
- [3] Сверстать интерфейс
- [4] Интеграция
- [5] Документация

1 -> 2
1 -> 4
3 -> 4
4 -> 5
```

Или числовой формат: `1-2, 1-3, 3-4`

---

## API эндпоинты

| Метод | URL | Описание |
|-------|-----|----------|
| POST | `/api/auth/register` | Регистрация |
| POST | `/api/auth/login` | Вход |
| POST | `/api/auth/logout` | Выход |
| GET | `/api/auth/me` | Текущий пользователь |
| GET | `/api/projects` | Список проектов |
| POST | `/api/projects` | Создать проект |
| GET | `/api/projects/:id` | Получить проект |
| PUT | `/api/projects/:id` | Обновить проект |
| DELETE | `/api/projects/:id` | Удалить проект |
| POST | `/api/tasks` | Создать задачу |
| PUT | `/api/tasks/:id` | Обновить задачу |
| DELETE | `/api/tasks/:id` | Удалить задачу |
| POST | `/api/dependencies` | Создать зависимость |
| DELETE | `/api/dependencies/:id` | Удалить зависимость |
| POST | `/api/projects/:id/import/text` | Импорт из текста |

---

## WebSocket события

| Событие | Направление | Описание |
|---------|-------------|----------|
| `join_project` | клиент → сервер | Подписаться на обновления проекта |
| `leave_project` | клиент → сервер | Отписаться |
| `task_created` | сервер → клиент | Новая задача |
| `task_updated` | сервер → клиент | Задача изменена |
| `task_deleted` | сервер → клиент | Задача удалена |
| `dependency_changed` | сервер → клиент | Зависимость добавлена/удалена |

---

## Технологии

| Слой | Технология |
|------|-----------|
| Frontend | HTML + Tailwind CSS + JavaScript (ES modules) |
| Визуализация | Cytoscape.js + cytoscape-dagre |
| Backend | Flask + SQLAlchemy + Flask-JWT-Extended |
| WebSocket | Flask-SocketIO + eventlet |
| БД | PostgreSQL |
| Кэш | Redis |
| Деплой | Docker + docker-compose + Nginx |
| Автономный режим | localStorage mock |

---

## Структура проекта

```
GrafFlow/
├── README.md               # Документация
├── frontend/               # Фронтенд приложение
│   ├── index.html          # SPA — все экраны
│   ├── src/
│   │   ├── app.js          # Главный контроллер
│   │   ├── api.js          # HTTP клиент (с fallback на mock)
│   │   ├── websocket.js    # Socket.IO клиент
│   │   ├── graph.js        # Cytoscape.js менеджер
│   │   ├── graphLocal.js   # Алгоритмы на клиенте
│   │   ├── mockBackend.js  # Полный mock на localStorage
│   │   ├── store.js        # Состояние + автосохранение
│   │   ├── toast.js        # Уведомления
│   │   └── styles/main.css # Кастомные стили поверх Tailwind
│   └── .gitignore
└── backend/                # Бэкенд API
    ├── app/
    │   ├── __init__.py     # Flask app factory
    │   ├── models.py       # SQLAlchemy модели (User, Project, Task, Dependency)
    │   ├── decorators.py   # Переиспользуемые декораторы
    │   ├── graph_utils.py  # Алгоритмы на Python
    │   ├── websocket.py    # Flask-SocketIO события
    │   └── routes/         # Blueprints: auth, projects, tasks, deps
    ├── .env.example
    ├── docker-compose.yml
    ├── Dockerfile
    ├── nginx.conf
    └── requirements.txt
```
