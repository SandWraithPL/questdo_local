from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Date, Float, Text, UniqueConstraint
from sqlalchemy.orm import relationship
from database import Base
from datetime import datetime, date


# Lokalny profil użytkownika (single-user offline)
class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, unique=True, index=True)
    hashed_password = Column(String, default="")
    exp = Column(Integer, default=0)
    streak = Column(Integer, default=0)
    last_streak_date = Column(Date, nullable=True)
    progress_reset_at = Column(DateTime, nullable=True)
    exp_at_progress_reset = Column(Integer, default=0)
    last_active_at = Column(DateTime, nullable=True)
    default_category = Column(String, default="other")
    default_hourly_rate = Column(Float, nullable=True)
    tasks = relationship("Task", back_populates="owner")
    achievements = relationship("UserAchievement", back_populates="user")


class Task(Base):
    __tablename__ = "tasks"
    id = Column(Integer, primary_key=True, index=True)
    title = Column(String)
    description = Column(String, default="")
    difficulty = Column(String, default="easy")
    category = Column(String, default="Inne")
    due_date = Column(Date, default=date.today)
    important = Column(Boolean, default=False)
    reminder_offset_days = Column(Integer, nullable=True)
    completed = Column(Boolean, default=False)
    exp_awarded = Column(Boolean, default=False)
    exp_awarded_amount = Column(Integer, default=0)
    exp_timing = Column(String, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    delayed_rewards_claimed = Column(Boolean, default=False)
    delayed_rewards_forfeited = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    owner_id = Column(Integer, ForeignKey("users.id"))
    owner = relationship("User", back_populates="tasks")
    task_type = Column(String, default="quest")
    event_category = Column(String, nullable=True)
    recurring_pattern = Column(String, nullable=True)
    recurring_end_date = Column(Date, nullable=True)


class Achievement(Base):
    __tablename__ = "achievements"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True)
    title = Column(String, nullable=True)
    description = Column(String)
    icon = Column(String, default="🏆")
    requirement_type = Column(String)
    requirement_value = Column(Integer)


class UserAchievement(Base):
    __tablename__ = "user_achievements"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    achievement_id = Column(Integer, ForeignKey("achievements.id"))
    unlocked_at = Column(DateTime, default=datetime.utcnow)
    user = relationship("User", back_populates="achievements")
    achievement = relationship("Achievement")


class DailyQuestAssignment(Base):
    __tablename__ = "daily_quest_assignments"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), index=True)
    quest_date = Column(Date, index=True)
    quest_ids = Column(String)
    bonus_claimed = Column(Boolean, default=False)


class RareDrop(Base):
    __tablename__ = "rare_drops"
    id = Column(Integer, primary_key=True, index=True)
    slug = Column(String, unique=True, index=True)
    name = Column(String)
    description = Column(String)
    icon = Column(String)
    rarity = Column(String)
    drop_chance_percent = Column(Integer, default=5)


class PlayerRareDrop(Base):
    __tablename__ = "player_rare_drops"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), index=True)
    rare_drop_id = Column(Integer, ForeignKey("rare_drops.id"))
    source_task_id = Column(Integer, ForeignKey("tasks.id"), nullable=True, index=True)
    obtained_date = Column(Date, index=True)
    obtained_at = Column(DateTime, default=datetime.utcnow)
    user = relationship("User")
    rare_drop = relationship("RareDrop")


class ExclusiveAchievement(Base):
    __tablename__ = "exclusive_achievements"
    id = Column(Integer, primary_key=True, index=True)
    slug = Column(String, unique=True, index=True)
    title = Column(String)
    description = Column(String)
    icon = Column(String, default="⭐")
    requirement_type = Column(String)


class PlayerExclusiveAchievement(Base):
    __tablename__ = "player_exclusive_achievements"
    __table_args__ = (UniqueConstraint("user_id", "exclusive_achievement_id", name="uq_user_exclusive_achievement"),)
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), index=True)
    exclusive_achievement_id = Column(Integer, ForeignKey("exclusive_achievements.id"))
    unlocked_at = Column(DateTime, default=datetime.utcnow)
    user = relationship("User")
    exclusive_achievement = relationship("ExclusiveAchievement")


class PlayerBadge(Base):
    __tablename__ = "player_badges"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), index=True)
    badge_type = Column(String)
    badge_tier = Column(Integer, default=1)
    acquired_at = Column(DateTime, default=datetime.utcnow)
    user = relationship("User")


