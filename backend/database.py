import os
from pathlib import Path
from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker

# Ścieżka do lokalnego pliku bazy SQLite (obok tego pliku)
DB_PATH = Path(os.getenv("QUESTDO_DB_PATH", Path(__file__).resolve().parent / "questdo_local.db"))
DATABASE_URL = f"sqlite:///{DB_PATH}"

# check_same_thread=False jest wymagane przez FastAPI (wątki obsługują żądania)
engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False},
)


# Włączamy integralność kluczy obcych i tryb WAL dla SQLite
@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.close()


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    """Tworzy sesję SQLite i automatycznie ją zamyka po zakończeniu żądania."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
