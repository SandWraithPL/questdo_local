# Lokalny backend QuestDo (offline, SQLite, single-user)
from fastapi import FastAPI, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session
from sqlalchemy import inspect, func
from datetime import datetime, timedelta, date, timezone
from typing import Union, Optional, List
from pathlib import Path
from pydantic import BaseModel
import models
from database import get_db, engine, SessionLocal, DB_PATH
from encryption import encrypt_field, decrypt_field
import life_modules as lm
import daily_quests as dq
import game_content as gc
import time
import random
import math
import os
import json
import shutil
import tempfile
import threading
import sqlite3
from zoneinfo import ZoneInfo
import logging

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s', handlers=[logging.StreamHandler()])
logger = logging.getLogger('questdo-local')

REMINDER_TZ = ZoneInfo('Europe/Warsaw')
DEFAULT_LOCAL_USERNAME = os.getenv('QUESTDO_LOCAL_USER', 'Gracz')
FRONTEND_DIST_DIR = Path(__file__).resolve().parent.parent / 'frontend' / 'dist'


def safe_broadcast(message):
    # Wersja lokalna działa bez WebSocketów (single-user offline).
    return None


def create_tables():
    models.Base.metadata.create_all(bind=engine)
    seed_initial_data()


def _sync_seed_rows(db, model, defs, slug_key, field_map, create_fn):
    if db.query(model).count() == 0:
        for d in defs:
            db.add(create_fn(d))
        db.commit()
        return
    for d in defs:
        row = db.query(model).filter(getattr(model, slug_key) == d['slug']).first()
        if row:
            for src, dst in field_map.items():
                setattr(row, dst, d[src])
        else:
            db.add(create_fn(d))
    db.commit()


def ensure_local_user(db: Session) -> models.User:
    user = db.query(models.User).order_by(models.User.id.asc()).first()
    if not user:
        user = models.User(
            username=DEFAULT_LOCAL_USERNAME,
            hashed_password='',
            exp=0,
            streak=0,
            last_active_at=datetime.utcnow(),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    return user


def seed_initial_data():
    db = SessionLocal()
    try:
        _sync_seed_rows(db, models.RareDrop, gc.RARE_DROPS, 'slug', {
            'name': 'name', 'description': 'description', 'icon': 'icon', 'rarity': 'rarity', 'drop_chance': 'drop_chance_percent',
        }, lambda d: models.RareDrop(
            slug=d['slug'], name=d['name'], description=d['description'],
            icon=d['icon'], rarity=d['rarity'], drop_chance_percent=d['drop_chance']
        ))

        _sync_seed_rows(db, models.ExclusiveAchievement, gc.EXCLUSIVE_ACHIEVEMENTS, 'slug', {
            'title': 'title', 'description': 'description', 'icon': 'icon', 'type': 'requirement_type',
        }, lambda d: models.ExclusiveAchievement(
            slug=d['slug'], title=d['title'], description=d['description'],
            icon=d['icon'], requirement_type=d['type']
        ))

        ensure_local_user(db)
    finally:
        db.close()


app = FastAPI(title='QuestDo Local API')


def _auto_complete_entries(db, entries, date_attr, broadcast_type):
    now = datetime.now(REMINDER_TZ)
    today, current_minutes = now.date(), now.hour * 60 + now.minute
    completed_entries = []

    for entry in entries:
        entry_date = getattr(entry, date_attr)
        if not entry_date:
            continue
        if entry_date < today:
            entry.completed = True
            completed_entries.append(entry)
            continue
        if entry_date == today:
            try:
                eh, em = lm.parse_time_hm(entry.end_time)
                if current_minutes >= eh * 60 + em:
                    entry.completed = True
                    completed_entries.append(entry)
            except ValueError:
                continue

    if completed_entries:
        db.commit()


def process_work_auto_completion():
    db = SessionLocal()
    try:
        entries = db.query(models.WorkEntry).filter(models.WorkEntry.completed.is_(False)).all()
        _auto_complete_entries(db, entries, 'work_date', 'work_updated')
    except Exception:
        db.rollback()
    finally:
        db.close()


def process_schedule_auto_completion():
    db = SessionLocal()
    try:
        entries = db.query(models.ScheduleEntry).filter(models.ScheduleEntry.completed.is_(False)).all()
        _auto_complete_entries(db, entries, 'entry_date', 'schedule_updated')
    except Exception:
        db.rollback()
    finally:
        db.close()


def recurring_event_occurs_on(event: models.RecurringEvent, target_date: date) -> bool:
    if event.interval_type and event.start_date:
        start = event.start_date
        if target_date < start:
            return False
        if event.end_date and target_date > event.end_date:
            return False
        iv = event.interval_value or 1
        if event.interval_type == 'daily':
            return (target_date - start).days % iv == 0
        if event.interval_type == 'weekly':
            return (target_date - start).days % (iv * 7) == 0
        if event.interval_type == 'monthly':
            if target_date.day != start.day:
                return False
            months = (target_date.year - start.year) * 12 + (target_date.month - start.month)
            return months >= 0 and months % iv == 0
        if event.interval_type == 'yearly':
            if target_date.month != start.month or target_date.day != start.day:
                return False
            years = target_date.year - start.year
            return years >= 0 and years % iv == 0
        return False
    if event.month and event.day:
        return target_date.month == event.month and target_date.day == event.day
    return False


def local_scheduler_loop():
    while True:
        try:
            process_work_auto_completion()
            process_schedule_auto_completion()
        except Exception:
            pass
        time.sleep(30)


@app.on_event('startup')
def startup_event():
    create_tables()
    threading.Thread(target=local_scheduler_loop, daemon=True).start()


# CORS dla lokalnego dev serwera Vite
allowed_origins = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:8000',
    'http://127.0.0.1:8000',
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=['*'],
    allow_headers=['*']
)

EXP_REWARDS = {'easy': 10, 'medium': 25, 'hard': 50}
DELAYED_REWARD_HOURS = 24
EARLY_EXP_MULTIPLIER = 1.5
LATE_EXP_MULTIPLIER = 0.5
MIN_EXP_REWARD = 1
VALID_DIFFICULTIES = {'easy', 'medium', 'hard'}
VALID_CATEGORIES = {'Inne', 'Studia', 'Nauka', 'Dom', 'Praca', 'Sport', 'Projekt', 'Zakupy', 'Zdrowie'}