class PlayerHistory(Base):
    __tablename__ = "player_history"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), index=True)
    event_type = Column(String, index=True)
    event_key = Column(String, unique=True, index=True)
    message = Column(String)
    occurred_at = Column(DateTime, default=datetime.utcnow, index=True)
    user = relationship("User")


class ScheduleEntry(Base):
    __tablename__ = "schedule_entries"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), index=True)
    title = Column(String)
    location = Column(String, default="")
    lecturer = Column(String, default="")
    day_of_week = Column(Integer, nullable=True)
    entry_date = Column(Date, nullable=True)
    is_recurring = Column(Boolean, default=True)
    start_time = Column(String)
    end_time = Column(String)
    created_at = Column(DateTime, default=datetime.utcnow)
    completed = Column(Boolean, default=False)
    start_date = Column(Date, nullable=True)
    end_date = Column(Date, nullable=True)
    owner = relationship("User")


class ShoppingItem(Base):
    __tablename__ = "shopping_items"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), index=True)
    name = Column(String)
    quantity = Column(String, default="")
    unit = Column(String, default="szt")
    category = Column(String, default="other")
    bought = Column(Boolean, default=False)
    exp_awarded = Column(Boolean, default=False)
    price = Column(Float, default=0.0)
    created_at = Column(DateTime, default=datetime.utcnow)
    owner = relationship("User")


class ShoppingHistory(Base):
    __tablename__ = "shopping_history"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), index=True)
    items_json = Column(String)
    total_items = Column(Integer, default=0)
    completed_at = Column(DateTime, default=datetime.utcnow)
    total_spent = Column(Float, default=0.0)
    notes = Column(String, default="")
    is_template = Column(Boolean, default=False)
    owner = relationship("User")


class HourlyRate(Base):
    __tablename__ = "hourly_rates"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), index=True)
    rate = Column(Float)
    label = Column(String, default="")
    created_at = Column(DateTime, default=datetime.utcnow)
    owner = relationship("User")


class WorkEntry(Base):
    __tablename__ = "work_entries"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), index=True)
    work_date = Column(Date, index=True)
    start_time = Column(String)
    end_time = Column(String)
    hourly_rate = Column(String)
    notes = Column(String, default="")
    tax_enabled = Column(Boolean, default=False)
    tax_percent = Column(Float, default=0.0)
    completed = Column(Boolean, default=False)
    exp_awarded = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    is_recurring = Column(Boolean, default=False)
    day_of_week = Column(Integer, nullable=True)
    end_date = Column(Date, nullable=True)
    unpaid_break_minutes = Column(Integer, default=0)
    owner = relationship("User")


class DefaultArticle(Base):
    __tablename__ = "default_articles"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), index=True)
    name = Column(String)
    quantity = Column(String, default="")
    unit = Column(String, default="szt")
    category = Column(String, default="other")
    default_price = Column(Float, default=0.0)
    created_at = Column(DateTime, default=datetime.utcnow)
    owner = relationship("User")


class RecurringEvent(Base):
    __tablename__ = "recurring_events"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), index=True)
    title = Column(String)
    category = Column(String, default="birthday")
    month = Column(Integer, nullable=True)
    day = Column(Integer, nullable=True)
    interval_type = Column(String, nullable=True)
    interval_value = Column(Integer, nullable=True)
    start_date = Column(Date, nullable=True)
    end_date = Column(Date, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class FreeDay(Base):
    __tablename__ = "free_days"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), index=True)
    date = Column(Date, index=True)
    day_type = Column(String, default="holiday")
    hours = Column(String, nullable=True)
    notes = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    owner = relationship("User")


class Recipe(Base):
    __tablename__ = "recipes"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), index=True)
    title = Column(String, nullable=False)
    description = Column(String, default="")
    servings = Column(Integer, default=1)
    prep_time = Column(Integer, nullable=True)
    instructions = Column(Text, default="")
    ingredients_json = Column(Text, default="[]")
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    owner = relationship("User")


class LifeNote(Base):
    __tablename__ = "life_notes"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), index=True)
    title = Column(String, nullable=False)
    category = Column(String, default="inne")
    content = Column(Text, default="")
    tags = Column(String, default="")
    pinned = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    owner = relationship("User")
