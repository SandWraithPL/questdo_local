# ⚔️ QuestDo Local — lokalna wersja offline

**💻 Tryb działania:** wyłącznie lokalnie (`http://127.0.0.1:8000`, bez internetu, konta i chmury)

**QuestDo Local** to jednoosobowa, lokalna wersja offline aplikacji [QuestDo](https://github.com/SandWraithPL/questdo) — gamifikowanej listy zadań w stylu RPG. Ukończaj questy, zdobywaj EXP, odblokowuj osiągnięcia i zarządzaj codziennymi sprawami, przechowując wszystkie dane wyłącznie w lokalnym pliku bazy SQLite.

## ✨ Funkcje

### 📅 Kalendarz zadań
- Widoki: dzień, tydzień, miesiąc
- Przeciąganie zadań między dniami
- Podgląd postępu na każdy dzień
- Zadania cykliczne
- Dni wolne i automatyczne generowanie świąt dla wybranego roku

### 🎮 System gamifikacji
- **EXP** — za każde ukończone zadanie (+50% za wcześniejsze ukończenie, −50% za spóźnienie)
- **Poziomy** — 20 poziomów z unikalnymi tytułami (od *Kadet* do *Legenda*)
- **Osiągnięcia** — 36 standardowych osiągnięć do odblokowania
- **Daily questy** — 3 losowe wyzwania każdego dnia z puli 79, bonus +35 EXP za ukończenie wszystkich
- **Rare Drops** — 13 przedmiotów do zebrania (Common, Rare, Epic, Legendary)
- **Exclusive Achievements** — 14 specjalnych osiągnięć (np. *Dzień Mocy*, *Poranny Sprint*, *Wieczorna Zmiana*, osiągnięcia kolekcjonerskie)

### 📚 Plan zajęć
- Dodawanie zajęć (nazwa, prowadzący, dzień, godzina, sala, typ)
- Widoki: dzień, tydzień, miesiąc
- Eksport/Import planu
- Automatyczne oznaczanie zakończonych zajęć w tle

### 🛒 Lista zakupów
- Indywidualna lista zakupów
- Historia zakupów z możliwością ponownego wczytania i eksportu
- Domyślne artykuły z eksportem/importem

### 💰 Zarobki
- Śledzenie czasu pracy
- Stawki godzinowe (z domyślną stawką w ustawieniach)
- Podatki
- Automatyczne oznaczanie zakończonych zmian w tle

### 👤 Lokalny profil i ustawienia
- Działa od razu dla jednego użytkownika (domyślna nazwa profilu: `Gracz`)
- Zmiana nazwy profilu lokalnego bez logowania
- Reset postępu (EXP, seria, osiągnięcia, znajdźki, historia) bez usuwania zadań, planu i zakupów
- Obsługa języka polskiego i angielskiego (`PL` / `EN`)

### 🔒 Prywatność i dane lokalne
- Wszystkie dane zapisywane są lokalnie w pliku SQLite (`backend/questdo_local.db`, z włączonymi `PRAGMA foreign_keys=ON` oraz `PRAGMA journal_mode=WAL`)
- Brak zewnętrznych serwerów, kont, logowania, JWT i szyfrowania Fernet (brak konieczności posiadania biblioteki `cryptography` i kluczy)
- Serwer domyślnie nasłuchuje wyłącznie na `127.0.0.1`
- Service Worker (`frontend/public/sw.js`) nie buforuje aplikacji i automatycznie usuwa ewentualne stare rejestracje SW

### 💾 Kopie bazy danych
- W dowolnym momencie można pobrać spójną kopię bazy SQLite (kompatybilną z trybem WAL) bezpośrednio z poziomu aplikacji lub przez endpoint `GET /local/backup`
- Kopia zapisywana jest jako plik `questdo-local-YYYY-MM-DD.db`

### ℹ️ Różnice względem wersji oryginalnej (chmurowej)
Ta wersja została uproszczona do działania lokalnego i **nie zawiera**: wdrożenia na Render.com, PostgreSQL, Dockera, GitHub Actions, rejestracji/logowania (bcrypt/JWT), szyfrowania Fernet, HTTPS, rankingów online, modułu rodzin (wspólnych list zakupów), WebSocketów ani powiadomień push.

## 🛠️ Technologie

| Warstwa | Technologia |
|---------|-------------|
| Backend | Python 3 + FastAPI + Uvicorn |
| Baza danych | SQLite (lokalny plik, tryb WAL) |
| ORM | SQLAlchemy 2.0 |
| Frontend | React 19 + Vite 8 |
| Klient i stan | Axios, TanStack React Query, React Router, Dexie |
| Uruchamianie | Skrypty Bash (`setup_questdo.sh`, `start_questdo.sh`) + skrót `.desktop` |

## 🚀 Uruchomienie lokalne

### Wymagania
- Python 3 (z obsługą `venv` i `pip`)
- Node.js i `npm`
- Git
- `curl` (do sprawdzania gotowości serwera w `start_questdo.sh`)
- `xdg-open` (opcjonalnie, do automatycznego otwarcia przeglądarki na Linuksie)

### Instalacja i uruchomienie

```bash
git clone https://github.com/SandWraithPL/questdo_local.git
cd questdo_local
./setup_questdo.sh
./start_questdo.sh
```

Co robią skrypty:
- `setup_questdo.sh` — tworzy środowisko `.venv`, instaluje zależności z `backend/requirements.txt` (`fastapi`, `uvicorn`, `sqlalchemy`), a następnie wykonuje `npm install` i `npm run build` w katalogu `frontend/`.
- `start_questdo.sh` — uruchamia lokalny serwer FastAPI (który serwuje API oraz zbudowany frontend z `frontend/dist`) pod adresem `http://127.0.0.1:8000` i otwiera przeglądarkę. Jeśli `.venv` lub `frontend/dist` nie istnieją, skrypt automatycznie je przygotuje.

Aby zatrzymać serwer, naciśnij `Ctrl+C`.

### Przydatne opcje i zmienne środowiskowe

- Uruchomienie bez automatycznego otwierania przeglądarki:
  ```bash
  ./start_questdo.sh --no-browser
  ```
- Zmiana portu lub hosta:
  ```bash
  PORT=8080 HOST=127.0.0.1 ./start_questdo.sh
  ```
- Własna ścieżka do pliku bazy SQLite (domyślnie `backend/questdo_local.db`):
  ```bash
  QUESTDO_DB_PATH=/ścieżka/do/mojej_bazy.db ./start_questdo.sh
  ```
- Domyślna nazwa profilu przy pierwszym utworzeniu bazy (domyślnie `Gracz`):
  ```bash
  QUESTDO_LOCAL_USER="TwojaNazwa" ./start_questdo.sh
  ```

### Skrót na pulpicie (Linux)
W repozytorium znajduje się plik `QuestDo Lokalnie.desktop`. Jeśli przeniesiesz katalog projektu w inne miejsce, zaktualizuj w nim ścieżki `Exec`, `Path` i `Icon`.

### Tryb deweloperski (opcjonalnie)
Jeśli chcesz rozwijać frontend z hot-reloadem:

```bash
# Terminal 1 — backend
HOST=127.0.0.1 PORT=8000 .venv/bin/python backend/main.py

# Terminal 2 — frontend (http://127.0.0.1:5173)
cd frontend && npm run dev
```

## 🔌 Wybrane endpointy lokalne

| Endpoint | Opis |
|----------|------|
| `GET /health` / `GET /api/health` | Status serwera (`mode: local-offline`) i ścieżka bazy |
| `GET /local/backup` | Pobranie spójnej kopii bazy SQLite (`.db`) |
| `POST /local/profile` | Zmiana nazwy lokalnego profilu |
| `POST /local/reset-progress` | Reset postępu gamifikacji |