# Parsuje string daty (YYYY-MM-DD) na date object
def parse_due_date(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise HTTPException(status_code=400, detail='Nieprawidłowa data (YYYY-MM-DD)')


# Waliduje tytuł zadania - sprawdza długość
def validate_title(title: str) -> str:
    t = (title or '').strip()
    if len(t) < 1:
        raise HTTPException(status_code=400, detail='Tytuł zadania jest wymagany')
    if len(t) > 200:
        raise HTTPException(status_code=400, detail='Tytuł może mieć max 200 znaków')
    return t


# Waliduje poziom trudności zadania
def validate_difficulty(difficulty: str) -> str:
    if difficulty not in VALID_DIFFICULTIES:
        raise HTTPException(status_code=400, detail='Nieprawidłowa trudność')
    return difficulty


# Waliduje kategorię zadania
def validate_category(category: str) -> str:
    if category not in VALID_CATEGORIES:
        raise HTTPException(status_code=400, detail='Nieprawidłowa kategoria')
    return category


# Waliduje offset przypomnienia (ile dni przed terminem)
def validate_reminder_offset(value: Optional[int]) -> Optional[int]:
    if value is None:
        return None
    if value not in {0, 1, 3, 7}:
        raise HTTPException(status_code=400, detail='Nieprawidłowy termin przypomnienia')
    return value


# Waliduje dane logowania - username i hasło
def validate_account_credentials(username: str, password: str) -> tuple[str, str]:
    clean_username = (username or '').strip()
    clean_password = (password or '').strip()
    if not clean_username:
        raise HTTPException(status_code=400, detail='Nazwa użytkownika jest wymagana')
    if not clean_password:
        raise HTTPException(status_code=400, detail='Hasło jest wymagane')
    if len(clean_username) > 50:
        raise HTTPException(status_code=400, detail='Nazwa użytkownika może mieć max 50 znaków')
    if len(clean_password) < 3:
        raise HTTPException(status_code=400, detail='Hasło musi mieć min. 3 znaki')
    return (clean_username, clean_password)


# Sprawdza czy zadanie można zmienić termin (nieukończone i bez EXP)
def task_can_reschedule(task: models.Task) -> bool:
    return not task.completed and (not task.exp_awarded)


# Oblicza nagrodę EXP na podstawie trudności i terminu (wcześnie/na czas/spóźnione)
def calculate_exp_reward(difficulty: str, due_date: date, completed_on: datetime) -> tuple[int, str]:
    base = EXP_REWARDS.get(difficulty, 10)
    local_tz = ZoneInfo('Europe/Warsaw')
    completed_local = completed_on.astimezone(local_tz).date()

    if completed_local < due_date:
        amount = max(MIN_EXP_REWARD, math.floor(base * EARLY_EXP_MULTIPLIER))
        timing = 'early'
    elif completed_local > due_date:
        amount = max(MIN_EXP_REWARD, math.floor(base * LATE_EXP_MULTIPLIER))
        timing = 'late'
    else:
        amount = base
        timing = 'ontime'
    return (amount, timing)


# Resetuje serię jeśli użytkownik nie ukończył zadania wczoraj
def normalize_streak(user: models.User) -> bool:
    poland_tz = ZoneInfo('Europe/Warsaw')
    today = datetime.now(poland_tz).date()
    if user.streak and user.last_streak_date and (user.last_streak_date < today - timedelta(days=1)):
        user.streak = 0
        user.last_streak_date = None
        return True
    return False


# Aktualizuje serię użytkownika po ukończeniu zadania
def update_streak(user: models.User, db: Session, completed_task: models.Task) -> int:
    poland_tz = ZoneInfo('Europe/Warsaw')
    today = datetime.now(poland_tz).date()
    task_date = completed_task.completed_at.astimezone(poland_tz).date()

    # Jeśli zadanie ukończone dzisiaj
    if task_date != today:
        return user.streak or 0

    # Jeśli wczoraj była seria - zwiększamy
    if user.last_streak_date == today - timedelta(days=1):
        user.streak = (user.streak or 0) + 1
        user.last_streak_date = today
        db.commit()
        return user.streak

    # Jeśli już dzisiaj była seria - nic nie robimy
    if user.last_streak_date == today:
        return user.streak or 0

    # Jeśli seria była przerwana - reset
    if user.last_streak_date and user.last_streak_date < today - timedelta(days=1):
        user.streak = 0
        user.last_streak_date = None
        db.commit()
        return 0

    # Pierwszy dzień serii
    if user.streak is None or user.streak == 0:
        user.streak = 1
        user.last_streak_date = today
        db.commit()
        return 1

    user.streak = 0
    user.last_streak_date = None
    db.commit()
    return 0


# Zwraca odszyfrowany tytuł zadania
def task_display_title(task: models.Task) -> str:
    return decrypt_field(task.title)


# Konwertuje obiekt zadania na słownik (odszyfrowuje pola)
def task_to_dict(t: models.Task) -> dict:
    data = {
        'id': t.id,
        'title': decrypt_field(t.title) or 'Bez nazwy',
        'description': decrypt_field(t.description) or '',
        'difficulty': t.difficulty or 'easy',
        'category': t.category or 'Inne',
        'completed': bool(t.completed),
        'exp_awarded': bool(t.exp_awarded),
        'exp_awarded_amount': t.exp_awarded_amount or 0,
        'important': bool(t.important),
        'reminder_offset_days': t.reminder_offset_days,
        'due_date': str(t.due_date) if t.due_date else str(date.today()),
        'created_at': str(t.created_at),
        'task_type': t.task_type or 'quest',
        'event_category': t.event_category,
        'recurring_pattern': t.recurring_pattern,
        'recurring_end_date': str(t.recurring_end_date) if t.recurring_end_date else None
    }
    # Jeśli zadanie ukończone i ma EXP - dodajemy datę ukończenia
    if t.completed and t.exp_awarded and t.completed_at:
        data['completed_at'] = str(t.completed_at)
    if t.exp_awarded and t.exp_timing:
        data['exp_timing'] = t.exp_timing
    # Podgląd EXP dla nieukończonych zadań
    if not t.completed and t.due_date and (t.task_type == 'quest'):
        preview, timing = calculate_exp_reward(t.difficulty, t.due_date, datetime.utcnow())
        data['exp_preview'] = preview
        data['exp_timing_preview'] = timing
    return data


# Tworzy unikalny klucz dla historii zadania
def history_key_task(user_id: int, task_id: int, kind: str, slug: str) -> str:
    return f'user:{user_id}:task:{task_id}:{kind}:{slug}'


# Dodaje wydarzenie do historii gracza (jeśli jeszcze nie istnieje)
def add_history_event(user_id: int, event_type: str, event_key: str, message: str, db: Session, occurred_at: Optional[datetime] = None) -> bool:
    # Sprawdzamy czy już istnieje (unikalny klucz)
    if db.query(models.PlayerHistory).filter(models.PlayerHistory.event_key == event_key).first():
        return False
    at = occurred_at or datetime.utcnow()
    db.add(models.PlayerHistory(
        user_id=user_id,
        event_type=event_type,
        event_key=event_key,
        message=message,
        occurred_at=at
    ))
    db.flush()
    return True


# Sprawdza czy użytkownik posiada daną rzadką znajdźkę
def user_owns_rare_drop_slug(user_id: int, slug: str, db: Session) -> bool:
    return db.query(models.PlayerRareDrop).join(models.RareDrop).filter(
        models.PlayerRareDrop.user_id == user_id,
        models.RareDrop.slug == slug
    ).first() is not None


# Buduje inwentarz rzadkich znajdziek użytkownika
def build_rare_drops_inventory(user_id: int, db: Session) -> dict:
    drops = db.query(models.PlayerRareDrop).filter(models.PlayerRareDrop.user_id == user_id).all()
    by_slug = {}
    for drop in drops:
        slug = drop.rare_drop.slug
        if slug not in by_slug:
            by_slug[slug] = {
                'slug': drop.rare_drop.slug,
                'name': drop.rare_drop.name,
                'description': drop.rare_drop.description,
                'icon': drop.rare_drop.icon,
                'rarity': drop.rare_drop.rarity,
                'obtained_date': str(drop.obtained_date)
            }

    items = list(by_slug.values())
    # Liczymy ilość znajdziek według rzadkości
    rarity_counts = {}
    for item in items:
        rarity = item['rarity']
        rarity_counts[rarity] = rarity_counts.get(rarity, 0) + 1

    return {
        'total_items': len(items),
        'unique_items': len(items),
        'by_rarity': rarity_counts,
        'items': items
    }


# Buduje listę historii gracza (ostatnie 200 wydarzeń)
def build_history_list(user_id: int, db: Session, limit: int = 200) -> list:
    entries = db.query(models.PlayerHistory).filter(
        models.PlayerHistory.user_id == user_id
    ).order_by(models.PlayerHistory.occurred_at.desc()).limit(limit).all()

    return [{
        'id': entry.id,
        'type': entry.event_type,
        'message': entry.message,
        'occurred_at': str(entry.occurred_at)
    } for entry in entries]


# Buduje payload osiągnięć dla frontendu
def build_achievements_payload(user: models.User, db: Session) -> dict:
    user_achs = db.query(models.UserAchievement).filter(models.UserAchievement.user_id == user.id).all()
    stats = gc.gather_user_stats(user, db, models)
    unlocked_slugs = get_unlocked_slugs(user.id, db)

    # Odblokowane osiągnięcia
    unlocked = [{
        'slug': ua.achievement.name,
        'title': achievement_display(ua.achievement),
        'description': ua.achievement.description,
        'icon': ua.achievement.icon,
        'unlocked_at': str(ua.unlocked_at)
    } for ua in user_achs]

    # Dodajemy ekskluzywne osiągnięcia
    player_exclusive = db.query(models.PlayerExclusiveAchievement).filter(
        models.PlayerExclusiveAchievement.user_id == user.id
    ).all()
    for pa in player_exclusive:
        ea = pa.exclusive_achievement
        unlocked.append({
            'slug': ea.slug,
            'title': ea.title,
            'description': ea.description,
            'icon': ea.icon,
            'unlocked_at': str(pa.unlocked_at)
        })

    # Następne osiągnięcie do zdobycia
    return {
        'unlocked': unlocked,
        'next': gc.get_next_achievement(stats, unlocked_slugs)
    }


# Cofa standardowe osiągnięcie użytkownika
def revoke_standard_achievement(user_id: int, slug: str, db: Session) -> None:
    achievement = db.query(models.Achievement).filter(models.Achievement.name == slug).first()
    if not achievement:
        return
    db.query(models.UserAchievement).filter(
        models.UserAchievement.user_id == user_id,
        models.UserAchievement.achievement_id == achievement.id
    ).delete(synchronize_session=False)
    db.query(models.PlayerHistory).filter(
        models.PlayerHistory.user_id == user_id,
        models.PlayerHistory.event_key.like(f'user:{user_id}:%:achievement:{slug}')
    ).delete(synchronize_session=False)


# Cofa ekskluzywne osiągnięcie użytkownika
def revoke_exclusive_achievement(user_id: int, slug: str, db: Session) -> None:
    ach = db.query(models.ExclusiveAchievement).filter(models.ExclusiveAchievement.slug == slug).first()
    if not ach:
        return
    db.query(models.PlayerExclusiveAchievement).filter(
        models.PlayerExclusiveAchievement.user_id == user_id,
        models.PlayerExclusiveAchievement.exclusive_achievement_id == ach.id
    ).delete(synchronize_session=False)
    db.query(models.PlayerHistory).filter(
        models.PlayerHistory.user_id == user_id,
        models.PlayerHistory.event_key.like(f'user:{user_id}:%:exclusive:{slug}')
    ).delete(synchronize_session=False)


# Sprawdza czy użytkownik spełnia warunki osiągnięć i odblokowuje/cofa je
def reconcile_standard_achievements(user: models.User, db: Session, task: Optional[models.Task] = None) -> dict:
    stats = gc.gather_user_stats(user, db, models)
    unlocked_slugs = get_unlocked_slugs(user.id, db)
    newly_unlocked = []
    revoked = []

    for ach_def in gc.ACHIEVEMENT_DEFS:
        slug = ach_def['slug']
        met = gc.achievement_met(stats, ach_def)

        # Jeśli spełniony i nie odblokowany - odblokuj
        if met and slug not in unlocked_slugs:
            unlocked = unlock_achievement(user.id, ach_def, db, task=task)
            if unlocked:
                newly_unlocked.append(unlocked)
                unlocked_slugs.add(slug)
        # Jeśli nie spełniony ale odblokowany - cofnij
        elif not met and slug in unlocked_slugs:
            revoke_standard_achievement(user.id, slug, db)
            revoked.append({
                'slug': slug,
                'title': ach_def['title'],
                'icon': ach_def['icon']
            })
            unlocked_slugs.discard(slug)

    return {'newly_unlocked': newly_unlocked, 'revoked': revoked}


# Usuwa nagrody związane z zadaniem (gdy zadanie jest usuwane)
def remove_rewards_for_task(user: models.User, task: models.Task, db: Session) -> None:
    stats = gc.gather_user_stats(user, db, models)
    prefix = f'user:{user.id}:task:{task.id}:'

    # Usuwamy historię związaną z tym zadaniem
    entries = db.query(models.PlayerHistory).filter(
        models.PlayerHistory.user_id == user.id,
        models.PlayerHistory.event_key.like(f'{prefix}%')
    ).all()

    for entry in entries:
        parts = entry.event_key.split(':')
        if len(parts) >= 5:
            kind, slug = parts[3], parts[4]
            if kind == 'achievement':
                ach_def = gc.ACHIEVEMENT_BY_SLUG.get(slug)
                if ach_def and not gc.achievement_met(stats, ach_def):
                    revoke_standard_achievement(user.id, slug, db)
            elif kind == 'exclusive':
                revoke_exclusive_achievement(user.id, slug, db)

    # Usuwamy historię i znajdźki związane z tym zadaniem
    db.query(models.PlayerHistory).filter(
        models.PlayerHistory.user_id == user.id,
        models.PlayerHistory.event_key.like(f'{prefix}%')
    ).delete(synchronize_session=False)

    db.query(models.PlayerRareDrop).filter(
        models.PlayerRareDrop.user_id == user.id,
        models.PlayerRareDrop.source_task_id == task.id
    ).delete(synchronize_session=False)

    reconcile_standard_achievements(user, db)


# Przyznaje opóźnione nagrody za ukończenie zadania (po 24h)
def grant_delayed_completion_rewards(user: models.User, task: models.Task, db: Session) -> dict:
    if task.delayed_rewards_forfeited or task.delayed_rewards_claimed:
        return {'exclusive_achievements': [], 'earned_drop': None}

    # Sprawdzamy nowe ekskluzywne osiągnięcia
    newly_exclusive = gc.check_exclusive_achievements(user, db, models)
    if newly_exclusive:
        task.delayed_rewards_claimed = True
        return {
            'exclusive_achievements': [unlock_exclusive_with_history(user, newly_exclusive[0], task, db)],
            'earned_drop': None
        }

    task.delayed_rewards_claimed = True
    return {
        'exclusive_achievements': [],
        'earned_drop': award_rare_drop_on_completion(user, task, db)
    }


# Przetwarza opóźnione nagrody dla wszystkich zadań użytkownika
def process_delayed_task_rewards(user: models.User, db: Session) -> dict:
    now = datetime.utcnow()
    cutoff = timedelta(hours=DELAYED_REWARD_HOURS)
    result = {'exclusive_achievements': [], 'earned_drop': None, 'new_achievements': []}

    # Szukamy ukończonych zadań z nieodebranymi nagrodami
    eligible = db.query(models.Task).filter(
        models.Task.owner_id == user.id,
        models.Task.completed == True,
        models.Task.delayed_rewards_claimed == False,
        models.Task.delayed_rewards_forfeited == False,
        models.Task.completed_at != None
    ).all()

    for task in eligible:
        if now - task.completed_at >= cutoff:
            batch = grant_delayed_completion_rewards(user, task, db)
            if batch.get('exclusive_achievements'):
                result['exclusive_achievements'].extend(batch['exclusive_achievements'])
            if batch.get('earned_drop') and not result['earned_drop']:
                result['earned_drop'] = batch['earned_drop']

    if result['exclusive_achievements'] or result['earned_drop']:
        db.commit()

    return result


# Zapisuje awanse na wyższe poziomy do historii
def record_level_ups(user: models.User, old_exp: int, db: Session) -> list[dict]:
    old_level, new_level = gc.get_level(old_exp)[0], gc.get_level(user.exp)[0]
    if new_level <= old_level:
        return []

    unlocked = []
    for _, level, title in gc.LEVELS:
        if old_level < level <= new_level:
            message = f'Awansowano na poziom {level} - {title}'
            if add_history_event(user.id, 'level', f'user:{user.id}:level:{level}', message, db):
                unlocked.append({'level': level, 'title': title, 'message': message})
    return unlocked


# Usuwa historię awansów gdy użytkownik stracił EXP
def remove_level_up_history(user: models.User, old_exp: int, db: Session) -> list[int]:
    old_level, new_level = gc.get_level(old_exp)[0], gc.get_level(user.exp)[0]
    if new_level >= old_level:
        return []

    removed_levels = []
    for _, level, _ in gc.LEVELS:
        if new_level < level <= old_level:
            if db.query(models.PlayerHistory).filter(
                models.PlayerHistory.user_id == user.id,
                models.PlayerHistory.event_key == f'user:{user.id}:level:{level}'
            ).delete(synchronize_session=False) > 0:
                removed_levels.append(level)
    return removed_levels


# ===== MODELE PYDANTIC (walidacja danych wejściowych) =====

class UserCreate(BaseModel):
    username: str
    password: str


class TaskCreate(BaseModel):
    title: str
    description: Optional[str] = ''
    difficulty: Optional[str] = 'easy'
    category: Optional[str] = 'Inne'
    due_date: str
    important: Optional[bool] = False
    reminder_offset_days: Optional[int] = None
    task_type: Optional[str] = 'quest'
    event_category: Optional[str] = None
    recurring_pattern: Optional[str] = None
    recurring_end_date: Optional[str] = None


class TaskUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    difficulty: Optional[str] = None
    category: Optional[str] = None
    completed: Optional[bool] = None
    due_date: Optional[str] = None
    important: Optional[bool] = None
    reminder_offset_days: Optional[int] = None
    task_type: Optional[str] = None
    event_category: Optional[str] = None
    recurring_pattern: Optional[str] = None
    recurring_end_date: Optional[str] = None


class ScheduleCreate(BaseModel):
    title: str
    location: Optional[str] = ''
    lecturer: Optional[str] = ''
    day_of_week: Optional[int] = None
    entry_date: Optional[str] = None
    is_recurring: bool = True
    start_time: str
    end_time: str
    start_date: Optional[str] = None
    end_date: Optional[str] = None


class ScheduleUpdate(BaseModel):
    title: Optional[str] = None
    location: Optional[str] = None
    lecturer: Optional[str] = None
    day_of_week: Optional[int] = None
    entry_date: Optional[str] = None
    is_recurring: Optional[bool] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    completed: Optional[bool] = None


class ScheduleImportEntry(BaseModel):
    title: str
    location: Optional[str] = ''
    lecturer: Optional[str] = ''
    start_time: Optional[str] = '08:00'
    end_time: Optional[str] = '09:00'
    entry_date: Optional[str] = None
    is_recurring: Optional[bool] = False
    day_of_week: Optional[int] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    completed: Optional[bool] = False


class ScheduleImport(BaseModel):
    entries: List[ScheduleImportEntry]


class ShoppingCreate(BaseModel):
    name: str
    quantity: Optional[str] = ''
    unit: Optional[str] = 'szt'
    category: Optional[str] = 'other'
    price: Optional[float] = 0.0


class ShoppingUpdate(BaseModel):
    name: Optional[str] = None
    quantity: Optional[str] = None
    unit: Optional[str] = None
    category: Optional[str] = None
    bought: Optional[bool] = None
    price: Optional[float] = None


class WorkCreate(BaseModel):
    work_date: str
    start_time: str
    end_time: str
    hourly_rate: float
    notes: Optional[str] = ''
    tax_enabled: Optional[bool] = False
    tax_percent: Optional[float] = 0.0
    unpaid_break_minutes: Optional[int] = 0
    is_recurring: Optional[bool] = False
    day_of_week: Optional[int] = None
    end_date: Optional[str] = None


class WorkUpdate(BaseModel):
    work_date: Optional[str] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    hourly_rate: Optional[float] = None
    notes: Optional[str] = None
    tax_enabled: Optional[bool] = None
    tax_percent: Optional[float] = None
    unpaid_break_minutes: Optional[int] = None
    completed: Optional[bool] = None
    is_recurring: Optional[bool] = None
    day_of_week: Optional[int] = None
    end_date: Optional[str] = None


class EmptyBody(BaseModel):
    pass


class RecurringEventCreate(BaseModel):
    title: str
    category: str = 'birthday'
    month: Optional[int] = None
    day: Optional[int] = None
    interval_type: Optional[str] = None
    interval_value: Optional[int] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None


class RecurringEventUpdate(BaseModel):
    title: Optional[str] = None
    category: Optional[str] = None
    month: Optional[int] = None
    day: Optional[int] = None
    interval_type: Optional[str] = None
    interval_value: Optional[int] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None


class FreeDayCreate(BaseModel):
    date: str
    day_type: str = 'holiday'
    hours: Optional[str] = None
    notes: Optional[str] = ''


class FreeDayUpdate(BaseModel):
    date: Optional[str] = None
    day_type: Optional[str] = None
    hours: Optional[str] = None
    notes: Optional[str] = None


class DefaultArticleCreate(BaseModel):
    name: str
    quantity: Optional[str] = ''
    unit: Optional[str] = 'szt'
    category: Optional[str] = 'other'
    default_price: float = 0.0


class DefaultArticleUpdate(BaseModel):
    name: Optional[str] = None
    quantity: Optional[str] = None
    unit: Optional[str] = None
    category: Optional[str] = None
    default_price: Optional[float] = None


class ShoppingHistoryCreate(BaseModel):
    items_json: str
    total_items: int


class RecipeIngredient(BaseModel):
    name: str
    quantity: Optional[str] = ''
    unit: Optional[str] = 'szt'
    category: Optional[str] = 'other'
    price: float = 0.0


class RecipeCreate(BaseModel):
    title: str
    description: Optional[str] = ''
    servings: int = 1
    prep_time: Optional[int] = None
    instructions: Optional[str] = ''
    ingredients: List[RecipeIngredient] = []


class RecipeUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    servings: Optional[int] = None
    prep_time: Optional[int] = None
    instructions: Optional[str] = None
    ingredients: Optional[List[RecipeIngredient]] = None


class RecipeToShoppingRequest(BaseModel):
    servings: Optional[float] = None
    ingredient_indices: Optional[List[int]] = None
    merge: bool = True


class NoteCreate(BaseModel):
    title: str
    category: Optional[str] = 'inne'
    content: Optional[str] = ''
    tags: Optional[str] = ''
    pinned: bool = False


class NoteUpdate(BaseModel):
    title: Optional[str] = None
    category: Optional[str] = None
    content: Optional[str] = None
    tags: Optional[str] = None
    pinned: Optional[bool] = None
    total_spent: float = 0.0
    notes: str = ''
    is_template: bool = False


class DefaultCategoryUpdate(BaseModel):
    category: str


class DefaultHourlyRateUpdate(BaseModel):
    rate: float


class ShoppingHistoryExportResponse(BaseModel):
    content: str
    filename: str


class DefaultArticleImportEntry(BaseModel):
    name: str
    quantity: Optional[str] = ''
    unit: Optional[str] = 'szt'
    category: Optional[str] = 'other'
    default_price: float = 0.0


class DefaultArticleImport(BaseModel):
    entries: List[DefaultArticleImportEntry]


# ===== FUNKCJE WALIDACYJNE =====

def validate_schedule_payload(data: ScheduleCreate | ScheduleUpdate, is_create: bool = False) -> None:
    if is_create:
        if not (data.title or '').strip():
            raise HTTPException(status_code=400, detail='Nazwa zajęć jest wymagana')
        if data.is_recurring and data.day_of_week is None:
            raise HTTPException(status_code=400, detail='Wybierz dzień tygodnia')
        if not data.is_recurring and not data.entry_date:
            raise HTTPException(status_code=400, detail='Podaj datę zajęć')
    try:
        start = getattr(data, 'start_time', None)
        end = getattr(data, 'end_time', None)
        if start and end:
            lm.hours_between(start, end)
    except ValueError:
        raise HTTPException(status_code=400, detail='Nieprawidłowy format godziny (HH:MM)')


def validate_shopping_category(category: str) -> str:
    cat = (category or 'other').strip().lower()
    if cat not in lm.VALID_SHOPPING_CATEGORIES:
        raise HTTPException(status_code=400, detail='Nieprawidłowa kategoria')
    return cat


def _serialize_default_article(article: models.DefaultArticle) -> dict:
    return {
        'id': article.id,
        'name': decrypt_field(article.name),
        'quantity': decrypt_field(article.quantity),
        'unit': article.unit,
        'category': article.category,
        'default_price': article.default_price,
        'created_at': article.created_at.isoformat(),
    }


def _default_articles_for_scope(db: Session, current_user: models.User) -> list[models.DefaultArticle]:
    articles = db.query(models.DefaultArticle).filter(
        models.DefaultArticle.owner_id == current_user.id
    ).all()
    return sorted(articles, key=lambda article: (decrypt_field(article.name).lower(), article.id))


def _find_default_article_by_name(db: Session, current_user: models.User, name: str):
    target = (name or '').strip().lower()
    if not target:
        return None
    for article in _default_articles_for_scope(db, current_user):
        if decrypt_field(article.name).strip().lower() == target:
            return article
    return None


# ===== TRYB LOKALNY (JEDEN PROFIL BEZ LOGOWANIA) =====

class LocalProfileUpdate(BaseModel):
    username: str


def touch_user_activity(user: models.User, db: Session) -> None:
    user.last_active_at = datetime.utcnow()
    db.commit()


def get_current_user(db: Session = Depends(get_db)) -> models.User:
    user = ensure_local_user(db)
    user.last_active_at = datetime.utcnow()
    db.commit()
    return user


# Sprawdza czy użytkownik posiada dane osiągnięcie
def has_achievement(user_id, achievement_name, db):
    achievement = db.query(models.Achievement).filter(models.Achievement.name == achievement_name).first()
    if not achievement:
        return False
    return db.query(models.UserAchievement).filter(
        models.UserAchievement.user_id == user_id,
        models.UserAchievement.achievement_id == achievement.id
    ).first() is not None


# Mapa starych slugów osiągnięć na nowe (kompatybilność)
def _legacy_slug_map() -> dict:
    return {
        'first_task': ('first_step', 'Pierwszy krok'),
        'ten_tasks': ('scout_badge', 'Dziesiątka zadań'),
        'fifty_tasks': ('hundred_club', 'Pięćdziesiątka'),
        'weekly_streak': ('streak_week', 'Tydzień serii'),
        'monthly_streak': ('streak_month', 'Miesiąc serii'),
        'exp_500': ('exp_scout', '250 EXP'),
        'exp_2000': ('exp_commander', '1000 EXP')
    }


# Zwraca set slugów wszystkich odblokowanych osiągnięć użytkownika
def get_unlocked_slugs(user_id: int, db: Session) -> set:
    user_achs = db.query(models.UserAchievement).filter(models.UserAchievement.user_id == user_id).all()
    slugs = {ua.achievement.name for ua in user_achs}
    # Dodajemy legacy slugi dla kompatybilności
    for old_slug, (new_slug, _) in _legacy_slug_map().items():
        if old_slug in slugs:
            slugs.add(new_slug)
    return slugs


# Odblokowuje osiągnięcie dla użytkownika
def unlock_achievement(user_id: int, ach_def: dict, db: Session, task: Optional[models.Task] = None) -> Union[dict, None]:
    slug = ach_def['slug']
    if slug in get_unlocked_slugs(user_id, db):
        return None

    # Szukamy lub tworzymy osiągnięcie w bazie
    achievement = db.query(models.Achievement).filter(models.Achievement.name == slug).first()
    if not achievement:
        achievement = models.Achievement(
            name=slug,
            title=ach_def['title'],
            description=ach_def['description'],
            icon=ach_def['icon'],
            requirement_type=ach_def['kind'],
            requirement_value=ach_def['value']
        )
        db.add(achievement)
        db.flush()
    else:
        achievement.title = ach_def['title']
        achievement.description = ach_def['description']
        achievement.icon = ach_def['icon']

    # Sprawdzamy czy już nie odblokowane
    if db.query(models.UserAchievement).filter(
        models.UserAchievement.user_id == user_id,
        models.UserAchievement.achievement_id == achievement.id
    ).first():
        return None

    # Odblokowujemy
    user_achievement = models.UserAchievement(
        user_id=user_id,
        achievement_id=achievement.id
    )
    db.add(user_achievement)
    db.flush()

    # Zapisujemy do historii
    title = achievement_display(achievement)
    if task:
        body = f"Zdobyto osiągnięcie '{title}' za ukończenie zadania '{task_display_title(task)}'"
        event_key = history_key_task(user_id, task.id, 'achievement', slug)
    else:
        body = f"Zdobyto osiągnięcie '{title}'"
        event_key = f'user:{user_id}:achievement:{slug}'

    add_history_event(user_id, 'achievement', event_key, body, db, user_achievement.unlocked_at)

    return {
        'slug': slug,
        'title': title,
        'description': achievement.description,
        'icon': achievement.icon,
        'unlocked_at': str(user_achievement.unlocked_at)
    }


# Sprawdza i odblokowuje osiągnięcia dla użytkownika
def check_achievements(user, db, task: Optional[models.Task] = None, stop_at_first: bool = False) -> list[dict]:
    stats = gc.gather_user_stats(user, db, models)
    newly_unlocked = []

    for ach_def in gc.ACHIEVEMENT_DEFS:
        if gc.achievement_met(stats, ach_def):
            unlocked = unlock_achievement(user.id, ach_def, db, task=task)
            if unlocked:
                newly_unlocked.append(unlocked)
                if stop_at_first:
                    return newly_unlocked

    return newly_unlocked


# Odblokowuje ekskluzywne osiągnięcie i zapisuje do historii
def unlock_exclusive_with_history(user: models.User, ea_def: dict, task: models.Task, db: Session) -> dict:
    title = ea_def['title']
    body = f"Zdobyto osiągnięcie '{title}' za ukończenie zadania '{task_display_title(task)}'"
    event_key = history_key_task(user.id, task.id, 'exclusive', ea_def['slug'])
    add_history_event(user.id, 'achievement', event_key, body, db)

    return {
        'slug': ea_def['slug'],
        'title': title,
        'description': ea_def['description'],
        'icon': ea_def['icon']
    }


# Przyznaje nagrody za ukończenie zadania (osiągnięcia, znajdźki)
def grant_completion_rewards(user: models.User, task: models.Task, db: Session) -> dict:
    result = reconcile_standard_achievements(user, db, task=task)
    earned_drop = award_rare_drop_on_completion(user, task, db)
    return {
        'achievements': result['newly_unlocked'],
        'revoked_achievements': result['revoked'],
        'exclusive_achievements': [],
        'earned_drop': earned_drop
    }


# Odświeża nagrody gracza (sprawdza osiągnięcia)
def refresh_player_rewards(user: models.User, db: Session, task: Optional[models.Task] = None) -> dict:
    result = reconcile_standard_achievements(user, db, task=task)
    if result['newly_unlocked'] or result['revoked']:
        db.commit()
    return {
        'achievements': result['newly_unlocked'],
        'revoked_achievements': result['revoked'],
        'exclusive_achievements': []
    }


# Odświeża nagrody dla wszystkich użytkowników
def refresh_all_player_rewards(db: Session) -> None:
    for user in db.query(models.User).all():
        refresh_player_rewards(user, db)


# Zwraca tytuł osiągnięcia (zgodny z wyświetlaniem)
def achievement_display(ach: models.Achievement) -> str:
    if ach.title:
        return ach.title
    legacy = _legacy_slug_map()
    if ach.name in legacy:
        return legacy[ach.name][1]
    if ach.name in gc.ACHIEVEMENT_BY_SLUG:
        return gc.ACHIEVEMENT_BY_SLUG[ach.name]['title']
    return ach.name.replace('_', ' ').title()


# Przyznaje rzadką znajdźkę za ukończenie zadania
def award_rare_drop_on_completion(user: models.User, task: models.Task, db: Session) -> Optional[dict]:
    poland_tz = ZoneInfo('Europe/Warsaw')
    today = datetime.now(poland_tz).date()
    rng = random.Random(f'{user.id}-{today.isoformat()}-{task.id}')

    for drop_def in gc.RARE_DROPS:
        # Sprawdzamy czy użytkownik już ma tą znajdźkę
        if user_owns_rare_drop_slug(user.id, drop_def['slug'], db):
            continue

        # Szansa na drop (losowanie)
        if rng.random() * 100 > drop_def['drop_chance']:
            continue

        # Tworzymy znajdźkę w bazie
        rare_drop = db.query(models.RareDrop).filter(models.RareDrop.slug == drop_def['slug']).first()
        if not rare_drop:
            rare_drop = models.RareDrop(
                slug=drop_def['slug'],
                name=drop_def['name'],
                description=drop_def['description'],
                icon=drop_def['icon'],
                rarity=drop_def['rarity'],
                drop_chance_percent=drop_def['drop_chance']
            )
            db.add(rare_drop)
            db.flush()

        # Zapisujemy, że gracz zdobył znajdźkę
        player_drop = models.PlayerRareDrop(
            user_id=user.id,
            rare_drop_id=rare_drop.id,
            source_task_id=task.id,
            obtained_date=today
        )
        db.add(player_drop)
        db.flush()

        # Zapisujemy do historii
        body = f"Znaleziono przedmiot '{drop_def['name']}' za ukończenie zadania '{task_display_title(task)}'"
        add_history_event(
            user.id,
            'rare_drop',
            history_key_task(user.id, task.id, 'rare_drop', drop_def['slug']),
            body,
            db,
            player_drop.obtained_at
        )

        return {
            'slug': drop_def['slug'],
            'name': drop_def['name'],
            'description': drop_def['description'],
            'icon': drop_def['icon'],
            'rarity': drop_def['rarity']
        }

    return None


# ===== ENDPOINTY API =====

# Pobiera dane lokalnego profilu
@app.get('/me')
def get_me(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    if normalize_streak(current_user):
        db.commit()

    process_delayed_task_rewards(current_user, db)
    process_work_auto_completion()
    process_schedule_auto_completion()
    touch_user_activity(current_user, db)

    today = date.today()
    for days_ahead in range(31):
        target_date = today + timedelta(days=days_ahead)
        generate_recurring_panel_instances(current_user, db, target_date)

    level, title, next_exp, next_title = gc.get_level(current_user.exp)
    return {
        'id': current_user.id,
        'username': current_user.username,
        'exp': current_user.exp,
        'level': level,
        'title': title,
        'next_level_exp': next_exp,
        'next_level_title': next_title,
        'streak': current_user.streak,
        'exp_tip': gc.EXP_RULES['hint']
    }


@app.post('/local/profile')
def update_local_profile(body: LocalProfileUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    name = (body.username or '').strip()
    if not name:
        raise HTTPException(status_code=400, detail='Nazwa profilu nie może być pusta')
    if len(name) > 40:
        raise HTTPException(status_code=400, detail='Nazwa profilu może mieć maksymalnie 40 znaków')
    current_user.username = name
    db.commit()
    return {'username': current_user.username}


@app.post('/local/reset-progress')
def reset_local_progress(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    reset_at = datetime.utcnow()
    db.query(models.UserAchievement).filter(models.UserAchievement.user_id == current_user.id).delete()
    db.query(models.PlayerExclusiveAchievement).filter(models.PlayerExclusiveAchievement.user_id == current_user.id).delete()
    db.query(models.PlayerRareDrop).filter(models.PlayerRareDrop.user_id == current_user.id).delete()
    db.query(models.PlayerBadge).filter(models.PlayerBadge.user_id == current_user.id).delete()
    db.query(models.PlayerHistory).filter(models.PlayerHistory.user_id == current_user.id).delete()
    db.query(models.DailyQuestAssignment).filter(models.DailyQuestAssignment.user_id == current_user.id).delete()
    current_user.streak = 0
    current_user.last_streak_date = None
    current_user.exp = 0
    current_user.exp_at_progress_reset = 0
    current_user.progress_reset_at = reset_at
    db.commit()
    return {'message': 'Postęp został zresetowany', 'reset_at': str(reset_at)}


# Pobiera zadania (z paginacją)
@app.get('/tasks')
def get_tasks(page: int = 1, limit: int = 50, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    # Przetwarzamy opóźnione nagrody
    process_delayed_task_rewards(current_user, db)
    process_work_auto_completion()
    process_schedule_auto_completion()

    # Generujemy recurring eventy
    today = date.today()
    for days_ahead in range(31):
        target_date = today + timedelta(days=days_ahead)
        generate_recurring_panel_instances(current_user, db, target_date)

    # Pobieramy zadania z paginacją
    offset = (page - 1) * limit
    tasks = db.query(models.Task).filter(models.Task.owner_id == current_user.id).offset(offset).limit(limit).all()
    total = db.query(models.Task).filter(models.Task.owner_id == current_user.id).count()

    return {
        'data': [task_to_dict(t) for t in tasks],
        'total': total,
        'page': page,
        'limit': limit
    }


# Pobiera zadania dla konkretnego dnia
@app.get('/tasks/by-date/{date_str}')
def get_tasks_by_date(date_str: str, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    target_date = date.fromisoformat(date_str)
    tasks = db.query(models.Task).filter(
        models.Task.owner_id == current_user.id,
        models.Task.due_date == target_date
    ).all()
    return [task_to_dict(t) for t in tasks]


# Pobiera statystyki zadań
@app.get('/tasks/stats')
def get_tasks_stats(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    total = db.query(models.Task).filter(models.Task.owner_id == current_user.id).count()
    completed = db.query(models.Task).filter(
        models.Task.owner_id == current_user.id,
        models.Task.completed == True
    ).count()
    return {'total': total, 'completed': completed}


# Pobiera statystyki kalendarza dla danego miesiąca
@app.get('/calendar-stats/{year_month}')
def get_calendar_stats(year_month: str, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    year, month_num = map(int, year_month.split('-'))
    tasks = db.query(models.Task).filter(models.Task.owner_id == current_user.id).all()

    stats = {}
    for task in tasks:
        day_str = task.due_date.strftime('%Y-%m-%d')
        if day_str.startswith(year_month):
            if day_str not in stats:
                stats[day_str] = {'total': 0, 'completed': 0}
            stats[day_str]['total'] += 1
            if task.completed:
                stats[day_str]['completed'] += 1

    return stats


# Tworzy nowe zadanie
@app.post('/tasks')
def create_task(task: TaskCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    due = parse_due_date(task.due_date) if task.due_date else date.today()
    task_type = task.task_type if task.task_type in ['quest', 'event'] else 'quest'

    # Walidacja recurring pattern
    recurring_pattern = None
    if task.recurring_pattern:
        if task.recurring_pattern not in ['yearly', 'monthly', 'weekly']:
            raise HTTPException(status_code=400, detail='Nieprawidłowy wzorzec cykliczności')
        recurring_pattern = task.recurring_pattern

    # Walidacja recurring end date
    recurring_end_date = None
    if task.recurring_end_date:
        try:
            recurring_end_date = parse_due_date(task.recurring_end_date)
        except:
            raise HTTPException(status_code=400, detail='Nieprawidłowa data końcowa cyklu')

    # Walidacja event category
    event_category = None
    if task.event_category:
        valid_event_categories = ['birthday', 'anniversary', 'holiday', 'reminder']
        if task.event_category not in valid_event_categories:
            raise HTTPException(status_code=400, detail='Nieprawidłowa kategoria wydarzenia')
        event_category = task.event_category

    # Tworzymy zadanie
    new_task = models.Task(
        title=encrypt_field(validate_title(task.title)),
        description=encrypt_field((task.description or '').strip()[:1000]),
        difficulty=validate_difficulty(task.difficulty or 'easy') if task_type == 'quest' else 'easy',
        category=validate_category(task.category or 'Inne'),
        due_date=due,
        important=bool(task.important),
        reminder_offset_days=validate_reminder_offset(task.reminder_offset_days),
        owner_id=current_user.id,
        task_type=task_type,
        event_category=event_category,
        recurring_pattern=recurring_pattern,
        recurring_end_date=recurring_end_date
    )

    db.add(new_task)
    db.commit()
    db.refresh(new_task)

    # Powiadamiamy przez WebSocket
    safe_broadcast({'type': 'task_updated', 'data': task_to_dict(new_task)})

    return {
        'id': new_task.id,
        'message': 'Task created',
        'due_date': str(new_task.due_date),
        'task_type': new_task.task_type
    }


# Aktualizuje zadanie
@app.patch('/tasks/{task_id}')
def update_task(task_id: int, task_update: TaskUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    task = db.query(models.Task).filter(
        models.Task.id == task_id,
        models.Task.owner_id == current_user.id
    ).first()

    if not task:
        raise HTTPException(status_code=404, detail='Task not found')

    was_completed = task.completed
    exp_gained = 0
    exp_timing = None
    daily_bonus_reverted = 0
    new_rewards = {'achievements': [], 'exclusive_achievements': []}
    level_ups = []
    earned_drop = None

    fields_set = getattr(task_update, 'model_fields_set', getattr(task_update, '__fields_set__', set()))

    # Jeśli status się nie zmienia, tylko zwracamy dane
    if task_update.completed is not None and task_update.completed == was_completed:
        process_delayed_task_rewards(current_user, db)
        level, title, next_exp, next_title = gc.get_level(current_user.exp)
        return {
            'message': 'No change needed',
            'exp': current_user.exp,
            'level': level,
            'title': title,
            'next_level_exp': next_exp,
            'next_level_title': next_title,
            'streak': current_user.streak,
            'exp_gained': 0,
            'exp_timing': None,
            'daily_bonus': 0,
            'exp_awarded': task.exp_awarded,
            'task': task_to_dict(task),
            'challenges': build_challenges_payload(current_user, db),
            'new_achievements': [],
            'new_exclusive_achievements': [],
            'level_ups': [],
            'earned_drop': None,
            'rare_drops': build_rare_drops_inventory(current_user.id, db),
            'history': build_history_list(current_user.id, db),
            'achievements': build_achievements_payload(current_user, db)
        }

    # Aktualizacja daty
    if task_update.due_date is not None:
        if not task_can_reschedule(task):
            raise HTTPException(status_code=400, detail='Nie można przenieść zadania ukończonego lub takiego, które już dało EXP')
        task.due_date = parse_due_date(task_update.due_date)

    # Aktualizacja tytułu
    if task_update.title is not None:
        task.title = encrypt_field(validate_title(task_update.title))

    # Aktualizacja opisu
    if task_update.description is not None:
        task.description = encrypt_field(task_update.description.strip()[:1000])

    # Aktualizacja ważności
    if task_update.important is not None:
        task.important = bool(task_update.important)

    # Aktualizacja przypomnienia
    if 'reminder_offset_days' in fields_set:
        task.reminder_offset_days = validate_reminder_offset(task_update.reminder_offset_days)

    # Aktualizacja typu zadania
    if task_update.task_type is not None and task_update.task_type in ['quest', 'event']:
        task.task_type = task_update.task_type

    # Aktualizacja kategorii eventu
    if 'event_category' in fields_set:
        if task_update.event_category:
            valid_event_categories = ['birthday', 'anniversary', 'holiday', 'reminder']
            if task_update.event_category not in valid_event_categories:
                raise HTTPException(status_code=400, detail='Nieprawidłowa kategoria wydarzenia')
            task.event_category = task_update.event_category
        else:
            task.event_category = None

    # Aktualizacja recurring pattern
    if 'recurring_pattern' in fields_set:
        if task_update.recurring_pattern:
            if task_update.recurring_pattern not in ['yearly', 'monthly', 'weekly']:
                raise HTTPException(status_code=400, detail='Nieprawidłowy wzorzec cykliczności')
            task.recurring_pattern = task_update.recurring_pattern
        else:
            task.recurring_pattern = None

    # Aktualizacja recurring end date
    if 'recurring_end_date' in fields_set:
        if task_update.recurring_end_date:
            try:
                task.recurring_end_date = parse_due_date(task_update.recurring_end_date)
            except:
                raise HTTPException(status_code=400, detail='Nieprawidłowa data końcowa cyklu')
        else:
            task.recurring_end_date = None

    # Nie można zmienić kategorii/trudności po otrzymaniu EXP
    if task.exp_awarded:
        if task_update.difficulty is not None or task_update.category is not None:
            raise HTTPException(status_code=400, detail='Nie można zmienić kategorii/trudności po otrzymaniu EXP')
    else:
        if task_update.difficulty is not None:
            task.difficulty = validate_difficulty(task_update.difficulty)
        if task_update.category is not None:
            task.category = validate_category(task_update.category)

    # Obsługa zmiany statusu (ukończone/nieukończone)
    if task_update.completed is not None:
        # COFANIE UKOŃCZENIA
        if not task_update.completed and was_completed:
            if not task.completed_at:
                raise HTTPException(status_code=400, detail='Task has no completion timestamp')

            # Sprawdzamy czy minęło mniej niż 24h
            time_since_completion = datetime.utcnow() - task.completed_at
            if time_since_completion > timedelta(hours=24):
                raise HTTPException(status_code=400, detail='Nie można odznaczyć zadania po upływie 24 godzin od ukończenia')

            # Cofamy EXP
            exp_to_revert = task.exp_awarded_amount or EXP_REWARDS.get(task.difficulty, 10)
            exp_before_changes = current_user.exp
            current_user.exp = max(0, current_user.exp - exp_to_revert)
            task.exp_awarded = False
            task.exp_awarded_amount = 0
            task.completed = False
            task.completed_at = None
            task.delayed_rewards_forfeited = True
            task.delayed_rewards_claimed = False
            exp_gained = -exp_to_revert

            # Przeliczamy serię
            all_tasks = db.query(models.Task).filter(models.Task.owner_id == current_user.id).all()
            completed_tasks = [t for t in all_tasks if t.completed and t.completed_at]
            completed_tasks.sort(key=lambda t: t.completed_at, reverse=True)

            poland_tz = ZoneInfo('Europe/Warsaw')
            today = datetime.now(poland_tz).date()
            streak = 0
            last_date = None

            for t in completed_tasks:
                task_date = t.completed_at.astimezone(poland_tz).date()
                if last_date is None:
                    if task_date == today or task_date == today - timedelta(days=1):
                        streak = 1
                        last_date = task_date
                    else:
                        break
                elif task_date == last_date - timedelta(days=1):
                    streak += 1
                    last_date = task_date
                else:
                    break

            current_user.streak = streak
            current_user.last_streak_date = last_date if streak > 0 else None

            # Usuwamy nagrody związane z zadaniem
            remove_rewards_for_task(current_user, task, db)

            # Cofamy bonus dzienny jeśli już był przyznany
            stats = gc.gather_user_stats(current_user, db, models)
            unlocked_slugs_before = get_unlocked_slugs(current_user.id, db)
            reconcile_standard_achievements(current_user, db)
            unlocked_slugs_after = get_unlocked_slugs(current_user.id, db)

            revoked_achievements = []
            for slug in unlocked_slugs_before - unlocked_slugs_after:
                ach_def = gc.ACHIEVEMENT_BY_SLUG.get(slug)
                if ach_def:
                    revoked_achievements.append({
                        'slug': slug,
                        'title': ach_def['title'],
                        'icon': ach_def['icon']
                    })

            # Cofamy bonus dzienny
            assignment = get_or_create_daily_assignment(current_user, db, date.today())
            if assignment.bonus_claimed:
                stats = dq.build_day_stats(current_user, all_tasks, date.today())
                quest_ids = [x.strip() for x in assignment.quest_ids.split(',') if x.strip()]
                goals = dq.evaluate_assigned_quests(quest_ids, stats)
                if not dq.all_goals_complete(goals):
                    assignment.bonus_claimed = False
                    current_user.exp = max(0, current_user.exp - dq.TRIPLE_BONUS_EXP)
                    daily_bonus_reverted = dq.TRIPLE_BONUS_EXP

            remove_level_up_history(current_user, exp_before_changes, db)
            new_rewards = {'achievements': [], 'exclusive_achievements': []}
            earned_drop = None

        # UKOŃCZENIE ZADANIA
        if task_update.completed and (not was_completed):
            task.completed = True
            task.completed_at = datetime.utcnow()

            if not task.delayed_rewards_forfeited:
                task.delayed_rewards_claimed = False

            # Przyznajemy EXP jeśli quest
            if not task.exp_awarded and task.task_type == 'quest':
                old_exp = current_user.exp
                exp_gained, exp_timing = calculate_exp_reward(
                    task.difficulty,
                    task.due_date,
                    task.completed_at
                )
                current_user.exp += exp_gained
                task.exp_awarded = True
                task.exp_awarded_amount = exp_gained
                task.exp_timing = exp_timing

                # Zapisujemy awanse na wyższe poziomy
                level_ups.extend(record_level_ups(current_user, old_exp, db))
                update_streak(current_user, db, task)
                db.flush()

                # Przyznajemy nagrody (osiągnięcia, znajdźki)
                new_rewards = grant_completion_rewards(current_user, task, db)
                earned_drop = new_rewards.get('earned_drop')
                revoked_achievements = new_rewards.get('revoked_achievements', [])

    # Zapisujemy zmiany
    db.commit()
    db.refresh(task)

    # Powiadamiamy przez WebSocket
    safe_broadcast({'type': 'task_updated', 'data': task_to_dict(task)})

    # Sprawdzamy bonus dzienny
    daily_bonus, daily_bonus_level_ups = try_award_daily_triple_bonus(current_user, db)
    level_ups.extend(daily_bonus_level_ups)

    if daily_bonus:
        db.refresh(current_user)
        bonus_rewards = refresh_player_rewards(current_user, db)
        new_rewards['achievements'].extend(bonus_rewards['achievements'])
        if bonus_rewards.get('revoked_achievements'):
            revoked_achievements.extend(bonus_rewards['revoked_achievements'])

    # Opóźnione nagrody
    delayed_rewards = process_delayed_task_rewards(current_user, db)
    if delayed_rewards.get('exclusive_achievements'):
        new_rewards['exclusive_achievements'].extend(delayed_rewards['exclusive_achievements'])
    if delayed_rewards.get('earned_drop') and (not earned_drop):
        earned_drop = delayed_rewards['earned_drop']

    # Zwracamy odpowiedź
    level, title, next_exp, next_title = gc.get_level(current_user.exp)

    return {
        'message': 'Updated',
        'exp': current_user.exp,
        'level': level,
        'title': title,
        'next_level_exp': next_exp,
        'next_level_title': next_title,
        'streak': current_user.streak,
        'exp_gained': exp_gained,
        'exp_timing': exp_timing,
        'daily_bonus': (daily_bonus or 0) - daily_bonus_reverted,
        'exp_awarded': task.exp_awarded,
        'task': task_to_dict(task),
        'challenges': build_challenges_payload(current_user, db),
        'new_achievements': new_rewards.get('achievements', []),
        'revoked_achievements': revoked_achievements if 'revoked_achievements' in locals() else [],
        'new_exclusive_achievements': new_rewards.get('exclusive_achievements', []),
        'level_ups': level_ups,
        'earned_drop': earned_drop,
        'rare_drops': build_rare_drops_inventory(current_user.id, db),
        'history': build_history_list(current_user.id, db),
        'achievements': build_achievements_payload(current_user, db)
    }


# ===== FUNKCJE DLA DZIENNYCH WYZWAŃ =====

# Pobiera lub tworzy dzienne przypisanie wyzwań
def get_or_create_daily_assignment(user: models.User, db: Session, day: date) -> models.DailyQuestAssignment:
    row = db.query(models.DailyQuestAssignment).filter(
        models.DailyQuestAssignment.user_id == user.id,
        models.DailyQuestAssignment.quest_date == day
    ).first()

    if row:
        return row

    # Losujemy 3 wyzwania na dziś
    picked = dq.pick_three_quests(user.id, day)
    row = models.DailyQuestAssignment(
        user_id=user.id,
        quest_date=day,
        quest_ids=','.join((q['id'] for q in picked))
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


# Generuje recurring eventy dla zadanego dnia
def generate_recurring_event_instances(user: models.User, db: Session, target_date: date) -> int:
    created_count = 0
    recurring_events = db.query(models.Task).filter(
        models.Task.owner_id == user.id,
        models.Task.task_type == 'event',
        models.Task.recurring_pattern.isnot(None)
    ).all()

    for event in recurring_events:
        should_create = False
        event_date = event.due_date

        if event.recurring_pattern == 'yearly':
            if target_date.month == event_date.month and target_date.day == event_date.day and (target_date.year > event_date.year):
                should_create = True
        elif event.recurring_pattern == 'monthly':
            if target_date.day == event_date.day and target_date > event_date:
                should_create = True
        elif event.recurring_pattern == 'weekly':
            if target_date.weekday() == event_date.weekday() and target_date > event_date:
                should_create = True

        # Sprawdzamy czy nie przekracza daty końca
        if event.recurring_end_date and target_date > event.recurring_end_date:
            should_create = False

        if should_create:
            # Sprawdzamy czy już istnieje
            existing = db.query(models.Task).filter(
                models.Task.owner_id == user.id,
                models.Task.task_type == 'event',
                models.Task.title == decrypt_field(event.title),
                models.Task.due_date == target_date
            ).first()

            if not existing:
                new_instance = models.Task(
                    title=event.title,
                    description=event.description,
                    difficulty='easy',
                    category=event.category,
                    due_date=target_date,
                    important=event.important,
                    reminder_offset_days=event.reminder_offset_days,
                    completed=False,
                    task_type='event',
                    event_category=event.event_category,
                    recurring_pattern=event.recurring_pattern,
                    recurring_end_date=event.recurring_end_date,
                    owner_id=user.id
                )
                db.add(new_instance)
                created_count += 1

    if created_count > 0:
        db.commit()

    return created_count


# Pusta funkcja dla recurring panel (zostawiamy dla kompatybilności)
def generate_recurring_panel_instances(user: models.User, db: Session, target_date: date) -> int:
    return 0


# Buduje payload dla dziennych wyzwań
def build_challenges_payload(user: models.User, db: Session, day: Union[date, None] = None) -> dict:
    day = day or date.today()
    assignment = get_or_create_daily_assignment(user, db, day)
    quest_ids = [x.strip() for x in assignment.quest_ids.split(',') if x.strip()]
    all_tasks = db.query(models.Task).filter(models.Task.owner_id == user.id).all()
    stats = dq.build_day_stats(user, all_tasks, day)
    goals = dq.evaluate_assigned_quests(quest_ids, stats)

    return {
        'today_total': stats['total_today'],
        'today_done': stats['done_today'],
        'goals': goals,
        'all_complete': dq.all_goals_complete(goals),
        'bonus_claimed': assignment.bonus_claimed,
        'triple_bonus_exp': dq.TRIPLE_BONUS_EXP,
        'date': str(day)
    }


# Próbuje przyznać bonus za ukończenie wszystkich 3 wyzwań
def try_award_daily_triple_bonus(user: models.User, db: Session, day: Union[date, None] = None) -> tuple[int, list[dict]]:
    day = day or date.today()
    assignment = get_or_create_daily_assignment(user, db, day)

    if assignment.bonus_claimed:
        return (0, [])

    all_tasks = db.query(models.Task).filter(models.Task.owner_id == user.id).all()
    stats = dq.build_day_stats(user, all_tasks, day)
    quest_ids = [x.strip() for x in assignment.quest_ids.split(',') if x.strip()]
    goals = dq.evaluate_assigned_quests(quest_ids, stats)

    if dq.all_goals_complete(goals):
        assignment.bonus_claimed = True
        old_exp = user.exp
        user.exp += dq.TRIPLE_BONUS_EXP
        level_ups = record_level_ups(user, old_exp, db)
        db.commit()
        return (dq.TRIPLE_BONUS_EXP, level_ups)

    return (0, [])


# ===== WIĘCEJ ENDPOINTÓW =====

# Pobiera dzienne wyzwania
@app.get('/challenges')
def get_challenges(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    return build_challenges_payload(current_user, db)


# Usuwa zadanie
@app.delete('/tasks/{task_id}')
def delete_task(task_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    task = db.query(models.Task).filter(
        models.Task.id == task_id,
        models.Task.owner_id == current_user.id
    ).first()

    if not task:
        raise HTTPException(status_code=404, detail='Task not found')

    exp_before_changes = current_user.exp
    exp_removed = 0

    # Jeśli zadanie miało EXP, odejmujemy
    if task.exp_awarded:
        exp_removed = task.exp_awarded_amount or EXP_REWARDS.get(task.difficulty, 10)

    # Cofamy bonus dzienny jeśli był przyznany
    assignment = get_or_create_daily_assignment(current_user, db, date.today())
    if assignment.bonus_claimed:
        all_tasks = db.query(models.Task).filter(models.Task.owner_id == current_user.id).all()
        if task.completed:
            stats_without_task = dq.build_day_stats(
                current_user,
                [t for t in all_tasks if t.id != task_id],
                date.today()
            )
            quest_ids = [x.strip() for x in assignment.quest_ids.split(',') if x.strip()]
            goals_without_task = dq.evaluate_assigned_quests(quest_ids, stats_without_task)
            if not dq.all_goals_complete(goals_without_task):
                assignment.bonus_claimed = False
                current_user.exp = max(0, current_user.exp - dq.TRIPLE_BONUS_EXP)

    # Odejmujemy EXP
    if task.exp_awarded:
        current_user.exp = max(0, current_user.exp - exp_removed)

    # Usuwamy historię awansów
    remove_level_up_history(current_user, exp_before_changes, db)

    # Usuwamy historię i znajdźki związane z zadaniem
    db.query(models.PlayerHistory).filter(
        models.PlayerHistory.user_id == current_user.id,
        models.PlayerHistory.event_key.like(f'user:{current_user.id}:task:{task_id}:%')
    ).delete(synchronize_session=False)

    db.query(models.PlayerRareDrop).filter(
        models.PlayerRareDrop.user_id == current_user.id,
        models.PlayerRareDrop.source_task_id == task.id
    ).delete(synchronize_session=False)

    # Usuwamy zadanie
    db.delete(task)
    db.flush()

    # Aktualizujemy osiągnięcia
    reconcile_standard_achievements(current_user, db)
    db.commit()

    # Powiadamiamy przez WebSocket
    safe_broadcast({'type': 'task_updated', 'data': {'id': task_id, 'deleted': True}})

    # Zwracamy odpowiedź
    history_data = build_history_list(current_user.id, db)
    achievements_payload = build_achievements_payload(current_user, db)
    level, title, next_exp, next_title = gc.get_level(current_user.exp)

    return {
        'message': 'Deleted',
        'exp_removed': exp_removed,
        'exp': current_user.exp,
        'level': level,
        'title': title,
        'next_level_exp': next_exp,
        'next_level_title': next_title,
        'achievements': achievements_payload,
        'history': history_data
    }


# Pobiera osiągnięcia użytkownika
@app.get('/achievements')
def get_achievements(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    reconcile_standard_achievements(current_user, db)
    db.commit()

    user_achs = db.query(models.UserAchievement).filter(models.UserAchievement.user_id == current_user.id).all()
    unlocked_slugs = get_unlocked_slugs(current_user.id, db)
    stats = gc.gather_user_stats(current_user, db, models)

    unlocked = [{
        'slug': ua.achievement.name,
        'title': achievement_display(ua.achievement),
        'description': ua.achievement.description,
        'icon': ua.achievement.icon,
        'unlocked_at': str(ua.unlocked_at)
    } for ua in user_achs]

    return {
        'unlocked': unlocked,
        'next': gc.get_next_achievement(stats, unlocked_slugs)
    }


# Lista poziomów
@app.get('/game/levels')
def list_levels():
    return [{'threshold': t, 'level': lv, 'title': title} for t, lv, title in gc.LEVELS]


# Inwentarz rzadkich znajdziek
@app.get('/rare-drops/inventory')
def get_rare_drops_inventory(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    return build_rare_drops_inventory(current_user.id, db)


# Historia gracza
@app.get('/history')
def get_player_history(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    return build_history_list(current_user.id, db)


# Ekskluzywne osiągnięcia
@app.get('/exclusive-achievements')
def get_exclusive_achievements(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    refresh_player_rewards(current_user, db)

    player_achs = db.query(models.PlayerExclusiveAchievement).filter(
        models.PlayerExclusiveAchievement.user_id == current_user.id
    ).all()

    unlocked_slugs = {pa.exclusive_achievement.slug for pa in player_achs}

    unlocked = [{
        'slug': pa.exclusive_achievement.slug,
        'title': pa.exclusive_achievement.title,
        'description': pa.exclusive_achievement.description,
        'icon': pa.exclusive_achievement.icon,
        'unlocked_at': str(pa.unlocked_at)
    } for pa in player_achs]

    locked = [{
        'slug': ea['slug'],
        'title': ea['title'],
        'description': ea['description'],
        'icon': ea['icon'],
        'type': ea['type'],
        'value': ea['value']
    } for ea in gc.EXCLUSIVE_ACHIEVEMENTS if ea['slug'] not in unlocked_slugs]

    return {
        'unlocked_count': len(unlocked),
        'total_available': len(gc.EXCLUSIVE_ACHIEVEMENTS),
        'unlocked': unlocked,
        'locked': locked[:5]
    }


# ===== HARMONOGRAM (SCHEDULE) =====

@app.get('/schedule')
def list_schedule(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    process_work_auto_completion()
    process_schedule_auto_completion()

    entries = db.query(models.ScheduleEntry).filter(
        models.ScheduleEntry.owner_id == current_user.id
    ).order_by(
        models.ScheduleEntry.day_of_week,
        models.ScheduleEntry.start_time
    ).all()

    return [lm.schedule_to_dict(e) for e in entries]


# Tworzy nowy wpis w harmonogramie
@app.post('/schedule')
def create_schedule(entry: ScheduleCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    validate_schedule_payload(entry, is_create=True)
    enc = lm.encrypt_schedule_fields(entry.title, entry.location, entry.lecturer)

    if entry.is_recurring and entry.day_of_week is not None and (not 0 <= entry.day_of_week <= 6):
        raise HTTPException(status_code=400, detail='Dzień tygodnia musi być 0-6')

    # Dla cyklicznych - tworzymy wpisy na każdy tydzień
    if entry.is_recurring:
        if not entry.start_date:
            raise HTTPException(status_code=400, detail='Data rozpoczęcia jest wymagana dla zajęć cyklicznych')

        start_date = parse_due_date(entry.start_date)
        today = date.today()
        end_date_obj = None
        if entry.end_date:
            try:
                end_date_obj = parse_due_date(entry.end_date)
            except:
                raise HTTPException(status_code=400, detail='Nieprawidłowa data zakończenia')

        created_entries = []
        i = 0
        while True:
            current_date = start_date + timedelta(days=i * 7)

            if end_date_obj and current_date > end_date_obj:
                break
            if not end_date_obj and i > 520:  # 10 lat max
                break

            # Auto-complete jeśli data już minęła
            auto_complete = False
            if current_date < today:
                auto_complete = True
            elif current_date == today:
                now = datetime.now(timezone.utc).astimezone(timezone(timedelta(hours=2)))
                now_time = f'{now.hour:02d}:{now.minute:02d}'
                if entry.end_time <= now_time:
                    auto_complete = True

            row = models.ScheduleEntry(
                owner_id=current_user.id,
                title=enc['title'],
                location=enc['location'],
                lecturer=enc['lecturer'],
                entry_date=current_date,
                is_recurring=False,
                start_time=entry.start_time,
                end_time=entry.end_time,
                day_of_week=None,
                completed=auto_complete,
                start_date=None,
                end_date=None
            )
            db.add(row)
            created_entries.append(row)
            i += 1

        db.commit()
        for row in created_entries:
            db.refresh(row)

        process_schedule_auto_completion()

        # Powiadamiamy przez WebSocket
        safe_broadcast({
            'type': 'schedule_updated',
            'data': {'entries': [lm.schedule_to_dict(row) for row in created_entries]}
        })
        for row in created_entries:
            safe_broadcast({
                'type': 'schedule_updated',
                'data': {'id': row.id, 'action': 'completed', 'completed': row.completed}
            })

        return [lm.schedule_to_dict(row) for row in created_entries]

    # Dla jednorazowych
    entry_date = parse_due_date(entry.entry_date) if entry.entry_date else None
    today = date.today()

    # Auto-complete jeśli data już minęła
    now = datetime.now(timezone.utc).astimezone(timezone(timedelta(hours=2)))
    now_time = f'{now.hour:02d}:{now.minute:02d}'
    auto_complete = False
    if entry_date and entry_date < today:
        auto_complete = True
    elif entry_date and entry_date == today and (entry.end_time <= now_time):
        auto_complete = True

    row = models.ScheduleEntry(
        owner_id=current_user.id,
        title=enc['title'],
        location=enc['location'],
        lecturer=enc['lecturer'],
        day_of_week=None,
        entry_date=entry_date,
        is_recurring=False,
        start_time=entry.start_time,
        end_time=entry.end_time,
        start_date=None,
        end_date=None,
        completed=auto_complete
    )

    db.add(row)
    db.commit()
    db.refresh(row)

    process_schedule_auto_completion()

    safe_broadcast({'type': 'schedule_updated', 'data': lm.schedule_to_dict(row)})
    safe_broadcast({
        'type': 'schedule_updated',
        'data': {'id': row.id, 'action': 'completed', 'completed': row.completed}
    })

    return lm.schedule_to_dict(row)


# Aktualizuje wpis w harmonogramie
@app.patch('/schedule/{entry_id}')
def update_schedule(entry_id: int, body: ScheduleUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(models.ScheduleEntry).filter(
        models.ScheduleEntry.id == entry_id,
        models.ScheduleEntry.owner_id == current_user.id
    ).first()

    if not row:
        raise HTTPException(status_code=404, detail='Nie znaleziono wpisu')

    validate_schedule_payload(body)

    if body.title is not None:
        row.title = encrypt_field(validate_title(body.title))
    if body.location is not None:
        row.location = encrypt_field(body.location.strip())
    if body.lecturer is not None:
        row.lecturer = encrypt_field(body.lecturer.strip())
    if body.day_of_week is not None:
        row.day_of_week = body.day_of_week
    if body.entry_date is not None:
        row.entry_date = parse_due_date(body.entry_date)
    if body.is_recurring is not None:
        row.is_recurring = body.is_recurring
    if body.start_time is not None:
        row.start_time = body.start_time
    if body.end_time is not None:
        row.end_time = body.end_time
    if body.start_date is not None:
        row.start_date = parse_due_date(body.start_date)
    if body.end_date is not None:
        row.end_date = parse_due_date(body.end_date)
    if body.completed is not None:
        row.completed = body.completed

    db.commit()
    db.refresh(row)

    process_schedule_auto_completion()

    safe_broadcast({'type': 'schedule_updated', 'data': lm.schedule_to_dict(row)})
    safe_broadcast({
        'type': 'schedule_updated',
        'data': {'id': row.id, 'action': 'completed', 'completed': row.completed}
    })

    return lm.schedule_to_dict(row)


# Usuwa wpis z harmonogramu
@app.delete('/schedule/{entry_id}')
def delete_schedule(entry_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(models.ScheduleEntry).filter(
        models.ScheduleEntry.id == entry_id,
        models.ScheduleEntry.owner_id == current_user.id
    ).first()

    if not row:
        raise HTTPException(status_code=404, detail='Nie znaleziono wpisu')

    db.delete(row)
    db.commit()

    safe_broadcast({'type': 'schedule_updated', 'data': {'id': entry_id, 'deleted': True}})

    return {'message': 'Usunięto wpis planu'}


# Usuwa wszystkie nieukończone wpisy z harmonogramu
@app.delete('/schedule/all')
def delete_all_schedule(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    deleted = db.query(models.ScheduleEntry).filter(
        models.ScheduleEntry.owner_id == current_user.id,
        models.ScheduleEntry.completed.is_(False)
    ).delete()

    db.commit()

    return {
        'message': f'Usunięto {deleted} nieukończonych wpisów planu',
        'deleted': deleted
    }


# Eksportuje harmonogram do pliku tekstowego
@app.post('/schedule/export')
def export_schedule(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    entries = db.query(models.ScheduleEntry).filter(
        models.ScheduleEntry.owner_id == current_user.id
    ).order_by(models.ScheduleEntry.entry_date, models.ScheduleEntry.start_time).all()

    lines = []
    for entry in entries:
        lines.append("[ENTRY]")
        lines.append(f"title:{lm.decrypt_field(entry.title)}")
        if entry.location:
            lines.append(f"location:{lm.decrypt_field(entry.location)}")
        if entry.lecturer:
            lines.append(f"lecturer:{lm.decrypt_field(entry.lecturer)}")
        lines.append(f"start_time:{entry.start_time}")
        lines.append(f"end_time:{entry.end_time}")
        if entry.entry_date:
            lines.append(f"entry_date:{entry.entry_date}")
        if entry.is_recurring:
            lines.append(f"is_recurring:true")
            if entry.day_of_week is not None:
                lines.append(f"day_of_week:{entry.day_of_week}")
        if entry.start_date:
            lines.append(f"start_date:{entry.start_date}")
        if entry.end_date:
            lines.append(f"end_date:{entry.end_date}")
        lines.append(f"completed:{entry.completed}")
        lines.append("")

    content = "\n".join(lines)
    filename = f"questdo-schedule-{date.today()}.txt"

    return {
        'content': content,
        'filename': filename
    }


# Importuje harmonogram z pliku tekstowego
@app.post('/schedule/import')
def import_schedule(payload: ScheduleImport, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    imported = 0
    errors = []

    for entry_data in payload.entries:
        try:
            title = entry_data.title.strip()
            if not title:
                continue

            enc = lm.encrypt_schedule_fields(
                title,
                entry_data.location or '',
                entry_data.lecturer or ''
            )

            new_entry = models.ScheduleEntry(
                owner_id=current_user.id,
                title=enc['title'],
                location=enc['location'],
                lecturer=enc['lecturer'],
                start_time=entry_data.start_time or '08:00',
                end_time=entry_data.end_time or '09:00',
                entry_date=parse_due_date(entry_data.entry_date) if entry_data.entry_date else None,
                is_recurring=entry_data.is_recurring or False,
                day_of_week=entry_data.day_of_week,
                start_date=parse_due_date(entry_data.start_date) if entry_data.start_date else None,
                end_date=parse_due_date(entry_data.end_date) if entry_data.end_date else None,
                completed=entry_data.completed or False
            )
            db.add(new_entry)
            imported += 1
        except Exception as e:
            errors.append(str(e))

    db.commit()
    process_schedule_auto_completion()

    return {
        'imported': imported,
        'errors': errors
    }


# ===== ZAKUPY (SHOPPING) =====

# Pobiera listę zakupów
@app.get('/shopping')
def list_shopping(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    items = db.query(models.ShoppingItem).filter(
        models.ShoppingItem.owner_id == current_user.id
    ).order_by(
        models.ShoppingItem.bought,
        models.ShoppingItem.id.desc()
    ).all()
    return [lm.shopping_to_dict(i) for i in items]


# Dodaje przedmiot do listy zakupów
@app.post('/shopping')
def create_shopping(item: ShoppingCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    name = (item.name or '').strip()
    if not name:
        raise HTTPException(status_code=400, detail='Nazwa produktu jest wymagana')

    enc = lm.encrypt_shopping_fields(name, item.quantity)
    row = models.ShoppingItem(
        owner_id=current_user.id,
        name=enc['name'],
        quantity=enc['quantity'],
        unit=item.unit or 'szt',
        category=validate_shopping_category(item.category or 'other'),
        price=max(0.0, float(item.price or 0.0))
    )
    db.add(row)
    db.commit()
    db.refresh(row)

    existing_article = _find_default_article_by_name(db, current_user, name)
    if not existing_article:
        default_article = models.DefaultArticle(
            owner_id=current_user.id,
            name=enc['name'],
            quantity=enc['quantity'],
            unit=item.unit or 'szt',
            category=validate_shopping_category(item.category or 'other'),
            default_price=max(0.0, float(item.price or 0.0))
        )
        db.add(default_article)
        db.commit()

    return lm.shopping_to_dict(row)


# Aktualizuje przedmiot na liście zakupów
@app.patch('/shopping/{item_id}')
def update_shopping(item_id: int, body: ShoppingUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(models.ShoppingItem).filter(
        models.ShoppingItem.id == item_id,
        models.ShoppingItem.owner_id == current_user.id
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail='Nie znaleziono produktu')

    if body.name is not None:
        row.name = encrypt_field(body.name.strip())
    if body.quantity is not None:
        row.quantity = encrypt_field(body.quantity.strip())
    if body.unit is not None:
        row.unit = body.unit
    if body.category is not None:
        row.category = validate_shopping_category(body.category)
    if body.price is not None:
        row.price = max(0.0, float(body.price))
    if body.bought is not None:
        row.bought = bool(body.bought)

    db.commit()
    db.refresh(row)
    level, title, next_exp, next_title = gc.get_level(current_user.exp)
    return {
        'item': lm.shopping_to_dict(row),
        'exp': current_user.exp,
        'level': level,
        'title': title,
        'next_level_exp': next_exp,
        'next_level_title': next_title
    }


# Pobiera podsumowanie zakupów
@app.get('/shopping/summary')
def shopping_summary(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    items = db.query(models.ShoppingItem).filter(models.ShoppingItem.owner_id == current_user.id).all()
    history = db.query(models.ShoppingHistory).filter(models.ShoppingHistory.owner_id == current_user.id).all()

    current_list_cost = 0.0
    for i in items:
        if i.bought:
            try:
                decrypted_qty = decrypt_field(i.quantity) if i.quantity else "1"
                qty_str = decrypted_qty.replace(',', '.') if decrypted_qty else "1"
                qty = float(qty_str) if qty_str else 1.0
                price = float(i.price or 0)
                current_list_cost += qty * price
            except (ValueError, TypeError):
                pass

    by_day = {}
    by_week = {}
    by_month = {}
    all_time = 0.0
    for h in history:
        spent = float(h.total_spent or 0)
        all_time += spent
        completed_at = h.completed_at if isinstance(h.completed_at, datetime) else datetime.fromisoformat(str(h.completed_at).replace('Z', '+00:00'))
        day_key = completed_at.strftime('%Y-%m-%d')
        by_day[day_key] = by_day.get(day_key, 0) + spent
        week_key = completed_at.strftime('%Y-W%W')
        by_week[week_key] = by_week.get(week_key, 0) + spent
        month_key = completed_at.strftime('%Y-%m')
        by_month[month_key] = by_month.get(month_key, 0) + spent

    return {
        'current_list': current_list_cost,
        'by_day': by_day,
        'by_week': by_week,
        'by_month': by_month,
        'all_time': all_time
    }


# Usuwa przedmiot z listy zakupów
@app.delete('/shopping/{item_id}')
def delete_shopping(item_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(models.ShoppingItem).filter(
        models.ShoppingItem.id == item_id,
        models.ShoppingItem.owner_id == current_user.id
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail='Nie znaleziono produktu')
    db.delete(row)
    db.commit()
    level, title, next_exp, next_title = gc.get_level(current_user.exp)
    return {
        'message': 'Usunięto produkt',
        'exp': current_user.exp,
        'level': level,
        'title': title,
        'next_level_exp': next_exp,
        'next_level_title': next_title
    }


# Usuwa wszystkie kupione produkty z listy
@app.delete('/shopping/bought/clear')
def clear_bought_shopping(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    bought = db.query(models.ShoppingItem).filter(
        models.ShoppingItem.owner_id == current_user.id,
        models.ShoppingItem.bought == True
    ).all()
    for row in bought:
        db.delete(row)
    db.commit()
    return {'message': f'Usunięto {len(bought)} kupionych produktów'}


# ===== PRACA (WORK) =====

@app.get('/work')
def list_work(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    process_work_auto_completion()

    entries = db.query(models.WorkEntry).filter(
        models.WorkEntry.owner_id == current_user.id
    ).order_by(
        models.WorkEntry.work_date.desc(),
        models.WorkEntry.start_time
    ).all()

    return [lm.work_to_dict(e) for e in entries]


# Podsumowanie zarobków
@app.get('/work/summary')
def work_summary(year: Optional[int] = None, month: Optional[int] = None, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    process_work_auto_completion()

    entries = db.query(models.WorkEntry).filter(models.WorkEntry.owner_id == current_user.id).all()
    completed = [e for e in entries if e.completed]

    day_totals = {}
    month_totals = {}
    year_totals = {}
    all_time_net = 0.0

    for entry in completed:
        try:
            e = lm.work_earnings(entry)
            d = str(entry.work_date)
            ym = d[:7]
            y = d[:4]
            net = e.get('net', 0)

            day_totals[d] = day_totals.get(d, 0.0) + net
            month_totals[ym] = month_totals.get(ym, 0.0) + net
            year_totals[y] = year_totals.get(y, 0.0) + net
            all_time_net += net
        except Exception as e:
            pass

    result = {
        'all_time': {'net': round(all_time_net, 2)},
        'by_day': {k: round(v, 2) for k, v in sorted(day_totals.items())},
        'by_month': {k: round(v, 2) for k, v in sorted(month_totals.items())},
        'by_year': {k: round(v, 2) for k, v in sorted(year_totals.items())}
    }

    if year and month:
        key = f'{year:04d}-{month:02d}'
        month_entries = [e for e in completed if str(e.work_date).startswith(key)]
        result['selected_month'] = lm.sum_work_earnings(month_entries)

    if year:
        year_entries = [e for e in completed if str(e.work_date).startswith(f'{year:04d}')]
        result['selected_year'] = lm.sum_work_earnings(year_entries)

    return result


# Debug dla pracy
@app.get('/work/debug')
def debug_work(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    entries = db.query(models.WorkEntry).filter(models.WorkEntry.owner_id == current_user.id).all()

    result = []
    total_net = 0.0
    total_gross = 0.0

    for entry in entries:
        try:
            e = lm.work_earnings(entry)
            result.append({
                'id': entry.id,
                'work_date': str(entry.work_date),
                'completed': entry.completed,
                'hours': e.get('hours', 0),
                'gross': e.get('gross', 0),
                'tax': e.get('tax', 0),
                'net': e.get('net', 0),
                'hourly_rate': lm.work_rate(entry),
                'tax_enabled': entry.tax_enabled,
                'tax_percent': entry.tax_percent,
                'notes': decrypt_field(entry.notes)
            })

            if entry.completed:
                total_net += e.get('net', 0)
                total_gross += e.get('gross', 0)
        except Exception as e:
            pass

    return {
        'total_entries': len(entries),
        'completed_entries': len([e for e in entries if e.completed]),
        'total_net': round(total_net, 2),
        'total_gross': round(total_gross, 2),
        'entries': result
    }


# Naprawia status completed dla pracy
@app.post('/work/fix-completed')
def fix_work_completed(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    today = date.today()

    entries = db.query(models.WorkEntry).filter(
        models.WorkEntry.owner_id == current_user.id,
        models.WorkEntry.completed == False,
        models.WorkEntry.work_date < today
    ).all()

    count = 0
    for entry in entries:
        entry.completed = True
        count += 1

    db.commit()

    return {
        'message': f'Oznaczono {count} wpisów jako ukończone',
        'fixed_count': count
    }


# Tworzy wpis pracy
@app.post('/work')
def create_work(entry: WorkCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    if entry.hourly_rate < 0:
        raise HTTPException(status_code=400, detail='Stawka nie może być ujemna')

    try:
        lm.hours_between(entry.start_time, entry.end_time)
    except ValueError:
        raise HTTPException(status_code=400, detail='Nieprawidłowy format godziny (HH:MM)')

    # Dla cyklicznych - tworzymy wpisy na każdy dzień
    if entry.is_recurring:
        work_date = parse_due_date(entry.work_date)
        today = date.today()
        enc = lm.encrypt_work_fields(entry.hourly_rate, entry.notes)

        end_date_obj = None
        if entry.end_date:
            try:
                end_date_obj = parse_due_date(entry.end_date)
            except:
                raise HTTPException(status_code=400, detail='Nieprawidłowa data zakończenia')

        created_entries = []
        i = 0
        while True:
            current_date = work_date + timedelta(days=i)

            if end_date_obj and current_date > end_date_obj:
                break
            if not end_date_obj and i > 3650:  # 10 lat max
                break

            # Auto-complete jeśli data już minęła
            auto_complete = False

            row = models.WorkEntry(
                owner_id=current_user.id,
                work_date=current_date,
                start_time=entry.start_time,
                end_time=entry.end_time,
                hourly_rate=enc['hourly_rate'],
                notes=enc['notes'],
                tax_enabled=bool(entry.tax_enabled),
                tax_percent=max(0.0, min(100.0, float(entry.tax_percent or 0))),
                unpaid_break_minutes=max(0, int(entry.unpaid_break_minutes or 0)),
                completed=auto_complete
            )
            db.add(row)
            created_entries.append(row)
            i += 1

        db.commit()
        for row in created_entries:
            db.refresh(row)

        process_work_auto_completion()

        safe_broadcast({
            'type': 'work_updated',
            'data': {'entries': [lm.work_to_dict(row) for row in created_entries]}
        })

        for row in created_entries:
            safe_broadcast({
                'type': 'work_updated',
                'data': {'id': row.id, 'action': 'completed', 'completed': row.completed}
            })

        # Aktualizujemy total earned
        total_net = 0.0
        for row in created_entries:
            if row.completed:
                hours = lm.hours_between(entry.start_time, entry.end_time)
                gross = hours * entry.hourly_rate
                tax = 0.0
                if row.tax_enabled:
                    tax = gross * (row.tax_percent / 100.0)
                net = gross - tax
                total_net += net

        if total_net > 0:
            current_user.total_earned = (current_user.total_earned or 0) + total_net
            db.commit()

        return {
            'created': len(created_entries),
            'entries': [lm.work_to_dict(row) for row in created_entries]
        }

    # Dla jednorazowych
    work_date = parse_due_date(entry.work_date)
    today = date.today()

    # Auto-complete jeśli data już minęła
    now = datetime.now(timezone.utc).astimezone(timezone(timedelta(hours=2)))
    now_time = f'{now.hour:02d}:{now.minute:02d}'
    auto_complete = False

    enc = lm.encrypt_work_fields(entry.hourly_rate, entry.notes)

    row = models.WorkEntry(
        owner_id=current_user.id,
        work_date=work_date,
        start_time=entry.start_time,
        end_time=entry.end_time,
        hourly_rate=enc['hourly_rate'],
        notes=enc['notes'],
        tax_enabled=bool(entry.tax_enabled),
        tax_percent=max(0.0, min(100.0, float(entry.tax_percent or 0))),
        unpaid_break_minutes=max(0, int(entry.unpaid_break_minutes or 0)),
        completed=auto_complete
    )

    db.add(row)
    db.commit()
    db.refresh(row)

    process_work_auto_completion()

    safe_broadcast({'type': 'work_updated', 'data': lm.work_to_dict(row)})
    safe_broadcast({
        'type': 'work_updated',
        'data': {'id': row.id, 'action': 'completed', 'completed': row.completed}
    })

    # Aktualizujemy total earned
    if auto_complete:
        hours = lm.hours_between(entry.start_time, entry.end_time)
        gross = hours * entry.hourly_rate
        tax = 0.0
        if row.tax_enabled:
            tax = gross * (row.tax_percent / 100.0)
        net = gross - tax
        current_user.exp += 0
        current_user.total_earned = (current_user.total_earned or 0) + net
        db.commit()

    return lm.work_to_dict(row)


# Aktualizuje wpis pracy
@app.patch('/work/{entry_id}')
def update_work(entry_id: int, body: WorkUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(models.WorkEntry).filter(
        models.WorkEntry.id == entry_id,
        models.WorkEntry.owner_id == current_user.id
    ).first()

    if not row:
        raise HTTPException(status_code=404, detail='Nie znaleziono wpisu')

    if body.work_date is not None:
        row.work_date = parse_due_date(body.work_date)
    if body.start_time is not None:
        row.start_time = body.start_time
    if body.end_time is not None:
        row.end_time = body.end_time
    if body.hourly_rate is not None:
        enc = lm.encrypt_work_fields(body.hourly_rate, row.notes)
        row.hourly_rate = enc['hourly_rate']
    if body.notes is not None:
        enc = lm.encrypt_work_fields(row.hourly_rate, body.notes)
        row.notes = enc['notes']
    if body.tax_enabled is not None:
        row.tax_enabled = body.tax_enabled
    if body.tax_percent is not None:
        row.tax_percent = max(0.0, min(100.0, float(body.tax_percent)))
    if body.unpaid_break_minutes is not None:
        row.unpaid_break_minutes = max(0, int(body.unpaid_break_minutes))
    if body.completed is not None:
        row.completed = body.completed
    if body.is_recurring is not None:
        row.is_recurring = body.is_recurring
    if body.day_of_week is not None:
        row.day_of_week = body.day_of_week

    db.commit()
    db.refresh(row)

    process_work_auto_completion()

    safe_broadcast({'type': 'work_updated', 'data': lm.work_to_dict(row)})
    safe_broadcast({
        'type': 'work_updated',
        'data': {'id': row.id, 'action': 'completed', 'completed': row.completed}
    })

    return {'entry': lm.work_to_dict(row)}


# Usuwa wpis pracy
@app.delete('/work/{entry_id}')
def delete_work(entry_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(models.WorkEntry).filter(
        models.WorkEntry.id == entry_id,
        models.WorkEntry.owner_id == current_user.id
    ).first()

    if not row:
        raise HTTPException(status_code=404, detail='Nie znaleziono wpisu')

    db.delete(row)
    db.commit()

    safe_broadcast({'type': 'work_updated', 'data': {'id': entry_id, 'deleted': True}})

    return {'message': 'Usunięto wpis pracy'}


# ===== CYKLICZNE WYDARZENIA (RECURRING EVENTS) =====

@app.get('/recurring-events')
def list_recurring_events(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    events = db.query(models.RecurringEvent).filter(models.RecurringEvent.owner_id == current_user.id).all()
    return [{'id': e.id, 'title': e.title, 'category': e.category, 'month': e.month, 'day': e.day, 'interval_type': e.interval_type, 'interval_value': e.interval_value, 'start_date': str(e.start_date) if e.start_date else None, 'end_date': str(e.end_date) if e.end_date else None, 'created_at': str(e.created_at)} for e in events]

@app.post('/recurring-events')
def create_recurring_event(data: RecurringEventCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not data.title.strip():
        raise HTTPException(status_code=400, detail='Nazwa wydarzenia jest wymagana')
    valid_categories = ['birthday', 'anniversary', 'holiday', 'reminder']
    if data.category not in valid_categories:
        raise HTTPException(status_code=400, detail='Nieprawidłowa kategoria')
    using_legacy = data.month is not None and data.day is not None
    using_interval = data.interval_type is not None and data.start_date is not None
    if not using_interval and (not using_legacy):
        raise HTTPException(status_code=400, detail='Podaj typ interwału i datę początkową')
    if using_legacy:
        if not 1 <= data.month <= 12:
            raise HTTPException(status_code=400, detail='Nieprawidłowy miesiąc (1-12)')
        if not 1 <= data.day <= 31:
            raise HTTPException(status_code=400, detail='Nieprawidłowy dzień (1-31)')
    if using_interval:
        valid_interval_types = ['daily', 'weekly', 'monthly', 'yearly']
        if data.interval_type not in valid_interval_types:
            raise HTTPException(status_code=400, detail='Nieprawidłowy typ interwału (daily, weekly, monthly, yearly)')
        if data.interval_value is not None and data.interval_value <= 0:
            raise HTTPException(status_code=400, detail='Wartość interwału musi być dodatnia')
        try:
            date.fromisoformat(data.start_date)
        except ValueError:
            raise HTTPException(status_code=400, detail='Nieprawidłowa data początkowa (YYYY-MM-DD)')
        if data.end_date:
            try:
                date.fromisoformat(data.end_date)
            except ValueError:
                raise HTTPException(status_code=400, detail='Nieprawidłowa data końcowa (YYYY-MM-DD)')
    event = models.RecurringEvent(
        owner_id=current_user.id,
        title=data.title,
        category=data.category,
        month=data.month if using_legacy else None,
        day=data.day if using_legacy else None,
        interval_type=data.interval_type if using_interval else None,
        interval_value=data.interval_value if using_interval else None,
        start_date=date.fromisoformat(data.start_date) if using_interval and data.start_date else None,
        end_date=date.fromisoformat(data.end_date) if using_interval and data.end_date else None
    )
    db.add(event)
    db.commit()
    db.refresh(event)
    return {'id': event.id, 'title': event.title, 'category': event.category, 'month': event.month, 'day': event.day, 'interval_type': event.interval_type, 'interval_value': event.interval_value, 'start_date': str(event.start_date) if event.start_date else None, 'end_date': str(event.end_date) if event.end_date else None, 'created_at': str(event.created_at)}

@app.patch('/recurring-events/{event_id}')
def update_recurring_event(event_id: int, data: RecurringEventUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    event = db.query(models.RecurringEvent).filter(
        models.RecurringEvent.id == event_id,
        models.RecurringEvent.owner_id == current_user.id
    ).first()
    if not event:
        raise HTTPException(status_code=404, detail='Nie znaleziono wydarzenia')
    if data.title is not None:
        if not data.title.strip():
            raise HTTPException(status_code=400, detail='Nazwa wydarzenia jest wymagana')
        event.title = data.title
    if data.category is not None:
        valid_categories = ['birthday', 'anniversary', 'holiday', 'reminder']
        if data.category not in valid_categories:
            raise HTTPException(status_code=400, detail='Nieprawidłowa kategoria')
        event.category = data.category
    if data.month is not None:
        if not 1 <= data.month <= 12:
            raise HTTPException(status_code=400, detail='Nieprawidłowy miesiąc (1-12)')
        event.month = data.month
    if data.day is not None:
        if not 1 <= data.day <= 31:
            raise HTTPException(status_code=400, detail='Nieprawidłowy dzień (1-31)')
        event.day = data.day
    if data.interval_type is not None:
        valid_interval_types = ['daily', 'weekly', 'monthly', 'yearly']
        if data.interval_type not in valid_interval_types:
            raise HTTPException(status_code=400, detail='Nieprawidłowy typ interwału (daily, weekly, monthly, yearly)')
        event.interval_type = data.interval_type
    if data.interval_value is not None:
        if data.interval_value <= 0:
            raise HTTPException(status_code=400, detail='Wartość interwału musi być dodatnia')
        event.interval_value = data.interval_value
    if data.start_date is not None:
        try:
            event.start_date = date.fromisoformat(data.start_date)
        except ValueError:
            raise HTTPException(status_code=400, detail='Nieprawidłowa data początkowa (YYYY-MM-DD)')
    if data.end_date is not None:
        try:
            event.end_date = date.fromisoformat(data.end_date)
        except ValueError:
            raise HTTPException(status_code=400, detail='Nieprawidłowa data końcowa (YYYY-MM-DD)')
    db.commit()
    db.refresh(event)
    return {'id': event.id, 'title': event.title, 'category': event.category, 'month': event.month, 'day': event.day, 'interval_type': event.interval_type, 'interval_value': event.interval_value, 'start_date': str(event.start_date) if event.start_date else None, 'end_date': str(event.end_date) if event.end_date else None, 'created_at': str(event.created_at)}

@app.delete('/recurring-events/{event_id}')
def delete_recurring_event(event_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    event = db.query(models.RecurringEvent).filter(
        models.RecurringEvent.id == event_id,
        models.RecurringEvent.owner_id == current_user.id
    ).first()
    if not event:
        raise HTTPException(status_code=404, detail='Nie znaleziono wydarzenia')
    event_title = event.title
    event_category = event.category
    related_tasks = db.query(models.Task).filter(
        models.Task.owner_id == current_user.id,
        models.Task.task_type == 'event'
    ).all()
    for task in related_tasks:
        if decrypt_field(task.title) == event_title and task.event_category == event_category:
            db.delete(task)
    db.delete(event)
    db.commit()
    return {'message': 'Usunięto wydarzenie cykliczne i powiązane wpisy w kalendarzu'}


# ===== DNI WOLNE (FREE DAYS) =====

@app.get('/free-days')
def list_free_days(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    free_days = db.query(models.FreeDay).filter(models.FreeDay.owner_id == current_user.id).order_by(models.FreeDay.date).all()
    return [{'id': fd.id, 'date': str(fd.date), 'day_type': fd.day_type, 'hours': fd.hours, 'notes': fd.notes, 'created_at': str(fd.created_at)} for fd in free_days]

@app.post('/free-days')
def create_free_day(data: FreeDayCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        free_date = date.fromisoformat(data.date)
    except ValueError:
        raise HTTPException(status_code=400, detail='Nieprawidłowa data (YYYY-MM-DD)')
    valid_types = ['holiday', 'deans_day', 'rector_day']
    if data.day_type not in valid_types:
        raise HTTPException(status_code=400, detail='Nieprawidłowy typ dnia')
    existing = db.query(models.FreeDay).filter(
        models.FreeDay.owner_id == current_user.id,
        models.FreeDay.date == free_date
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail='Dzień wolny dla tej daty już istnieje')
    free_day = models.FreeDay(owner_id=current_user.id, date=free_date, day_type=data.day_type, hours=data.hours, notes=data.notes)
    db.add(free_day)
    db.commit()
    db.refresh(free_day)
    return {'id': free_day.id, 'date': str(free_day.date), 'day_type': free_day.day_type, 'hours': free_day.hours, 'notes': free_day.notes, 'message': 'Dodano dzień wolny'}

@app.patch('/free-days/{free_day_id}')
def update_free_day(free_day_id: int, data: FreeDayUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    free_day = db.query(models.FreeDay).filter(
        models.FreeDay.id == free_day_id,
        models.FreeDay.owner_id == current_user.id
    ).first()
    if not free_day:
        raise HTTPException(status_code=404, detail='Nie znaleziono dnia wolnego')
    if data.date is not None:
        try:
            free_day.date = date.fromisoformat(data.date)
        except ValueError:
            raise HTTPException(status_code=400, detail='Nieprawidłowa data (YYYY-MM-DD)')
    if data.day_type is not None:
        valid_types = ['holiday', 'deans_day', 'rector_day']
        if data.day_type not in valid_types:
            raise HTTPException(status_code=400, detail='Nieprawidłowy typ dnia')
        free_day.day_type = data.day_type
    if data.hours is not None:
        free_day.hours = data.hours
    if data.notes is not None:
        free_day.notes = data.notes
    db.commit()
    db.refresh(free_day)
    return {'id': free_day.id, 'date': str(free_day.date), 'day_type': free_day.day_type, 'hours': free_day.hours, 'notes': free_day.notes, 'message': 'Zaktualizowano dzień wolny'}

@app.delete('/free-days/{free_day_id}')
def delete_free_day(free_day_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    free_day = db.query(models.FreeDay).filter(
        models.FreeDay.id == free_day_id,
        models.FreeDay.owner_id == current_user.id
    ).first()
    if not free_day:
        raise HTTPException(status_code=404, detail='Nie znaleziono dnia wolnego')
    db.delete(free_day)
    db.commit()
    return {'message': 'Usunięto dzień wolny'}

@app.post('/free-days/generate/{year}')
def generate_holidays_for_year(year: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    import holidays as holidays_module
    if year < 2000 or year > 2100:
        raise HTTPException(status_code=400, detail='Nieprawidłowy rok')
    added_count = holidays_module.generate_holidays_for_year(year, current_user.id, db)
    return {'message': f'Wygenerowano {added_count} świąt dla roku {year}', 'added_count': added_count}


# ===== DOMYŚLNE ARTYKUŁY (DEFAULT ARTICLES) =====

@app.get('/default-articles')
def get_default_articles(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    articles = _default_articles_for_scope(db, current_user)
    return [_serialize_default_article(a) for a in articles]


@app.get('/default-articles/search')
def search_default_articles(q: str, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not q or len(q) < 2:
        return []
    search_term = q.strip().lower()
    articles = [
        article for article in _default_articles_for_scope(db, current_user)
        if search_term in decrypt_field(article.name).lower()
    ][:20]
    return [_serialize_default_article(a) for a in articles]


@app.post('/default-articles')
def create_default_article(data: DefaultArticleCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    name = (data.name or '').strip()
    if not name:
        raise HTTPException(status_code=400, detail='Nazwa artykułu jest wymagana')
    article = models.DefaultArticle(
        owner_id=current_user.id,
        name=encrypt_field(name),
        quantity=encrypt_field((data.quantity or '').strip()),
        unit=data.unit or 'szt',
        category=validate_shopping_category(data.category or 'other'),
        default_price=max(0.0, float(data.default_price or 0.0))
    )
    db.add(article)
    db.commit()
    db.refresh(article)
    payload = _serialize_default_article(article)
    payload['message'] = 'Dodano artykuł domyślny'
    return payload


@app.patch('/default-articles/{article_id}')
def update_default_article(article_id: int, data: DefaultArticleUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    article = db.query(models.DefaultArticle).filter(
        models.DefaultArticle.id == article_id,
        models.DefaultArticle.owner_id == current_user.id
    ).first()
    if not article:
        raise HTTPException(status_code=404, detail='Nie znaleziono artykułu')
    if data.name is not None:
        article.name = encrypt_field(data.name.strip())
    if data.quantity is not None:
        article.quantity = encrypt_field((data.quantity or '').strip())
    if data.unit is not None:
        article.unit = data.unit
    if data.category is not None:
        article.category = validate_shopping_category(data.category)
    if data.default_price is not None:
        article.default_price = max(0.0, float(data.default_price))
    db.commit()
    db.refresh(article)
    payload = _serialize_default_article(article)
    payload['message'] = 'Zaktualizowano artykuł'
    return payload


@app.delete('/default-articles/{article_id}')
def delete_default_article(article_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    article = db.query(models.DefaultArticle).filter(
        models.DefaultArticle.id == article_id,
        models.DefaultArticle.owner_id == current_user.id
    ).first()
    if not article:
        raise HTTPException(status_code=404, detail='Nie znaleziono artykułu')
    db.delete(article)
    db.commit()
    return {'message': 'Usunięto artykuł domyślny'}


@app.post('/default-articles/export')
def export_default_articles(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    articles = db.query(models.DefaultArticle).filter(
        models.DefaultArticle.owner_id == current_user.id
    ).order_by(models.DefaultArticle.name).all()

    lines = []
    for article in articles:
        lines.append("[ARTICLE]")
        lines.append(f"name:{lm.decrypt_field(article.name)}")
        if article.quantity:
            lines.append(f"quantity:{lm.decrypt_field(article.quantity)}")
        lines.append(f"unit:{article.unit or 'szt'}")
        lines.append(f"category:{article.category or 'other'}")
        lines.append(f"default_price:{article.default_price or 0.0}")
        lines.append("")

    content = "\n".join(lines)
    return {'content': content, 'filename': f"questdo-default-articles-{date.today()}.txt"}


@app.post('/default-articles/import')
def import_default_articles(payload: DefaultArticleImport, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    imported = 0
    errors = []
    for entry_data in payload.entries:
        try:
            name = (entry_data.name or '').strip()
            if not name:
                continue
            if _find_default_article_by_name(db, current_user, name):
                continue
            enc = lm.encrypt_shopping_fields(name, entry_data.quantity)
            db.add(models.DefaultArticle(
                owner_id=current_user.id,
                name=enc['name'],
                quantity=enc['quantity'],
                unit=entry_data.unit or 'szt',
                category=validate_shopping_category(entry_data.category or 'other'),
                default_price=max(0.0, float(entry_data.default_price or 0.0))
            ))
            imported += 1
        except Exception as e:
            errors.append(str(e))
    db.commit()
    return {'imported': imported, 'errors': errors}


# ===== HISTORIA ZAKUPÓW (SHOPPING HISTORY) =====

@app.get('/shopping/history')
def get_shopping_history(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    history = db.query(models.ShoppingHistory).filter(
        models.ShoppingHistory.owner_id == current_user.id
    ).order_by(models.ShoppingHistory.completed_at.desc()).all()
    return [{
        'id': h.id,
        'total_items': h.total_items,
        'completed_at': h.completed_at.isoformat(),
        'total_spent': h.total_spent,
        'notes': h.notes,
        'is_template': h.is_template
    } for h in history]


@app.get('/shopping/history/{history_id}')
def get_shopping_history_detail(history_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    history = db.query(models.ShoppingHistory).filter(
        models.ShoppingHistory.id == history_id,
        models.ShoppingHistory.owner_id == current_user.id
    ).first()
    if not history:
        raise HTTPException(status_code=404, detail='Nie znaleziono historii')
    hours_since_completion = (datetime.utcnow() - history.completed_at).total_seconds() / 3600
    return {
        'id': history.id,
        'items_json': history.items_json,
        'total_items': history.total_items,
        'completed_at': history.completed_at.isoformat(),
        'total_spent': history.total_spent,
        'notes': history.notes,
        'is_template': history.is_template,
        'can_edit': hours_since_completion < 24,
        'hours_since_completion': hours_since_completion
    }


@app.post('/shopping/history')
def create_shopping_history(data: ShoppingHistoryCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    history = models.ShoppingHistory(
        owner_id=current_user.id,
        items_json=data.items_json,
        total_items=data.total_items,
        total_spent=data.total_spent,
        notes=data.notes,
        is_template=data.is_template
    )
    db.add(history)
    db.commit()
    db.refresh(history)
    return {'id': history.id, 'message': 'Zapisano historię listy zakupów'}


@app.delete('/shopping/history/{history_id}')
def delete_shopping_history(history_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    history = db.query(models.ShoppingHistory).filter(
        models.ShoppingHistory.id == history_id,
        models.ShoppingHistory.owner_id == current_user.id
    ).first()
    if not history:
        raise HTTPException(status_code=404, detail='Nie znaleziono historii')
    db.delete(history)
    db.commit()
    return {'message': 'Usunięto historię'}


@app.post('/shopping/history/{history_id}/load')
def load_shopping_from_history(history_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    history = db.query(models.ShoppingHistory).filter(
        models.ShoppingHistory.id == history_id,
        models.ShoppingHistory.owner_id == current_user.id
    ).first()
    if not history:
        raise HTTPException(status_code=404, detail='Nie znaleziono historii')
    hours_since_completion = (datetime.utcnow() - history.completed_at).total_seconds() / 3600
    can_edit = hours_since_completion < 24
    items_data = json.loads(history.items_json)
    created_items = []
    for item_data in items_data:
        item = models.ShoppingItem(
            owner_id=current_user.id,
            name=encrypt_field(item_data.get('name', '')),
            quantity=encrypt_field(item_data.get('quantity', '')),
            unit=item_data.get('unit', 'szt'),
            category=item_data.get('category', 'other'),
            bought=False,
            price=item_data.get('price', 0.0)
        )
        db.add(item)
        db.flush()
        created_items.append(lm.shopping_to_dict(item))
    if can_edit:
        db.delete(history)
        db.commit()
        return {'message': 'Wczytano listę z historii (edycja możliwa)', 'items': created_items, 'deleted_history': True}
    db.commit()
    return {'message': 'Wczytano listę jako szablon (tylko podgląd)', 'items': created_items, 'deleted_history': False}


@app.post('/shopping/history/export')
def export_shopping_history(history_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    history = db.query(models.ShoppingHistory).filter(
        models.ShoppingHistory.id == history_id,
        models.ShoppingHistory.owner_id == current_user.id
    ).first()
    if not history:
        raise HTTPException(status_code=404, detail='Nie znaleziono historii')

    lines = [
        f"completed_at:{history.completed_at.isoformat()}",
        f"total_items:{history.total_items}",
        f"total_spent:{history.total_spent}",
    ]
    if history.notes:
        lines.append(f"notes:{history.notes}")
    lines.append("")

    items_data = json.loads(history.items_json)
    for item in items_data:
        lines.append("[ITEM]")
        lines.append(f"name:{item.get('name', '')}")
        if item.get('quantity'):
            lines.append(f"quantity:{item.get('quantity', '')}")
        if item.get('unit'):
            lines.append(f"unit:{item.get('unit', 'szt')}")
        if item.get('category'):
            lines.append(f"category:{item.get('category', 'other')}")
        if item.get('price'):
            lines.append(f"price:{item.get('price', 0.0)}")
        lines.append("")

    return {
        'content': "\n".join(lines),
        'filename': f"questdo-shopping-history-{history.completed_at.strftime('%Y-%m-%d-%H-%M')}.txt"
    }


# ===== PRZEPISY =====

def _format_scaled_quantity(value: float) -> str:
    if abs(value - round(value)) < 1e-6:
        return str(int(round(value)))
    return f"{value:.2f}".rstrip('0').rstrip('.')


def _parse_optional_float(raw) -> Optional[float]:
    if raw is None:
        return None
    text = str(raw).strip().replace(',', '.')
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _normalize_ingredients(ingredients: List[RecipeIngredient]) -> list[dict]:
    normalized = []
    for ing in ingredients:
        name = (ing.name or '').strip()
        if not name:
            continue
        normalized.append({
            'name': name,
            'quantity': str(ing.quantity or '').strip().replace(',', '.'),
            'unit': (ing.unit or 'szt').strip() or 'szt',
            'category': validate_shopping_category(ing.category or 'other'),
            'price': max(0.0, float(ing.price or 0.0)),
        })
    return normalized


def _serialize_recipe(recipe: models.Recipe) -> dict:
    try:
        ingredients = json.loads(recipe.ingredients_json or '[]')
        if not isinstance(ingredients, list):
            ingredients = []
    except Exception:
        ingredients = []
    return {
        'id': recipe.id,
        'title': recipe.title,
        'description': recipe.description or '',
        'servings': recipe.servings or 1,
        'prep_time': recipe.prep_time,
        'instructions': recipe.instructions or '',
        'ingredients': ingredients,
        'created_at': recipe.created_at.isoformat() if recipe.created_at else None,
        'updated_at': recipe.updated_at.isoformat() if recipe.updated_at else None,
    }


@app.get('/recipes')
def list_recipes(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.query(models.Recipe).filter(
        models.Recipe.owner_id == current_user.id
    ).order_by(models.Recipe.updated_at.desc(), models.Recipe.id.desc()).all()
    return [_serialize_recipe(r) for r in rows]


@app.post('/recipes')
def create_recipe(data: RecipeCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    title = (data.title or '').strip()
    if not title:
        raise HTTPException(status_code=400, detail='Nazwa przepisu jest wymagana')
    servings = max(1, int(data.servings or 1))
    prep_time = int(data.prep_time) if data.prep_time is not None and int(data.prep_time) >= 0 else None
    ingredients = _normalize_ingredients(data.ingredients)
    row = models.Recipe(
        owner_id=current_user.id,
        title=title,
        description=(data.description or '').strip(),
        servings=servings,
        prep_time=prep_time,
        instructions=(data.instructions or '').strip(),
        ingredients_json=json.dumps(ingredients, ensure_ascii=False),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_recipe(row)


@app.patch('/recipes/{recipe_id}')
def update_recipe(recipe_id: int, data: RecipeUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(models.Recipe).filter(
        models.Recipe.id == recipe_id,
        models.Recipe.owner_id == current_user.id,
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail='Nie znaleziono przepisu')
    if data.title is not None:
        title = data.title.strip()
        if not title:
            raise HTTPException(status_code=400, detail='Nazwa przepisu nie może być pusta')
        row.title = title
    if data.description is not None:
        row.description = data.description.strip()
    if data.servings is not None:
        row.servings = max(1, int(data.servings or 1))
    if 'prep_time' in data.model_fields_set:
        row.prep_time = int(data.prep_time) if data.prep_time is not None and int(data.prep_time) >= 0 else None
    if data.instructions is not None:
        row.instructions = data.instructions.strip()
    if data.ingredients is not None:
        row.ingredients_json = json.dumps(_normalize_ingredients(data.ingredients), ensure_ascii=False)
    row.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return _serialize_recipe(row)


@app.delete('/recipes/{recipe_id}')
def delete_recipe(recipe_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(models.Recipe).filter(
        models.Recipe.id == recipe_id,
        models.Recipe.owner_id == current_user.id,
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail='Nie znaleziono przepisu')
    db.delete(row)
    db.commit()
    return {'message': 'Usunięto przepis'}


@app.post('/recipes/{recipe_id}/to-shopping')
def add_recipe_to_shopping(
    recipe_id: int,
    payload: RecipeToShoppingRequest,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    recipe = db.query(models.Recipe).filter(
        models.Recipe.id == recipe_id,
        models.Recipe.owner_id == current_user.id,
    ).first()
    if not recipe:
        raise HTTPException(status_code=404, detail='Nie znaleziono przepisu')

    recipe_data = _serialize_recipe(recipe)
    ingredients = recipe_data['ingredients']
    if not ingredients:
        raise HTTPException(status_code=400, detail='Przepis nie ma żadnych składników')

    base_servings = max(1, int(recipe_data['servings'] or 1))
    target_servings = float(payload.servings) if payload.servings and payload.servings > 0 else float(base_servings)
    multiplier = target_servings / float(base_servings)

    selected_indices = None
    if payload.ingredient_indices is not None:
        selected_indices = set(payload.ingredient_indices)

    existing_unbought = db.query(models.ShoppingItem).filter(
        models.ShoppingItem.owner_id == current_user.id,
        models.ShoppingItem.bought == False,
    ).all()
    by_key = {}
    for row in existing_unbought:
        key = (decrypt_field(row.name).strip().lower(), (row.unit or 'szt').strip().lower())
        by_key.setdefault(key, row)

    added_count = 0
    updated_count = 0

    for idx, ing in enumerate(ingredients):
        if selected_indices is not None and idx not in selected_indices:
            continue
        name = (ing.get('name') or '').strip()
        if not name:
            continue
        unit = (ing.get('unit') or 'szt').strip() or 'szt'
        category = validate_shopping_category(ing.get('category') or 'other')
        price = max(0.0, float(ing.get('price') or 0.0))
        raw_qty = ing.get('quantity', '')
        parsed_qty = _parse_optional_float(raw_qty)
        scaled_qty_str = ''
        if parsed_qty is not None:
            scaled_qty_str = _format_scaled_quantity(parsed_qty * multiplier)
        elif raw_qty:
            scaled_qty_str = str(raw_qty).strip()

        key = (name.lower(), unit.lower())
        existing_row = by_key.get(key) if payload.merge else None

        if existing_row:
            existing_qty = _parse_optional_float(decrypt_field(existing_row.quantity))
            if existing_qty is not None and parsed_qty is not None:
                new_qty = existing_qty + (parsed_qty * multiplier)
                existing_row.quantity = encrypt_field(_format_scaled_quantity(new_qty))
            elif scaled_qty_str and not decrypt_field(existing_row.quantity).strip():
                existing_row.quantity = encrypt_field(scaled_qty_str)
            if price > 0 and (existing_row.price or 0) <= 0:
                existing_row.price = price
            updated_count += 1
        else:
            enc = lm.encrypt_shopping_fields(name, scaled_qty_str)
            new_row = models.ShoppingItem(
                owner_id=current_user.id,
                name=enc['name'],
                quantity=enc['quantity'],
                unit=unit,
                category=category,
                bought=False,
                price=price,
            )
            db.add(new_row)
            db.flush()
            by_key[key] = new_row
            added_count += 1

        if not _find_default_article_by_name(db, current_user, name):
            enc_def = lm.encrypt_shopping_fields(name, '')
            db.add(models.DefaultArticle(
                owner_id=current_user.id,
                name=enc_def['name'],
                quantity=enc_def['quantity'],
                unit=unit,
                category=category,
                default_price=price,
            ))

    db.commit()

    all_items = db.query(models.ShoppingItem).filter(
        models.ShoppingItem.owner_id == current_user.id
    ).order_by(
        models.ShoppingItem.bought,
        models.ShoppingItem.id.desc()
    ).all()
    return {
        'added_count': added_count,
        'updated_count': updated_count,
        'items': [lm.shopping_to_dict(i) for i in all_items],
    }


# ===== NOTATKI ŻYCIOWE / WAŻNE INFORMACJE =====

NOTE_CATEGORIES = {'dom', 'ubrania', 'auto', 'sprzet', 'zdrowie', 'finanse', 'dokumenty', 'inne'}


def _validate_note_category(category: Optional[str]) -> str:
    clean = (category or 'inne').strip().lower()
    return clean if clean in NOTE_CATEGORIES else 'inne'


def _normalize_tags(raw: Optional[str]) -> str:
    if not raw:
        return ''
    parts = []
    seen = set()
    for token in str(raw).split(','):
        cleaned = token.strip()
        if cleaned and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            parts.append(cleaned)
    return ', '.join(parts)


def _serialize_note(note: models.LifeNote) -> dict:
    return {
        'id': note.id,
        'title': note.title,
        'category': note.category or 'inne',
        'content': note.content or '',
        'tags': note.tags or '',
        'pinned': bool(note.pinned),
        'created_at': note.created_at.isoformat() if note.created_at else None,
        'updated_at': note.updated_at.isoformat() if note.updated_at else None,
    }


@app.get('/notes')
def list_notes(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.query(models.LifeNote).filter(
        models.LifeNote.owner_id == current_user.id
    ).order_by(
        models.LifeNote.pinned.desc(),
        models.LifeNote.updated_at.desc(),
        models.LifeNote.id.desc(),
    ).all()
    return [_serialize_note(n) for n in rows]


@app.post('/notes')
def create_note(data: NoteCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    title = (data.title or '').strip()
    if not title:
        raise HTTPException(status_code=400, detail='Tytuł notatki jest wymagany')
    row = models.LifeNote(
        owner_id=current_user.id,
        title=title,
        category=_validate_note_category(data.category),
        content=(data.content or '').strip(),
        tags=_normalize_tags(data.tags),
        pinned=bool(data.pinned),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_note(row)


@app.patch('/notes/{note_id}')
def update_note(note_id: int, data: NoteUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(models.LifeNote).filter(
        models.LifeNote.id == note_id,
        models.LifeNote.owner_id == current_user.id,
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail='Nie znaleziono notatki')
    if data.title is not None:
        title = data.title.strip()
        if not title:
            raise HTTPException(status_code=400, detail='Tytuł notatki nie może być pusty')
        row.title = title
    if data.category is not None:
        row.category = _validate_note_category(data.category)
    if data.content is not None:
        row.content = data.content.strip()
    if data.tags is not None:
        row.tags = _normalize_tags(data.tags)
    if data.pinned is not None:
        row.pinned = bool(data.pinned)
    row.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(row)
    return _serialize_note(row)


@app.delete('/notes/{note_id}')
def delete_note(note_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(models.LifeNote).filter(
        models.LifeNote.id == note_id,
        models.LifeNote.owner_id == current_user.id,
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail='Nie znaleziono notatki')
    db.delete(row)
    db.commit()
    return {'message': 'Usunięto notatkę'}


# ===== USTAWIENIA =====

@app.get('/settings/default-category')
def get_default_category(current_user: models.User = Depends(get_current_user)):
    return {'category': current_user.default_category or 'other'}


@app.post('/settings/default-category')
def update_default_category(data: DefaultCategoryUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    current_user.default_category = data.category
    db.commit()
    return {'category': current_user.default_category}


@app.get('/settings/default-hourly-rate')
def get_default_hourly_rate(current_user: models.User = Depends(get_current_user)):
    return {'rate': current_user.default_hourly_rate}


@app.post('/settings/default-hourly-rate')
def update_default_hourly_rate(data: DefaultHourlyRateUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    if data.rate <= 0:
        raise HTTPException(status_code=400, detail='Stawka musi być większa od 0')
    current_user.default_hourly_rate = data.rate
    db.commit()
    return {'rate': current_user.default_hourly_rate}


# ===== BACKUP LOKALNEJ BAZY SQLITE =====

@app.get('/local/backup')
def download_local_sqlite_backup():
    if not DB_PATH.exists():
        raise HTTPException(status_code=404, detail='Plik bazy danych jeszcze nie istnieje')
    # Bezpieczna kopia spójna SQLite (działa poprawnie również przy trybie WAL)
    tmp_dir = Path(tempfile.mkdtemp(prefix='questdo-backup-'))
    backup_file = tmp_dir / f'questdo-local-{date.today().isoformat()}.db'
    src_conn = sqlite3.connect(str(DB_PATH))
    dst_conn = sqlite3.connect(str(backup_file))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()
    return FileResponse(
        str(backup_file),
        media_type='application/x-sqlite3',
        filename=backup_file.name,
    )


@app.get('/health')
async def health_check():
    return {'status': 'ok', 'mode': 'local-offline', 'database': str(DB_PATH)}


@app.get('/api/health')
async def api_health_check():
    return {'status': 'ok', 'mode': 'local-offline', 'database': str(DB_PATH)}


# ===== SERWOWANIE ZBUDOWANEGO FRONTENDU (frontend/dist) =====

if FRONTEND_DIST_DIR.is_dir():
    assets_dir = FRONTEND_DIST_DIR / 'assets'
    if assets_dir.is_dir():
        app.mount('/assets', StaticFiles(directory=str(assets_dir)), name='assets')

    @app.get('/{full_path:path}')
    def serve_frontend(full_path: str):
        if full_path:
            candidate = (FRONTEND_DIST_DIR / full_path).resolve()
            if str(candidate).startswith(str(FRONTEND_DIST_DIR.resolve())) and candidate.is_file():
                return FileResponse(str(candidate))
        index_file = FRONTEND_DIST_DIR / 'index.html'
        if index_file.is_file():
            return FileResponse(str(index_file))
        raise HTTPException(status_code=404, detail='Frontend build not found')


if __name__ == '__main__':
    import uvicorn
    port = int(os.environ.get('PORT', 8000))
    host = os.environ.get('HOST', '127.0.0.1')
    uvicorn.run(app, host=host, port=port)
