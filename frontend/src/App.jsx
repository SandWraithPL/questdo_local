// Importy React - hooki do zarządzania stanem, efektami, memoizacją i referencjami
import { useState, useEffect, useMemo, useRef } from "react";
// Axios do wykonywania zapytań HTTP do backendu
import axios from "axios";
// Główny plik stylów aplikacji
import "./index.css";
// System i18n
import { useLanguage, t as globalT } from "./i18n.jsx";
import { translateHolidayName } from "./i18nHelpers";

// Importy komponentów - każdy odpowiada za jedną sekcję aplikacji
import DatePicker from "./DatePicker"; // Komponent wyboru daty
import AppTabs, {
  TABS,
  readMainTab,
  readSidebarCollapsed,
  writeSidebarCollapsed,
} from "./AppTabs"; // Zwijana nawigacja boczna między zakładkami
import ShoppingPanel from "./ShoppingPanel"; // Lista zakupów
import RecipesPanel from "./RecipesPanel"; // Przepisy kulinarne połączone z zakupami
import NotesPanel from "./NotesPanel"; // Ważne notatki życiowe
import SchedulePanel from "./SchedulePanel"; // Plan zajęć
import EarningsPanel from "./EarningsPanel"; // Zarobki z pracy
import CategoriesPanel from "./CategoriesPanel"; // Ustawienia i kategorie
import RecurringPanel from "./RecurringPanel"; // Cykliczne wydarzenia
import FreeDayManager from "./FreeDayManager"; // Zarządzanie dniami wolnymi
import SharedCalendar from "./SharedCalendar";
import LanguageSwitcher from "./LanguageSwitcher";
import { ChevronDown, ChevronUp, CloseIcon, MenuIcon, EditIcon, TrashIcon, CopyIcon, BellIcon, BellOffIcon, DownloadIcon, UndoIcon, CheckIcon } from "./Icons";

// Importy helpersów - funkcje pomocnicze
import { getRecurringCategoriesForDate, toVirtualRecurringTasks } from "./recurringHelpers";
import { useEditItem } from "./hooks/useEditItem"; // Hook do edycji elementów

// Wersja lokalna: w dev łączymy się z localhost:8000, w buildzie ten sam serwer serwuje API i frontend
const API = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:8000" : "");

// Progi doświadczenia (EXP) potrzebne do osiągnięcia każdego poziomu
// Każdy indeks odpowiada numerowi poziomu (indeks 0 = poziom 1)
const DEFAULT_LEVEL_THRESHOLDS = [
  0, 80, 180, 320, 480, 660, 860, 1080, 1320, 1600, 1900, 2250, 2650, 3100, 3600,
  4150, 4750, 5400, 6100, 7000,
];

// Informacje o poziomach: próg EXP, numer poziomu, tytuł
// Używane do wyświetlania postępu gracza
const DEFAULT_LEVELS_META = [
  { threshold: 0, level: 1, title: "Kadet" },
  { threshold: 80, level: 2, title: "Rekrut" },
  { threshold: 180, level: 3, title: "Zwiadowca" },
  { threshold: 320, level: 4, title: "Żołnierz" },
  { threshold: 480, level: 5, title: "As" },
  { threshold: 660, level: 6, title: "Taktyk" },
  { threshold: 860, level: 7, title: "Rywal" },
  { threshold: 1080, level: 8, title: "Weteran w drodze" },
  { threshold: 1320, level: 9, title: "W treningu" },
  { threshold: 1600, level: 10, title: "Mistrz rytmu" },
  { threshold: 1900, level: 11, title: "Uczeń" },
  { threshold: 2250, level: 12, title: "Rycerz" },
  { threshold: 2650, level: 13, title: "W przebiegu" },
  { threshold: 3100, level: 14, title: "Strażnik" },
  { threshold: 3600, level: 15, title: "W cieniu" },
  { threshold: 4150, level: 16, title: "Architekt" },
  { threshold: 4750, level: 17, title: "Teoretyk" },
  { threshold: 5400, level: 18, title: "Decydent" },
  { threshold: 6100, level: 19, title: "W zasięgu" },
  { threshold: 7000, level: 20, title: "Legenda" },
];

// Klucz do localStorage dla ustawień powiadomień
const NOTIFICATIONS_PREF_KEY = "questdo-notifications-enabled";

// EXP przyznawane za każdy poziom trudności zadania
const EXP_MAP = { easy: 10, medium: 25, hard: 50 };

// Etykiety dla czasu wykonania zadania (wcześnie/na czas/spóźnione)
// Używane do wyświetlania informacji o bonusu/kary za termin
const getExpTimingLabels = () => ({
  early: { text: globalT("earlyBonus"), className: "timing-early" },
  ontime: { text: globalT("onTime"), className: "timing-ontime" },
  late: { text: globalT("latePenalty"), className: "timing-late" },
});

// Skróty dni tygodnia (do kalendarza) - funkcje dla i18n
const getWeekdays = () => [globalT("mon"), globalT("tue"), globalT("wed"), globalT("thu"), globalT("fri"), globalT("sat"), globalT("sun")];
// Pełne nazwy dni tygodnia - funkcje dla i18n
const getWeekdaysLong = () => [globalT("monday"), globalT("tuesday"), globalT("wednesday"), globalT("thursday"), globalT("friday"), globalT("saturday"), globalT("sunday")];

// Opcje dla przypomnienia o zadaniach - ile dni przed terminem
const getReminderOptions = () => [
  { value: "", label: globalT("reminderNone") },
  { value: "0", label: globalT("reminderSameDay") },
  { value: "1", label: globalT("reminderOneDay") },
  { value: "3", label: globalT("reminderThreeDays") },
  { value: "7", label: globalT("reminderOneWeek") },
];

// Klucze do cache'owania poziomów w localStorage
const LEVELS_CACHE_KEY = "questdo-levels-cache";
const LEVELS_CACHE_DURATION = 24 * 60 * 60 * 1000; // 24 godziny

// Pobiera levele z cache'u jeśli są świeże (nie starsze niż 24h)
const getCachedLevels = () => {
  try {
    const cached = localStorage.getItem(LEVELS_CACHE_KEY);
    if (cached) {
      const { data, timestamp } = JSON.parse(cached);
      // Sprawdzamy czy cache nie jest za stary
      if (Date.now() - timestamp < LEVELS_CACHE_DURATION) {
        return data;
      }
    }
  } catch {}
  return null;
};

// Zapisuje levele do cache'u z aktualnym timestampem
const setCachedLevels = (data) => {
  try {
    localStorage.setItem(LEVELS_CACHE_KEY, JSON.stringify({
      data,
      timestamp: Date.now()
    }));
  } catch {}
};

// Oblicza podgląd EXP (ile będzie przyznane) na podstawie trudności i terminu
// Używane do pokazania użytkownikowi ile EXP dostanie przed ukończeniem
function getExpPreview(difficulty, dueDateStr) {
  const base = EXP_MAP[difficulty] || 10;
  const today = toDateStr(new Date());
  // Jeśli termin w przyszłości - dostaniesz 50% bonusu
  if (today < dueDateStr) {
    return { amount: Math.max(1, Math.floor(base * 1.5)), timing: "early", base };
  }
  // Jeśli po terminie - dostaniesz tylko 50% podstawy
  if (today > dueDateStr) {
    return { amount: Math.max(1, Math.floor(base * 0.5)), timing: "late", base };
  }
  // W terminie - pełna nagroda
  return { amount: base, timing: "ontime", base };
}

// Zwraca odpowiedni sufiks do komunikatu o EXP (bonus lub kara)
function expToastSuffix(timing) {
  if (timing === "early") return " 🌟 Wcześnie (+50%)";
  if (timing === "late") return " ⏰ Spóźnione (-50%)";
  return "";
}

// Lista wszystkich kategorii zadań z emotkami - używane w selectach
const CATEGORIES = [
  { value: "Inne", emoji: "📦" },
  { value: "Studia", emoji: "📚" },
  { value: "Nauka", emoji: "📖" },
  { value: "Dom", emoji: "🏠" },
  { value: "Praca", emoji: "💼" },
  { value: "Sport", emoji: "⚽" },
  { value: "Projekt", emoji: "🛠️" },
  { value: "Zakupy", emoji: "🛒" },
  { value: "Zdrowie", emoji: "💊" },
];

// Kategorie dla specjalnych eventów (urodziny, rocznice, święta, przypomnienia)
const EVENT_CATEGORIES = [
  { value: "birthday", emoji: "🎂", label: "Urodziny" },
  { value: "anniversary", emoji: "💍", label: "Rocznica" },
  { value: "holiday", emoji: "🎉", label: "Święto" },
  { value: "reminder", emoji: "🔔", label: "Przypomnienie" },
];

// Opcje powtarzania dla eventów - co rok, miesiąc, tydzień lub brak cyklu
const RECURRING_PATTERNS = [
  { value: "", label: "Brak cyklu" },
  { value: "yearly", label: "Co rok" },
  { value: "monthly", label: "Co miesiąc" },
  { value: "weekly", label: "Co tydzień" },
];

// Konwertuje datę na string w formacie YYYY-MM-DD
// Przyjmuje Date, string lub null
function toDateStr(d) {
  if (!d) return new Date().toISOString().slice(0, 10);
  if (typeof d === "string") return d.slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Znajduje emotkę dla kategorii zadania
function getCategoryEmoji(cat) {
  return CATEGORIES.find((c) => c.value === cat)?.emoji || "📦";
}

// Znajduje emotkę dla kategorii eventu
function getEventCategoryEmoji(cat) {
  return EVENT_CATEGORIES.find((c) => c.value === cat)?.emoji || "📅";
}

// Znajduje etykietę dla kategorii eventu
function getEventCategoryLabel(cat) {
  return EVENT_CATEGORIES.find((c) => c.value === cat)?.label || "Inne";
}

// Znajduje etykietę dla opcji przypomnienia na podstawie wartości
function getReminderLabel(value) {
  const normalized = value === null || value === undefined ? "" : String(value);
  return getReminderOptions().find((o) => o.value === normalized)?.label || globalT("reminder");
}

// Konwertuje wartość z formularza na numer lub null (dla przypomnień)
function parseReminderValue(value) {
  return value === "" ? null : Number(value);
}

// Formatuje datę dla wyświetlenia w historii (DD.MM.YYYY)
function formatHistoryDate(value) {
  if (!value) return "";
  const normalized = String(value).replace(" ", "T");
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}

// Sortuje zadania: najpierw nieukończone, potem po dacie terminu
function sortTasks(tasks) {
  return [...tasks].sort((a, b) => {
    // Najpierw sortujemy po statusie (nieukończone na górze)
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    // Potem po dacie terminu (najbliższe na górze)
    return new Date(a.due_date) - new Date(b.due_date);
  });
}

// Oblicza poziom, tytuł i postęp na podstawie EXP
// Zwraca obiekt z poziomem, tytułem i procentem postępu do następnego poziomu
function getGamificationFromExp(exp, levelsMeta = DEFAULT_LEVELS_META, thresholds = DEFAULT_LEVEL_THRESHOLDS) {
  const meta = levelsMeta?.length ? levelsMeta : DEFAULT_LEVELS_META;
  const thresh = thresholds?.length ? thresholds : DEFAULT_LEVEL_THRESHOLDS;
  let level = meta[0]?.level ?? 1;
  let title = meta[0]?.title ?? "Kadet";
  let currentLevelThreshold = meta[0]?.threshold ?? 0;
  let nextLevelExp = null;
  let nextLevelTitle = null;
  
  // Znajdujemy obecny poziom na podstawie EXP (idziemy od najwyższego)
  for (let i = meta.length - 1; i >= 0; i--) {
    if (exp >= meta[i].threshold) {
      level = meta[i].level;
      title = meta[i].title;
      currentLevelThreshold = meta[i].threshold;
      // Szukamy następnego poziomu
      if (meta[i + 1]) {
        nextLevelExp = meta[i + 1].threshold;
        nextLevelTitle = meta[i + 1].title;
      }
      break;
    }
  }
  
  // Obliczamy postęp do następnego poziomu (w procentach)
  let progress;
  if (!nextLevelExp) {
    progress = 100; // Osiągnięto maksymalny poziom
  } else {
    const expInLevel = exp - currentLevelThreshold;
    const expNeeded = nextLevelExp - currentLevelThreshold;
    progress = Math.min(100, (expInLevel / expNeeded) * 100);
  }
  return { level, title, next_level_exp: nextLevelExp, next_level_title: nextLevelTitle, progress };
}

// Sprawdza czy użytkownik zezwolił na powiadomienia (z localStorage i API)
function readNotificationsPreference() {
  try {
    // Jeśli w localStorage jest zapisane "0" - wyłączone
    if (localStorage.getItem(NOTIFICATIONS_PREF_KEY) === "0") return false;
  } catch {}
  // Domyślnie sprawdzamy czy przeglądarka ma przyznane uprawnienia
  return "Notification" in window && Notification.permission === "granted";
}

// Zapisuje preferencje powiadomień do localStorage
function writeNotificationsPreference(enabled) {
  try {
    localStorage.setItem(NOTIFICATIONS_PREF_KEY, enabled ? "1" : "0");
  } catch {}
}

// Komponent wyświetlający toasty (komunikaty na dole ekranu)
function Toast({ toasts }) {
  return (
    <div className="toast-stack">
      {toasts.map((toast) => (
        <div key={toast.id} className="toast">
          {toast.message}
        </div>
      ))}
    </div>
  );
}

// Komponent ładowania - wyświetla spinner i opcjonalną etykietę
function LoadingSpinner({ label = "Ładowanie…" }) {
  return (
    <div className="loading-state" role="status" aria-live="polite">
      <div className="spinner" aria-hidden="true" />
      {label && <p>{label}</p>}
    </div>
  );
}

// Sprawdza czy można odznaczyć zadanie (czy minęło mniej niż 24h od ukończenia)
function canUncheckTask(task) {
  if (!task.completed || !task.completed_at) return false;
  const completedAt = new Date(task.completed_at);
  const hoursSinceCompletion = (Date.now() - completedAt.getTime()) / (1000 * 60 * 60);
  return hoursSinceCompletion < 24;
}

// Zwraca stan checkboxa zadania (klasy, tytuł, czy zablokowany)
function getTaskCheckState(task) {
  // Zadanie nieukończone
  if (!task.completed) {
    return { className: "", title: "Oznacz jako ukończone", disabled: false, showUncheckBadge: false };
  }
  // Zadanie ukończone - można odznaczyć (mniej niż 24h)
  if (canUncheckTask(task)) {
    return {
      className: "checked uncheckable",
      title: "Można odznaczyć (24h)",
      disabled: false,
      showUncheckBadge: true,
    };
  }
  // Zadanie ukończone - zablokowane (więcej niż 24h)
  return {
    className: "checked locked",
    title: "Nie można odznaczyć (minęło więcej niż 24h)",
    disabled: true,
    showUncheckBadge: false,
  };
}

// Stałe dla przypomnień - godzina 9:00 i okno 24h na wysłanie
const REMINDER_HOUR = 9;
const REMINDER_GRACE_MS = 24 * 60 * 60 * 1000;

// Oblicza kiedy ma być wysłane przypomnienie dla zadania
function getReminderFireTime(task) {
  if (task.reminder_offset_days === null || task.reminder_offset_days === undefined) return null;
  const offset = Number(task.reminder_offset_days);
  if (Number.isNaN(offset)) return null;
  const parts = String(task.due_date).slice(0, 10).split("-").map(Number);
  if (parts.length !== 3) return null;
  const [year, month, day] = parts;
  // Ustawiamy na 9:00 rano w dniu przypomnienia
  const dueAtNine = new Date(year, month - 1, day, REMINDER_HOUR, 0, 0, 0);
  const fireAt = new Date(dueAtNine);
  fireAt.setDate(fireAt.getDate() - offset);
  return fireAt;
}

// Klucz do localStorage dla wysłanych przypomnień (unikamy duplikatów)
function getReminderStorageKey(task) {
  const fireAt = getReminderFireTime(task);
  const fireDay = fireAt ? toDateStr(fireAt) : "unknown";
  return `questdo-reminded-${task.id}-${task.due_date}-${task.reminder_offset_days}-${fireDay}`;
}

// Sprawdza czy jesteśmy w oknie czasowym na wysłanie przypomnienia
function isWithinReminderGracePeriod(fireTimeMs, nowMs = Date.now()) {
  return nowMs >= fireTimeMs && nowMs < fireTimeMs + REMINDER_GRACE_MS;
}

// Buduje treść powiadomienia (dla ważnych zadań dodaje "Ważny quest")
function buildReminderBody(task) {
  return task.important
    ? `Ważny quest: „${task.title}" · termin ${task.due_date}`
    : `Przypomnienie: zadanie „${task.title}" ma termin ${task.due_date}`;
}

// Wysyła przypomnienie dla zadania (zapisuje w localStorage że wysłane)
async function fireTaskReminder(task) {
  const storageKey = getReminderStorageKey(task);
  if (localStorage.getItem(storageKey)) return false;
  localStorage.setItem(storageKey, "1");
  await showAppNotification(buildReminderBody(task), {
    tag: storageKey,
    data: { url: `/?date=${task.due_date}`, taskId: task.id },
  });
  return true;
}

// Przetwarza wszystkie zadania i wysyła pominięte przypomnienia
async function processMissedTaskReminders(tasks) {
  if (!readNotificationsPreference()) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const now = Date.now();
  for (const currentTask of tasks) {
    if (currentTask.completed) continue;
    const fireAt = getReminderFireTime(currentTask);
    if (!fireAt) continue;
    const fireTime = fireAt.getTime();
    if (!isWithinReminderGracePeriod(fireTime, now)) continue;
    await fireTaskReminder(currentTask);
  }
}

// Planuje przypomnienia dla zadań (ustawia setTimeout)
function scheduleTaskReminders(tasks) {
  if (!readNotificationsPreference()) return [];
  const timers = [];
  const now = Date.now();
  tasks.forEach((currentTask) => {
    if (currentTask.completed) return;
    const fireAt = getReminderFireTime(currentTask);
    if (!fireAt) return;
    const fireTime = fireAt.getTime();
    const storageKey = getReminderStorageKey(currentTask);
    if (localStorage.getItem(storageKey)) return;

    // Jeśli czas przypomnienia w przyszłości - ustawiamy timeout
    if (fireTime > now) {
      const delay = fireTime - now;
      if (delay > 0 && delay <= 2147483647) { // max dla setTimeout
        timers.push(setTimeout(() => { fireTaskReminder(currentTask); }, delay));
      }
      return;
    }
    // Jeśli w oknie czasowym - wysyłamy od razu
    if (isWithinReminderGracePeriod(fireTime, now)) {
      fireTaskReminder(currentTask);
    }
  });
  return timers;
}

// Sprawdza czy aplikacja działa w trybie standalone PWA
function isStandalonePwa() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

// Klucze do localStorage dla hintu instalacji PWA
const PWA_HINT_DISMISSED_KEY = "questdo-pwa-hint-dismissed";
const PWA_HINT_COLLAPSED_KEY = "questdo-pwa-hint-collapsed";

// Czyta czy hint PWA został odrzucony na stałe
function readPwaHintDismissed() {
  try {
    return localStorage.getItem(PWA_HINT_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

// Czyta czy hint PWA jest zwinięty
function readPwaHintCollapsed() {
  try {
    return localStorage.getItem(PWA_HINT_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

// Prosi o pozwolenie na powiadomienia (jeśli jeszcze nie ma)
async function ensureNotificationPermission() {
  if (!("Notification" in window)) return "unsupported";
  if (Notification.permission === "default") return Notification.requestPermission();
  return Notification.permission;
}

// Wyświetla powiadomienie (przez Service Worker lub standardowe Notification)
async function showAppNotification(body, options = {}) {
  if (!readNotificationsPreference()) return false;
  if (!("Notification" in window) || Notification.permission !== "granted") return false;
  const notificationOptions = {
    body,
    icon: NOTIFICATION_ICON,
    badge: NOTIFICATION_ICON,
    tag: options.tag,
    data: options.data || { url: "/" },
  };
  // Próbujemy przez Service Worker (działa w tle)
  if ("serviceWorker" in navigator) {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg?.showNotification) {
      await reg.showNotification(NOTIFICATION_TITLE, notificationOptions);
      return true;
    }
  }
  // Fallback - standardowe powiadomienie
  new Notification(NOTIFICATION_TITLE, notificationOptions);
  return true;
}

// Przeładowuje stronę dla nowego Service Worker
function reloadForNewServiceWorker() {
  if (sessionStorage.getItem("questdo-sw-reloading") === "1") return;
  sessionStorage.setItem("questdo-sw-reloading", "1");
  window.location.reload();
}

// Rejestruje Service Worker i nasłuchuje na aktualizacje
async function registerServiceWorkerForUpdates() {
  if (!("serviceWorker" in navigator)) return undefined;

  let refreshing = false;
  // Gdy controller się zmienia - przeładowujemy
  const onControllerChange = () => {
    if (refreshing) return;
    refreshing = true;
    reloadForNewServiceWorker();
  };
  // Na wiadomość od SW - przeładowujemy
  const onMessage = (event) => {
    if (event.data?.type === "QUESTDO_SW_ACTIVATED" && navigator.serviceWorker.controller) {
      reloadForNewServiceWorker();
    }
  };

  navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
  navigator.serviceWorker.addEventListener("message", onMessage);

  // Rejestrujemy SW z wersją (pomija cache przy aktualizacji)
  const registration = await navigator.serviceWorker.register("/sw.js?v=questdo-v8", { updateViaCache: "none" });
  sessionStorage.removeItem("questdo-sw-reloading");

  // Aktywuje czekającego workera
  const activateWaitingWorker = () => {
    if (registration.waiting && navigator.serviceWorker.controller) {
      registration.waiting.postMessage({ type: "QUESTDO_SKIP_WAITING" });
    }
  };

  // Gdy znajdzie aktualizację - aktywujemy
  registration.addEventListener("updatefound", () => {
    const worker = registration.installing;
    if (!worker) return;
    worker.addEventListener("statechange", () => {
      if (worker.state === "installed" && navigator.serviceWorker.controller) {
        worker.postMessage({ type: "QUESTDO_SKIP_WAITING" });
      }
    });
  });

  activateWaitingWorker();
  registration.update().catch(() => {});

  // Co 5 minut sprawdzamy aktualizacje
  const interval = window.setInterval(() => {
    registration.update().catch(() => {});
  }, 5 * 60 * 1000);

  // Gdy strona wraca na pierwszy plan - sprawdzamy aktualizacje
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      registration.update().catch(() => {});
    }
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  // Czyszczenie przy odmontowaniu
  return () => {
    window.clearInterval(interval);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    navigator.serviceWorker.removeEventListener("message", onMessage);
  };
}

// Wersja lokalna: pomijamy ekran logowania (jeden lokalny profil w bazie SQLite)

// Klucze do localStorage dla zwijania kalendarza i wyzwań
const CALENDAR_COLLAPSED_KEY = "questdo-calendar-collapsed";
const CHALLENGES_COLLAPSED_KEY = "questdo-challenges-collapsed";
const NOTIFICATION_ICON = "/notification-icon.svg";
const NOTIFICATION_TITLE = "QuestDo";

// Czyta preferencję zwinięcia wyzwań z localStorage
function readChallengesCollapsedPreference() {
  try {
    const saved = localStorage.getItem(CHALLENGES_COLLAPSED_KEY);
    if (saved !== null) return saved === "true";
  } catch {}
  return false;
}

// Czyta preferencję zwinięcia kalendarza z localStorage (domyślnie zwinięty)
function readCalendarCollapsedPreference() {
  try {
    const saved = localStorage.getItem(CALENDAR_COLLAPSED_KEY);
    if (saved !== null) return saved === "true";
  } catch {}
  return true;
}

// Komponent Kalendarza - wyświetla zadania w widoku miesiąca, tygodnia lub dnia
function Calendar({ tasks, recurringEvents = [], selectedDate, onDateSelect, onTaskToggle, onTaskDelete, freeDays = [], onFreeDayChange, headers }) {
  const { t } = useLanguage();
  const selectedStr = selectedDate instanceof Date ? selectedDate.toISOString().slice(0, 10) : String(selectedDate).slice(0, 10);
  const freeDayManager = onFreeDayChange ? (
    <FreeDayManager
      freeDays={freeDays}
      setFreeDays={onFreeDayChange}
      selectedDate={selectedDate}
      api={API}
      headers={headers}
      onToast={() => {}}
      enqueueRequest={null}
    />
  ) : null;

  return (
    <SharedCalendar
      items={tasks}
      selectedDate={selectedDate}
      onDateSelect={onDateSelect}
      matchItemToDate={(item, dateStr) => item.due_date === dateStr}
      getItemLabel={(item) => item.title}
      isItemCompleted={(item) => !!item.completed}
      renderItemMeta={(item) => (
        <div className="task-meta">
          {item.task_type === "event" && <span className="badge event-type">{getEventCategoryLabel(item.event_category)}</span>}
          {item.task_type !== "event" && <span className={`badge ${item.difficulty}`}>{item.difficulty === "easy" ? t("difficultyEasy") : item.difficulty === "medium" ? t("difficultyMedium") : t("difficultyHard")}</span>}
          {item.task_type !== "event" && <span className="badge category">{getCategoryEmoji(item.category)} {item.category}</span>}
          {item.task_type === "event" && item.recurring_pattern && <span className="badge recurring">{item.recurring_pattern === "yearly" ? t("everyYear") : item.recurring_pattern === "monthly" ? t("everyMonth") : t("everyWeek")}</span>}
          {item.reminder_offset_days !== null && item.reminder_offset_days !== undefined && <span className="badge reminder">{getReminderLabel(item.reminder_offset_days)}</span>}
        </div>
      )}
      onItemToggle={onTaskToggle}
      onItemDelete={onTaskDelete}
      sectionTitle={t("calendarTitle")}
      emptyLabel={t("noTasksForDay")}
      itemNoun={t("tasksNoun")}
      freeDays={freeDays}
      recurringEvents={recurringEvents}
      freeDayManager={freeDayManager}
    />
  );
}

// Komponent podsumowania gracza - avatar, poziom, EXP, seria
function PlayerSummary({ user, progress }) {
  const { t } = useLanguage();

  return (
    <div className="profile-card profile-card--top">
      <div className="avatar">{user.username[0].toUpperCase()}</div>
      <div className="profile-info">
        <h2>{t("level")} {user.level}</h2>
        <div className="title">{user.title}</div>
        <div className="exp-bar-bg"><div className="exp-bar" style={{ width: `${progress}%` }} /></div>
        <div className="exp-text">{user.exp} {t("exp")}</div>
        {user.next_level_title && <div className="level-next-hint">{t("toNextLevel")} &quot;{user.next_level_title}&quot;: {user.next_level_exp} {t("exp")}</div>}
        {user.exp_tip && <p className="exp-tip">{user.exp_tip}</p>}
      </div>
      <div className="streak">
        <div className="flame">🔥</div>
        <div className="count">{user.streak}</div>
        <div className="label">{t("streakDays")}</div>
      </div>
    </div>
  );
}

// Komponent wyzwań dziennych - pokazuje postęp w 3 wyzwaniach
function ChallengesBar({ challenges }) {
  const { t } = useLanguage();
  const [collapsed, setCollapsed] = useState(readChallengesCollapsedPreference);
  if (!challenges?.goals?.length) return null;
  const bonusExp = challenges.triple_bonus_exp || 35;
  const completedGoals = challenges.goals.filter((g) => g.done || g.current >= g.target).length;

  // Generuje opis wyzwania jeśli nie ma go w danych
  const getChallengeDescription = (goal) => {
    if (goal.description) return goal.description;
    const label = goal.label;
    const target = goal.target;
    const descMap = {
      "Średnie tempo": `Ukończ ${target} zadanie o średniej trudności`,
      "Nocny patrol": `Ukończ ${target} zadania dziś`,
      "Pozostałe sprawy": `Ukończ zadanie z kategorii "Inne"`,
      "Jeden krok": `Ukończ ${target} zadanie dziś`,
      "Podwójny wysiłek": `Ukończ ${target} zadania dziś`,
      "Trzy przed zmierzchem": `Ukończ ${target} zadania dziś`,
      "Łatwa para": `Ukończ ${target} łatwe zadania`,
      "Pojedynek z trudnym": `Ukończ ${target} trudne zadanie`,
      "Nauka w bibliotece": `Ukończ zadanie z kategorii "Studia"`,
      "Domowe porządki": `Ukończ zadanie z kategorii "Dom"`,
      "Wszystko dziś": `Ukończ wszystkie zadania na dziś`,
    };
    return descMap[label] || `Ukończ ${target} ${target === 1 ? 'zadanie' : 'zadania'}`;
  };

  // Przełącza zwinięcie wyzwań
  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(CHALLENGES_COLLAPSED_KEY, String(next));
      } catch {}
      return next;
    });
  };

  return (
    <section className={`challenges-section ${collapsed ? "challenges-section--collapsed" : "challenges-section--expanded"}`}>
      <button
        type="button"
        className="challenges-section-toggle"
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        aria-controls="questdo-challenges-body"
      >
        <span className="challenges-section-title">{t("dailyChallenges")}</span>
        <span className="challenges-section-meta">{completedGoals}/{challenges.goals.length} {t("completedShort")}</span>
        <span className="challenges-section-chevron" aria-hidden="true">{collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}</span>
      </button>
      {!collapsed && (
        <div id="questdo-challenges-body" className="challenges-bar">
          {challenges.bonus_claimed ? (
            <p className="challenges-bonus-done">✨ Bonus +{bonusExp} EXP odebrany!</p>
          ) : (
            <p className="challenges-hint">Ukończ wszystkie 3 → +{bonusExp} EXP bonus</p>
          )}
          <div className="challenges-list">
            {challenges.goals.map((g) => {
              const pct = g.target > 0 ? Math.min(100, Math.round((g.current / g.target) * 100)) : 0;
              const done = g.done || g.current >= g.target;
              return (
                <div key={g.id} className={`challenge-item ${done ? "done completed" : ""}`}>
                  <div className="challenge-row-top">
                    <span className="challenge-icon">{done ? <CheckIcon size={14} /> : g.icon}</span>
                    <span className="challenge-label">{g.label}</span>
                    <div className="challenge-progress-small"><div className="challenge-fill-small" style={{ width: `${pct}%` }} /></div>
                    <span className="challenge-count-small">{g.current}/{g.target}</span>
                  </div>
                  <div className="challenge-description">{getChallengeDescription(g)}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

// Komponent panelu zadań dla wybranego dnia
function DayTasksPanel({ selectedDate, tasks, recurringEvents = [], onToggle, onDelete, onSave, onToast, onUncheck, loadingTaskIds, deletingTaskIds, api, headers, onRefresh, freeDays = [] }) {
  const { t, language } = useLanguage();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [copyModal, setCopyModal] = useState(null);

  // Zapisuje edytowane zadanie
  const saveItem = async (id, form) => {
    if (!form.title?.trim()) { onToast(t("titleRequired")); return; }
    try {
      const task = tasks.find(item => item.id === id);
      const payload = {
        title: form.title.trim(),
        description: form.description,
        important: !!form.important,
        reminder_offset_days: parseReminderValue(form.reminder_offset_days),
        task_type: form.task_type,
        event_category: form.event_category || null,
        recurring_pattern: form.recurring_pattern || null,
        recurring_end_date: form.recurring_end_date || null,
        ...(task?.exp_awarded ? {} : { difficulty: form.difficulty, category: form.category, due_date: form.due_date }),
      };
      await onSave(id, payload);
    } catch (e) { onToast(e.response?.data?.detail || t("saveError")); }
  };

  // Hook do edycji
  const { editingId, editForm, setEditForm, startEdit, cancelEdit, saveEdit } = useEditItem(saveItem);

  // Obsługa kliknięcia checkboxa - toggle lub uncheck
  const handleToggleClick = (task) => {
    if (task.completed) {
      if (canUncheckTask(task) && onUncheck) {
        onUncheck(task);
      } else if (!canUncheckTask(task)) {
        onToast(t("cannotUncheck24h"));
      }
    } else {
      onToggle(task);
    }
  };

  // Rozpoczyna edycję zadania (tylko jeśli nieukończone)
  const startEditItem = (task) => {
    if (task.completed) return;
    startEdit(task, {
      title: task.title,
      description: task.description || "",
      difficulty: task.difficulty,
      category: task.category,
      due_date: task.due_date,
      important: !!task.important,
      reminder_offset_days: task.reminder_offset_days ?? "",
      task_type: task.task_type || "quest",
      event_category: task.event_category || "",
      recurring_pattern: task.recurring_pattern || "",
      recurring_end_date: task.recurring_end_date || "",
    });
  };

  // Kopiuje zadanie na inny dzień
  const copyTask = async (taskId, targetDate) => {
    const original = tasks.find(item => item.id === taskId);
    if (!original) return;

    try {
      await axios.post(`${api}/tasks`, {
        title: original.title,
        description: original.description || "",
        difficulty: original.difficulty || "easy",
        category: original.category || "Inne",
        due_date: targetDate,
        important: original.important || false,
        reminder_offset_days: original.reminder_offset_days || null,
        task_type: original.task_type || "quest",
        event_category: original.event_category || null,
        recurring_pattern: original.recurring_pattern || null,
        recurring_end_date: original.recurring_end_date || null,
      }, { headers });

      if (onRefresh) await onRefresh();
      setCopyModal(null);
      onToast(t("taskCopied"));
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd kopiowania");
    }
  };

  // Przygotowanie danych dla wybranego dnia
  const dateStr = toDateStr(selectedDate);
  const dateLabel = new Date(dateStr + "T12:00:00").toLocaleDateString("pl-PL", { weekday: "long", year: "numeric", month: "long", day: "numeric" });

  const baseDayTasks = useMemo(() => tasks.filter((task) => task.due_date === dateStr), [tasks, dateStr]);
  const virtualRecurring = useMemo(
    () => toVirtualRecurringTasks(recurringEvents, dateStr, baseDayTasks),
    [recurringEvents, dateStr, baseDayTasks],
  );
  const allTasksForDay = useMemo(() => [...baseDayTasks, ...virtualRecurring], [baseDayTasks, virtualRecurring]);

  // Filtrowanie zadań według filtrów i wyszukiwania
  const dayTasks = useMemo(() => {
    let list = allTasksForDay;
    if (filter === "done") list = list.filter((task) => task.completed);
    if (filter === "active") list = list.filter((task) => !task.completed);
    if (typeFilter === "quest") list = list.filter((task) => task.task_type !== "event");
    if (typeFilter === "event") list = list.filter((task) => task.task_type === "event");
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((task) => task.title.toLowerCase().includes(q) || (task.description || "").toLowerCase().includes(q) || (task.category || "").toLowerCase().includes(q));
    }
    list = list.map(task => ({
      ...task,
      difficulty: task.difficulty || "easy",
      category: task.category || "Inne",
      description: task.description || "",
      important: task.important || false,
    }));
    return list;
  }, [allTasksForDay, filter, search, typeFilter]);

  // Statystyki
  const allDay = allTasksForDay;
  const doneCount = baseDayTasks.filter((t) => t.completed).length;
  const questCount = baseDayTasks.filter((t) => t.task_type !== "event").length;
  const percent = questCount ? Math.round((doneCount / questCount) * 100) : 0;

  return (
    <div className="day-tasks-panel">
      <div className="tasks-header">
        <h3>
          {t("questsHeading")} - {dateLabel}
          {(() => {
            const freeDay = freeDays.find(fd => fd.date === dateStr);
            const holidayName = translateHolidayName(freeDay?.notes, language);
            return holidayName && (
              <span className="tasks-holiday-note">
                {' '}· <strong>{holidayName}</strong>
              </span>
            );
          })()}
        </h3>
        <div className="stats-counter">
          <span>{t("statAll")}: <strong>{allDay.length}</strong></span>
          <span>{t("statDone")}: <strong>{doneCount}</strong></span>
          <span>{t("statLeft")}: <strong>{questCount - doneCount}</strong></span>
        </div>
      </div>

      {/* Kompaktowy pasek filtrów i wyszukiwania */}
      <div className="tasks-toolbar">
        <div className="filter-group" role="group" aria-label="Status zadań">
          {["all", "active", "done"].map(f => (
            <button key={f} type="button" className={`filter-btn ${filter === f ? "active" : ""}`} onClick={() => setFilter(f)}>
              {f === "all" ? t("filterAll") : f === "active" ? t("filterActive") : t("filterCompleted")}
            </button>
          ))}
        </div>
        <div className="filter-group" role="group" aria-label="Typ zadań">
          {["all", "quest", "event"].map(f => (
            <button key={f} type="button" className={`filter-btn ${typeFilter === f ? "active" : ""}`} onClick={() => setTypeFilter(f)}>
              {f === "all" ? t("filterAllTypes") : f === "quest" ? t("filterTypeQuests") : t("filterTypeEvents")}
            </button>
          ))}
        </div>
        <input className="search-input" type="search" placeholder={t("searchPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      
      {/* Pasek postępu */}
      {questCount > 0 && (<div className="progress-wrap"><div className="progress-bar"><div className="progress-fill" style={{ width: `${percent}%` }} /></div><span>{percent}% {t("progressCompleted")} ({doneCount}/{questCount})</span></div>)}
      
      {dayTasks.length === 0 && <div className="empty">{allDay.length ? t("noMatchingQuests") : t("noQuestsToday")}</div>}
      
      {/* Modal kopiowania */}
      {copyModal && (
        <div className="add-task">
          <h3>{t("copyQuestTitle")}</h3>
          <DatePicker value={copyModal.targetDate} onChange={(date) => setCopyModal({ ...copyModal, targetDate: date })} label={t("targetDate")} />
          <div className="row">
            <button type="button" className="add-task-btn" onClick={() => copyTask(copyModal.taskId, copyModal.targetDate)}>{t("copy")}</button>
            <button type="button" className="cancel-btn" onClick={() => setCopyModal(null)}>{t("cancel")}</button>
          </div>
        </div>
      )}
      
      {/* Lista zadań */}
      {dayTasks.map((task) => {
        const checkState = getTaskCheckState(task);
        const isEvent = task.task_type === "event";
        const isVirtual = task.isRecurringVirtual;
        const editing = editingId === task.id;
        return (
        <div key={task.id} className={`task-card ${isEvent ? "event" : task.difficulty} ${task.completed ? "done" : ""} ${checkState.showUncheckBadge ? "can-uncheck" : ""}`}>
          {editing && !isVirtual ? (
            // Tryb edycji
            <div className="edit-mode">
              <input value={editForm.title || ""} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} placeholder={t("taskTitlePlaceholder")} />
              <textarea value={editForm.description || ""} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} placeholder={t("taskDescOptional")} rows="2" />
              <div className="edit-row-inline">
                <select value={editForm.task_type || "quest"} onChange={(e) => setEditForm({ ...editForm, task_type: e.target.value })}>
                  <option value="quest">{t("questTypeQuest")}</option>
                  <option value="event">{t("questTypeEvent")}</option>
                </select>
                {editForm.task_type !== "event" && !tasks.find(item => item.id === task.id)?.exp_awarded && (
                  <select value={editForm.difficulty || "easy"} onChange={(e) => setEditForm({ ...editForm, difficulty: e.target.value })}>
                    <option value="easy">⚔️ {t("difficultyEasy")} (+10 EXP)</option><option value="medium">🗡️ {t("difficultyMedium")} (+25 EXP)</option><option value="hard">💀 {t("difficultyHard")} (+50 EXP)</option>
                  </select>
                )}
              </div>
              {editForm.task_type !== "event" && !tasks.find(item => item.id === task.id)?.exp_awarded && (
                <div className="edit-row-inline">
                  <select value={editForm.category || "Inne"} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}>
                    {CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.emoji} {c.value}</option>)}
                  </select>
                  <DatePicker value={editForm.due_date || ""} onChange={(due_date) => setEditForm({ ...editForm, due_date })} />
                </div>
              )}
              {editForm.task_type === "event" && (
                <div className="edit-row-inline">
                  <select value={editForm.event_category || ""} onChange={(e) => setEditForm({ ...editForm, event_category: e.target.value })}>
                    <option value="">{t("selectEventCategory")}</option>
                    {EVENT_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.emoji} {c.label}</option>)}
                  </select>
                  <DatePicker value={editForm.due_date || ""} onChange={(due_date) => setEditForm({ ...editForm, due_date })} label={t("dueDate")} />
                </div>
              )}
              <div className="edit-row-inline">
                <label className="important-toggle">
                  <input type="checkbox" checked={!!editForm.important} onChange={(e) => setEditForm({ ...editForm, important: e.target.checked, reminder_offset_days: e.target.checked && editForm.reminder_offset_days === "" ? "7" : editForm.reminder_offset_days })} />
                  <span>{t("importantLabel")}</span>
                </label>
                <select value={editForm.reminder_offset_days ?? ""} onChange={(e) => setEditForm({ ...editForm, reminder_offset_days: e.target.value })}>
                  {getReminderOptions().map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="edit-row-inline">
                <button type="button" className="save-mini" onClick={() => saveEdit(task)} disabled={loadingTaskIds.has(task.id)}>{loadingTaskIds.has(task.id) ? <span className="spinner-xs" /> : <><CheckIcon size={13} /> {t("save")}</>}</button>
                <button type="button" className="cancel-mini" onClick={cancelEdit}><CloseIcon size={13} /> {t("cancel")}</button>
              </div>
            </div>
          ) : (
            // Widok normalny
            <>
              {!isEvent && (
                <button
                  type="button"
                  className={`task-check ${checkState.className} ${loadingTaskIds.has(task.id) ? "loading" : ""}`}
                  disabled={checkState.disabled || loadingTaskIds.has(task.id)}
                  onClick={() => handleToggleClick(task)}
                  title={checkState.title}
                  aria-label={checkState.title}
                >
                  {loadingTaskIds.has(task.id) ? <span className="spinner-xs" /> : (task.completed ? <CheckIcon size={13} /> : "")}
                </button>
              )}
              {isEvent && <div className="task-check event-indicator">{getEventCategoryEmoji(task.event_category)}</div>}
              <div className="task-info">
                <h4 className={task.completed ? "done" : ""}>{isEvent && <span className="event-mark">{getEventCategoryEmoji(task.event_category)} </span>}{task.important && <span className="important-mark">Ważne · </span>}{task.title}</h4>
                {task.description && <p className={task.completed ? "done-desc" : ""}>{task.description}</p>}
                <div className="task-meta">
                  {isEvent && <span className="badge event-type">{getEventCategoryLabel(task.event_category)}</span>}
                  {!isEvent && <span className={`badge ${task.difficulty}`}>{task.difficulty === "easy" ? t("difficultyEasy") : task.difficulty === "medium" ? t("difficultyMedium") : t("difficultyHard")}</span>}
                  {!isVirtual && !isEvent && <span className="badge category">{getCategoryEmoji(task.category)} {task.category}</span>}
                  {!isEvent && !isVirtual && <span className="badge exp">{task.exp_awarded ? <><CheckIcon size={11} /> +{task.exp_awarded_amount || EXP_MAP[task.difficulty]} EXP</> : `+${task.exp_preview ?? getExpPreview(task.difficulty, task.due_date).amount} EXP`}</span>}
                  {task.exp_awarded && task.exp_timing && !isVirtual && (() => { const info = getExpTimingLabels()[task.exp_timing]; return info ? <span className={`badge timing ${info.className}`}>{info.text}</span> : null; })()}
                  {!task.exp_awarded && !isEvent && !isVirtual && (() => { const timing = task.exp_timing_preview ?? getExpPreview(task.difficulty, task.due_date).timing; const info = getExpTimingLabels()[timing]; return info ? <span className={`badge timing ${info.className}`}>{info.text}</span> : null; })()}
                  {task.reminder_offset_days !== null && task.reminder_offset_days !== undefined && !isVirtual && <span className="badge reminder">{getReminderLabel(task.reminder_offset_days)}</span>}
                  {isEvent && task.recurring_pattern && !isVirtual && <span className="badge recurring">{task.recurring_pattern === "yearly" ? t("everyYear") : task.recurring_pattern === "monthly" ? t("everyMonth") : t("everyWeek")}</span>}
                  {checkState.showUncheckBadge && <span className="badge uncheck-badge">{t("canUncheckBadge")}</span>}
                  {task.completed && checkState.disabled && <span className="badge locked-badge">{t("lockedBadge")}</span>}
                </div>
              </div>
              {!isVirtual && (
              <div className="task-actions">
                {!task.completed && (
                  <button className="icon-btn" onClick={() => startEditItem(task)} disabled={loadingTaskIds.has(task.id)} title={t("edit")}><EditIcon size={14} /></button>
                )}
                <button className="icon-btn" onClick={() => setCopyModal({ taskId: task.id, targetDate: toDateStr(new Date()) })} title={t("copy")}><CopyIcon size={14} /></button>
                <button className="icon-btn delete" onClick={() => onDelete(task)} disabled={deletingTaskIds.has(task.id)} title={t("delete")}>{deletingTaskIds.has(task.id) ? <span className="spinner-xs" /> : <TrashIcon size={14} />}</button>
              </div>
              )}
            </>
          )}
        </div>
      );})}
    </div>
  );
}

// Komponent profilu lokalnego - dropdown z osiągnięciami, historią i kopią bazy SQLite
function Profile({
  user,
  onRenameProfile,
  onDownloadBackup,
  onResetProgress,
  achievements,
  rareDrops,
  history,
  notificationsEnabled,
  notificationsUnsupported,
  onToggleNotifications,
}) {
  const { t } = useLanguage();
  const [showAchievements, setShowAchievements] = useState(false);
  const [activeTab, setActiveTab] = useState("achievements");
  const [renameMode, setRenameMode] = useState(false);
  const [newUsername, setNewUsername] = useState(user.username || "Gracz");
  const unlocked = achievements?.unlocked ?? [];
  const nextAch = achievements?.next;
  const dropdownRef = useRef(null);

  useEffect(() => {
    if (!showAchievements) return undefined;
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setShowAchievements(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setShowAchievements(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showAchievements]);

  const submitRename = async () => {
    const clean = newUsername.trim();
    if (!clean) return;
    const ok = await onRenameProfile(clean);
    if (ok) setRenameMode(false);
  };

  return (
    <div className="profile-dropdown" ref={dropdownRef}>
      <button
        type="button"
        className="profile-trigger"
        onClick={() => setShowAchievements(!showAchievements)}
        aria-expanded={showAchievements}
      >
        <div className="avatar-small">{(user.username || "G")[0].toUpperCase()}</div>
        <span>{user.username}</span>
        <span className="profile-trigger-chevron" aria-hidden="true"><ChevronDown size={14} /></span>
      </button>
      {showAchievements && (
        <div className="profile-menu" role="dialog" aria-label="Menu profilu">
          <div className="profile-info-dropdown">
            <button
              type="button"
              className="profile-menu-close"
              onClick={() => setShowAchievements(false)}
              aria-label={t("close")}
              title={t("close")}
            >
              <CloseIcon size={14} />
            </button>
            <p className="profile-menu-name"><strong>{user.username}</strong></p>
            <p className="profile-menu-meta">{t("level")} {user.level} - {user.title}</p>
            <p className="profile-menu-meta">{user.exp} {t("exp")} · 🔥 {user.streak} {t("streakDays")}</p>
            <p className="profile-menu-offline">{t("localOfflineHint")}</p>
          </div>
          
          {/* Sekcja powiadomień lokalnych */}
          <div className="profile-notifications-block">
            <button
              type="button"
              className={`profile-notifications-btn ${notificationsEnabled ? "enabled" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleNotifications();
              }}
              disabled={notificationsUnsupported}
            >
              {notificationsEnabled ? <><BellOffIcon size={14} /> {t("disableNotifications")}</> : <><BellIcon size={14} /> {t("enableNotifications")}</>}
            </button>
            {!notificationsUnsupported && (
              <p className="profile-notifications-hint">
                {t("notificationsLocalHint")}
              </p>
            )}
            {notificationsUnsupported && (
              <p className="profile-notifications-hint">{t("notificationsUnsupported")}</p>
            )}
          </div>
          
          {/* Zakładki - osiągnięcia / historia */}
          <div className="profile-tabs">
            <button type="button" className={activeTab === "achievements" ? "active" : ""} onClick={() => setActiveTab("achievements")}>{t("achievementsTitle")}</button>
            <button type="button" className={activeTab === "history" ? "active" : ""} onClick={() => setActiveTab("history")}>{t("historyTitle")}</button>
          </div>
          
          {activeTab === "achievements" ? (
            <>
              {/* Następne osiągnięcie */}
              {nextAch && (<div className="next-achievement"><h4>{t("nextAchievement")}</h4><div className="achievement-item next"><span>{nextAch.icon}</span><div><strong>{nextAch.title}</strong><p>{nextAch.description}</p><p className="ach-progress">{t("achievementProgress")}: {nextAch.progress}</p></div></div></div>)}
              {/* Lista odblokowanych osiągnięć */}
              <div className="achievements-list"><h4>{t("achievementUnlocked")} ({unlocked.length})</h4>{unlocked.length === 0 && <p className="muted">{t("noAchievementsYet")}</p>}{unlocked.map(ach => (<div key={ach.slug || ach.title} className="achievement-item"><span>{ach.icon}</span><div><strong>{ach.title}</strong><p>{ach.description}</p></div></div>))}</div>
              {/* Lista znajdziek */}
              <div className="rare-drops-list"><h4>{t("rareDropsTitle")} ({rareDrops?.total_items || 0})</h4>{(!rareDrops?.items || rareDrops.items.length === 0) && <p className="muted">{t("noDropsYet")}</p>}{rareDrops?.items?.map(drop => (<div key={drop.slug} className="rare-drop-item"><span className={`rare-drop-${drop.rarity}`}>{drop.icon}</span><div><strong>{drop.name}</strong><p>{drop.description}</p><p className="rare-drop-count">• {t(`rarity${drop.rarity.charAt(0).toUpperCase() + drop.rarity.slice(1)}`)}</p></div></div>))}</div>
            </>
          ) : (
            <div className="history-list"><h4>{t("historyLootTitle")}</h4>{(!history || history.length === 0) && <p className="muted">{t("noHistoryYet")}</p>}{history?.map(entry => (<div key={entry.id} className="history-item"><span><strong>{formatHistoryDate(entry.occurred_at)}</strong> - {entry.message}</span></div>))}</div>
          )}

          {/* Narzędzia lokalne */}
          <button type="button" onClick={onDownloadBackup} className="admin-btn">{t("downloadBackupBtn")}</button>
          <button type="button" onClick={() => { setNewUsername(user.username || "Gracz"); setRenameMode(!renameMode); }} className="change-password-btn">
            {t("renameProfileBtn")}
          </button>

          {renameMode && (
            <div className="change-password-form">
              <input
                type="text"
                placeholder={t("profileNamePlaceholder")}
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && submitRename()}
              />
              <button type="button" className="change-password-confirm" onClick={submitRename}>
                {t("saveNameBtn")}
              </button>
              <button type="button" className="change-password-cancel" onClick={() => setRenameMode(false)}>
                {t("cancel")}
              </button>
            </div>
          )}

          <button type="button" className="delete-account-btn" onClick={onResetProgress}>{t("resetProgressBtn")}</button>
        </div>
      )}
    </div>
  );
}

// GŁÓWNY KOMPONENT APLIKACJI (wersja lokalna offline)
export default function App() {
  const [user, setUser] = useState(null);
  
  // Dane gry
  const [tasks, setTasks] = useState([]);
  const [achievements, setAchievements] = useState({ unlocked: [], next: null });
  const [rareDrops, setRareDrops] = useState(null);
  const [history, setHistory] = useState([]);
  const [levelThresholds, setLevelThresholds] = useState(DEFAULT_LEVEL_THRESHOLDS);
  const [levelsMeta, setLevelsMeta] = useState(DEFAULT_LEVELS_META);
  const [challenges, setChallenges] = useState(null);
  
  // UI i nawigacja
  const [toasts, setToasts] = useState([]);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [showAddTask, setShowAddTask] = useState(false);
  const [mainTab, setMainTab] = useState(readMainTab);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeSidebarCollapsed(next);
      return next;
    });
  };
  
  // Formularz dodawania zadania
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [difficulty, setDifficulty] = useState("easy");
  const [category, setCategory] = useState("Inne");
  const [taskDate, setTaskDate] = useState(toDateStr(new Date()));
  const [important, setImportant] = useState(false);
  const [reminderOffset, setReminderOffset] = useState("");
  const [taskType, setTaskType] = useState("quest");
  const [eventCategory, setEventCategory] = useState("");
  const [recurringPattern, setRecurringPattern] = useState("");
  const [recurringEndDate, setRecurringEndDate] = useState("");
  
  // Powiadomienia i PWA
  const [notificationsEnabled, setNotificationsEnabled] = useState(readNotificationsPreference);
  const [standalonePwa, setStandalonePwa] = useState(false);
  const notificationsUnsupported = !("Notification" in window);
  const [pwaHintDismissed, setPwaHintDismissed] = useState(readPwaHintDismissed);
  
  // Stan ładowania
  const [loadingTaskIds, setLoadingTaskIds] = useState(new Set());
  const [isAddingTask, setIsAddingTask] = useState(false);
  const [deletingTaskIds, setDeletingTaskIds] = useState(new Set());
  
  // Dane z innych modułów
  const [scheduleEntries, setScheduleEntries] = useState([]);
  const [shoppingItems, setShoppingItems] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [notes, setNotes] = useState([]);
  const [workEntries, setWorkEntries] = useState([]);
  const [workSummary, setWorkSummary] = useState(null);
  const [freeDays, setFreeDays] = useState([]);
  const [recurringEvents, setRecurringEvents] = useState([]);
  
  // Kolejka zapytań API (zapobiega przeciążeniu)
  const apiQueue = useRef([]);
  const isProcessingQueue = useRef(false);

  // Pusty obiekt nagłówków dla zgodności z panelami (brak logowania w trybie lokalnym)
  const headers = useMemo(() => ({}), []);

  // Funkcja kolejkowania zapytań API (priority = true pomija kolejkę)
  const enqueueRequest = async (requestFn, priority = false) => {
    if (priority) {
      await requestFn();
      return;
    }

    apiQueue.current.push({ fn: requestFn });
    if (!isProcessingQueue.current) {
      isProcessingQueue.current = true;
      while (apiQueue.current.length > 0) {
        const next = apiQueue.current.shift();
        await next.fn();
      }
      isProcessingQueue.current = false;
    }
  };

  // Wyświetla toast (komunikat)
  const showToast = (msg) => {
    setToasts((prev) => {
      // Prevent duplicate messages within 500ms
      const recent = prev.slice(-3);
      if (recent.some(toast => toast.message === msg)) {
        return prev;
      }
      const id = Date.now();
      const newToasts = [...prev, { id, message: msg }];
      setTimeout(() => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
      }, 3000);
      return newToasts;
    });
  };

  // Włącza powiadomienia
  const enableNotifications = async () => {
    const permission = await ensureNotificationPermission();
    const enabled = permission === "granted";
    if (!enabled) {
      writeNotificationsPreference(false);
      setNotificationsEnabled(false);
      showToast(permission === "unsupported" ? "Ta przeglądarka nie obsługuje powiadomień" : "Nie włączono powiadomień");
      return;
    }
    writeNotificationsPreference(true);
    setNotificationsEnabled(true);
    processMissedTaskReminders(tasks);
    showToast("Powiadomienia lokalne wlaczone - dzialaja, gdy aplikacja jest otwarta");
  };

  // Wyłącza powiadomienia
  const disableNotifications = async () => {
    writeNotificationsPreference(false);
    setNotificationsEnabled(false);
    showToast("Powiadomienia wyłączone w aplikacji.");
  };

  // Przełącza powiadomienia
  const toggleNotifications = async () => {
    try {
      if (notificationsEnabled) {
        await disableNotifications();
      } else {
        await enableNotifications();
      }
    } catch (err) {
      showToast("Nie udało się zmienić ustawień powiadomień");
    }
  };

  // Sprawdza czy aplikacja działa w trybie PWA
  useEffect(() => {
    setStandalonePwa(isStandalonePwa());
    const onDisplayMode = () => setStandalonePwa(isStandalonePwa());
    window.matchMedia("(display-mode: standalone)").addEventListener("change", onDisplayMode);
    return () => window.matchMedia("(display-mode: standalone)").removeEventListener("change", onDisplayMode);
  }, []);

  // Planowanie przypomnień
  useEffect(() => {
    if (!notificationsEnabled || !tasks.length) return undefined;

    processMissedTaskReminders(tasks);
    const timers = scheduleTaskReminders(tasks);

    const interval = window.setInterval(() => {
      processMissedTaskReminders(tasks);
    }, 60 * 1000);

    const onVisibility = () => {
      if (document.visibilityState === "visible") processMissedTaskReminders(tasks);
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      timers.forEach(clearTimeout);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [tasks, notificationsEnabled]);

  // Główna funkcja pobierająca dane z lokalnego API
  const fetchData = async () => {
    const noCacheHeaders = {
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache'
    };

    const timeout = (promise, ms = 5000) => {
      return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), ms))
      ]).catch(() => null);
    };

    try {
      const [userRes, tasksRes] = await Promise.all([
        timeout(axios.get(`${API}/me`, { headers: noCacheHeaders })),
        timeout(axios.get(`${API}/tasks`, { headers: noCacheHeaders })),
      ]);

      if (userRes) setUser(userRes.data);
      if (tasksRes) {
        const tasksData = Array.isArray(tasksRes.data?.data) ? tasksRes.data.data : [];
        setTasks(sortTasks(tasksData));
      }

      setTimeout(async () => {
        try {
          const [chRes, achRes, scheduleRes, shoppingRes, recipesRes, notesRes, workRes, freeDaysRes, recurringRes, historyRes, rareDropsRes] = await Promise.all([
            axios.get(`${API}/challenges`, { headers: noCacheHeaders }).catch(() => null),
            axios.get(`${API}/achievements`, { headers: noCacheHeaders }).catch(() => null),
            axios.get(`${API}/schedule`, { headers: noCacheHeaders }).catch(() => ({ data: [] })),
            axios.get(`${API}/shopping`, { headers: noCacheHeaders }).catch(() => ({ data: [] })),
            axios.get(`${API}/recipes`, { headers: noCacheHeaders }).catch(() => ({ data: [] })),
            axios.get(`${API}/notes`, { headers: noCacheHeaders }).catch(() => ({ data: [] })),
            axios.get(`${API}/work`, { headers: noCacheHeaders }).catch(() => ({ data: [] })),
            axios.get(`${API}/free-days`, { headers: noCacheHeaders }).catch(() => ({ data: [] })),
            axios.get(`${API}/recurring-events`, { headers: noCacheHeaders }).catch(() => ({ data: [] })),
            axios.get(`${API}/history`, { headers: noCacheHeaders }).catch(() => ({ data: [] })),
            axios.get(`${API}/rare-drops/inventory`, { headers: noCacheHeaders }).catch(() => ({ data: null })),
          ]);

          if (chRes) setChallenges(chRes.data);
          if (achRes) setAchievements(achRes.data);
          setScheduleEntries(Array.isArray(scheduleRes?.data) ? scheduleRes.data : []);
          setShoppingItems(Array.isArray(shoppingRes?.data) ? shoppingRes.data : []);
          setRecipes(Array.isArray(recipesRes?.data) ? recipesRes.data : []);
          setNotes(Array.isArray(notesRes?.data) ? notesRes.data : []);
          setWorkEntries(Array.isArray(workRes?.data) ? workRes.data : []);
          setFreeDays(Array.isArray(freeDaysRes?.data) ? freeDaysRes.data : []);
          setRecurringEvents(Array.isArray(recurringRes?.data) ? recurringRes.data : []);
          setHistory(historyRes?.data || []);
          if (rareDropsRes?.data) setRareDrops(rareDropsRes.data);

          try {
            let addedAny = false;
            for (let year = 2020; year <= 2030; year++) {
              const genRes = await axios.post(`${API}/free-days/generate/${year}`, {}, { headers: noCacheHeaders });
              if ((genRes?.data?.added_count || 0) > 0) addedAny = true;
            }
            if (addedAny) {
              const refreshedFreeDays = await axios.get(`${API}/free-days`, { headers: noCacheHeaders }).catch(() => null);
              if (refreshedFreeDays) {
                setFreeDays(Array.isArray(refreshedFreeDays.data) ? refreshedFreeDays.data : []);
              }
            }
          } catch (err) {}
        } catch (err) {}
      }, 50);
    } catch (err) {}
  };

  useEffect(() => { fetchData(); }, []);

  // Aktualizuje datę zadania gdy zmienia się wybrany dzień
  useEffect(() => { setTaskDate(toDateStr(selectedDate)); }, [selectedDate]);

  // Ładuje tylko zadania (bez innych danych)
  const loadTasksOnly = async () => {
    try {
      const [tasksRes, chRes, achRes, historyRes] = await Promise.all([
        axios.get(`${API}/tasks`, { headers }),
        axios.get(`${API}/challenges`, { headers }),
        axios.get(`${API}/achievements`, { headers }),
        axios.get(`${API}/history`, { headers }).catch(() => ({ data: [] })),
      ]);

      const tasksData = Array.isArray(tasksRes.data?.data) ? tasksRes.data.data : [];
      setTasks(sortTasks(tasksData));
      setChallenges(chRes.data);
      setAchievements(achRes.data);
      setHistory(historyRes.data || []);
    } catch (err) {}
  };

  // Ustawia wybraną datę z parametru URL (?date=YYYY-MM-DD)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const dateParam = params.get("date");
    if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      setSelectedDate(new Date(`${dateParam}T12:00:00`));
    }
  }, []);

  // Dodaje nowe zadanie
  const addTask = async () => {
    if (!title.trim()) { showToast("Podaj nazwę zadania"); return; }
    if (isAddingTask) return;

    setIsAddingTask(true);

    const apiPayload = {
      title: title.trim(),
      description: desc || "",
      difficulty: taskType === "quest" ? difficulty : "easy",
      category: category || "Inne",
      due_date: taskDate,
      important: important || false,
      reminder_offset_days: parseReminderValue(reminderOffset),
      task_type: taskType,
      event_category: taskType === "event" ? eventCategory || null : null,
      recurring_pattern: taskType === "event" ? recurringPattern || null : null,
      recurring_end_date: taskType === "event" ? recurringEndDate || null : null,
    };

    // Reset formularza
    setTitle("");
    setDesc("");
    setDifficulty("easy");
    setTaskType("quest");
    setImportant(false);
    setReminderOffset("");
    setEventCategory("");
    setRecurringPattern("");
    setRecurringEndDate("");
    setShowAddTask(false);

    try {
      const response = await axios.post(`${API}/tasks`, apiPayload, { headers });
      const data = response.data;

      await loadTasksOnly();
      showToast(t("taskAdded"));
    } catch (err) {
      showToast(err.response?.data?.detail || "Błąd dodawania - spróbuj ponownie");
    } finally {
      setIsAddingTask(false);
    }
  };

  // Przełącza status zadania (ukończone/nieukończone)
  const toggleTask = async (task) => {
    if (task.completed) return;
    if (loadingTaskIds.has(task.id)) return;

    setLoadingTaskIds(prev => new Set([...prev, task.id]));

    enqueueRequest(async () => {
      try {
        const response = await axios.patch(`${API}/tasks/${task.id}`, { completed: true }, { headers });
        const data = response.data;

        // Aktualizacja danych użytkownika
        setUser(prev => ({
          ...prev,
          exp: data.exp,
          streak: data.streak,
          level: data.level,
          title: data.title,
          next_level_exp: data.next_level_exp,
          next_level_title: data.next_level_title,
        }));

        // Aktualizacja listy zadań
        setTasks(prev => {
          const sorted = [...prev];
          const idx = sorted.findIndex(item => item.id === data.task.id);
          if (idx !== -1) {
            sorted[idx] = data.task;
          }
          return sorted.sort((a, b) => {
            if (a.completed !== b.completed) {
              return a.completed ? 1 : -1;
            }
            return new Date(a.due_date) - new Date(b.due_date);
          });
        });

        if (data.achievements) setAchievements(data.achievements);
        if (data.rare_drops) setRareDrops(data.rare_drops);
        if (data.history) setHistory(data.history);

        // Komunikaty
        const expPreview = getExpPreview(task.difficulty, task.due_date);
        const today = toDateStr(new Date());
        const timing = today < task.due_date ? "early" : today > task.due_date ? "late" : "ontime";
        showToast(`✅ Quest ukończony! +${expPreview.amount} EXP${expToastSuffix(timing)}`);

        const newAchievements = data.new_achievements || [];
        newAchievements.forEach((ach) => {
          showToast(`🏆 Osiągnięcie: ${ach.icon} ${ach.title}`);
        });

        const newExclusiveAchievements = data.new_exclusive_achievements || [];
        newExclusiveAchievements.forEach((ach) => {
          showToast(`⭐ Osiągnięcie ekskluzywne: ${ach.icon} ${ach.title}`);
        });

        if (data.earned_drop) {
          const drop = data.earned_drop;
          showToast(`💎 Znalazłeś: ${drop.icon} ${drop.name} (• ${drop.rarity})!`);
        }

        if (data.daily_bonus > 0) {
          showToast(`🎁 Bonus dzienny: +${data.daily_bonus} EXP`);
        }

        // Odśwież wyzwania
        const challengesRes = await axios.get(`${API}/challenges`, { headers });
        setChallenges(challengesRes.data);
      } catch (err) {
        showToast(err.response?.data?.detail || "Błąd aktualizacji - spróbuj ponownie");
      } finally {
        setLoadingTaskIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(task.id);
          return newSet;
        });
      }
    });
  };

  // Zapisuje zmiany w zadaniu (edycja)
  const saveTask = async (id, updates) => {
    const task = tasks.find(item => item.id === id);
    if (!task) return;

    const originalTask = { ...task };
    setTasks(prev => prev.map(item => item.id === id ? { ...item, ...updates } : item));

    enqueueRequest(async () => {
      try {
        const response = await axios.patch(`${API}/tasks/${id}`, updates, { headers });
        const data = response.data;

        if (data.exp !== undefined) {
          setUser(prev => ({
            ...prev,
            exp: data.exp,
            level: data.level,
            title: data.title,
            next_level_exp: data.next_level_exp,
            next_level_title: data.next_level_title,
            streak: data.streak,
          }));
        }

        if (data.task) {
          setTasks(prev => prev.map(item => item.id === id ? data.task : item));
        }

        if (data.achievements) setAchievements(data.achievements);
        if (data.history) setHistory(data.history);

        showToast(t("taskSaved"));
      } catch (err) {
        // Przywracamy oryginalne zadanie w razie błędu
        setTasks(prev => prev.map(item => item.id === id ? originalTask : item));
        showToast(err.response?.data?.detail || "Błąd zapisu - spróbuj ponownie");
      }
    });
  };

  // Cofa ukończenie zadania (uncheck)
  const uncheckTask = async (task) => {
    if (!canUncheckTask(task)) {
      showToast("Nie można odznaczyć tego zadania (minęło więcej niż 24h)");
      return;
    }
    if (loadingTaskIds.has(task.id)) return;

    setLoadingTaskIds(prev => new Set([...prev, task.id]));

    enqueueRequest(async () => {
      try {
        const response = await axios.patch(`${API}/tasks/${task.id}`, { completed: false }, { headers });
        const data = response.data;

        setUser(prev => ({
          ...prev,
          exp: data.exp,
          streak: data.streak,
          level: data.level,
          title: data.title,
          next_level_exp: data.next_level_exp,
          next_level_title: data.next_level_title,
        }));

        setTasks(prev => {
          const sorted = [...prev];
          const idx = sorted.findIndex(item => item.id === data.task.id);
          if (idx !== -1) {
            sorted[idx] = data.task;
          }
          return sorted.sort((a, b) => {
            if (a.completed !== b.completed) {
              return a.completed ? 1 : -1;
            }
            return new Date(a.due_date) - new Date(b.due_date);
          });
        });

        // Usuwamy cofnięte osiągnięcia
        if (data.revoked_achievements && data.revoked_achievements.length > 0) {
          setAchievements(prev => ({
            ...prev,
            unlocked: (prev.unlocked || []).filter(ach =>
              !data.revoked_achievements.some(rev => rev.slug === ach.slug || rev.title === ach.title)
            ),
          }));
        }

        if (data.history) setHistory(data.history);
        if (data.achievements) setAchievements(data.achievements);
        if (data.rare_drops) setRareDrops(data.rare_drops);

        showToast(t("taskUnchecked"));

        const challengesRes = await axios.get(`${API}/challenges`, { headers });
        setChallenges(challengesRes.data);
      } catch (err) {
        showToast(err.response?.data?.detail || "Błąd aktualizacji - spróbuj ponownie");
      } finally {
        setLoadingTaskIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(task.id);
          return newSet;
        });
      }
    });
  };

  // Zmienia nazwę lokalnego profilu
  const renameProfile = async (newName) => {
    try {
      const res = await axios.post(`${API}/local/profile`, { username: newName });
      setUser(prev => ({ ...prev, username: res.data.username }));
      showToast(t("profileNameSaved"));
      return true;
    } catch (err) {
      showToast(err.response?.data?.detail || "Nie udało się zmienić nazwy");
      return false;
    }
  };

  // Resetuje lokalny postęp (EXP, seria, osiągnięcia, znajdźki, historia)
  const resetProgress = async () => {
    if (!window.confirm("Zresetować cały postęp (EXP, seria, osiągnięcia, znajdźki i historia)? Zadania, plan i zakupy pozostaną bez zmian.")) {
      return;
    }
    try {
      await axios.post(`${API}/local/reset-progress`);
      await fetchData();
      showToast("🔄 Postęp lokalny został zresetowany");
    } catch (err) {
      showToast(err.response?.data?.detail || "Błąd resetowania postępu");
    }
  };

  // Usuwa zadanie
  const deleteTask = async (task) => {
    const exp = task.exp_awarded_amount || EXP_MAP[task.difficulty] || 10;
    if (task.exp_awarded && !window.confirm(`Usunąć ukończony quest "${task.title}"? Odejmie ${exp} EXP.`)) return;
    if (deletingTaskIds.has(task.id)) return;

    setDeletingTaskIds(prev => new Set([...prev, task.id]));

    enqueueRequest(async () => {
      try {
        const response = await axios.delete(`${API}/tasks/${task.id}`, { headers });
        const data = response.data;

        setUser(prev => ({
          ...prev,
          exp: data.exp,
          level: data.level,
        }));

        setTasks(prev => prev.filter(item => item.id !== task.id));

        if (data.achievements) setAchievements(data.achievements);
        if (data.history) setHistory(data.history);
      } catch (err) {
        if (err.response?.status === 404) {
          showToast("Zadanie już nie istnieje");
          setTasks(prev => prev.filter(item => item.id !== task.id));
        } else {
          showToast(err.response?.data?.detail || "Błąd usuwania - spróbuj ponownie");
        }
      } finally {
        setDeletingTaskIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(task.id);
          return newSet;
        });
      }
    });
  };

  const downloadDatabaseBackup = async () => {
    try {
      const response = await fetch(`${API}/local/backup`);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.detail || `Nie udało się pobrać kopii bazy (${response.status})`);
      }

      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") || "";
      const match = disposition.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
      const fileName = decodeURIComponent(match?.[1] || match?.[2] || "questdo-local.db");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showToast("💾 Kopia bazy SQLite pobrana");
    } catch (err) {
      showToast(err.message || "Nie udało się pobrać kopii bazy");
    }
  };

  // Aktualizuje dane użytkownika z modułów (zakupy, praca)
  const updateUserFromModule = (patch) => {
    setUser((prev) => ({ ...prev, ...patch }));
  };

  // Obsługa zmiany daty
  const handleDateSelect = (dateStr) => setSelectedDate(new Date(`${dateStr}T12:00:00`));

  // Używamy hooka i18n
  const { t } = useLanguage();

  // Jeśli brak danych użytkownika - pokaż spinner
  if (!user) return <div className="app-loading-screen"><LoadingSpinner label={t("loading")} /></div>;

  // Oblicz postęp gracza
  const { progress } = getGamificationFromExp(user.exp, levelsMeta, levelThresholds);
  const activeTabMeta = TABS.find((tab) => tab.id === mainTab) || TABS[0];

  return (
    <div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      {/* Zwijana nawigacja boczna */}
      <AppTabs
        activeTab={mainTab}
        onTabChange={setMainTab}
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebar}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        user={user}
        progress={progress}
      />

      {/* Główny obszar roboczy */}
      <div className="app-main">
        {/* Ujednolicony górny pasek */}
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="topbar-menu-btn"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Otwórz menu nawigacji"
            >
              <MenuIcon size={20} />
            </button>
            <h1 className="topbar-title">
              <span aria-hidden="true">{activeTabMeta.icon}</span>
              <span>{t(activeTabMeta.labelKey)}</span>
            </h1>
            <div className="topbar-stats-pill" title={`${user.exp} ${t("exp")} • ${user.title}`}>
              <span>{t("level")} {user.level}</span>
              <span className="topbar-stats-dot">•</span>
              <span>🔥 {user.streak}</span>
            </div>
          </div>

          <div className="topbar-right">
            <LanguageSwitcher />
            <Profile
              user={user}
              onRenameProfile={renameProfile}
              onDownloadBackup={downloadDatabaseBackup}
              onResetProgress={resetProgress}
              achievements={achievements}
              rareDrops={rareDrops}
              history={history}
              notificationsEnabled={notificationsEnabled}
              notificationsUnsupported={notificationsUnsupported}
              onToggleNotifications={toggleNotifications}
            />
          </div>
        </header>

        {/* Treść aktywnej zakładki */}
        <main className="main-content">

      {/* Zawartość zakładki "Questy" */}
      {mainTab === "tasks" && (
        <>
          <ChallengesBar challenges={challenges} />
          <Calendar 
            tasks={tasks} 
            recurringEvents={recurringEvents} 
            selectedDate={selectedDate} 
            onDateSelect={handleDateSelect} 
            onTaskToggle={toggleTask} 
            onTaskDelete={deleteTask} 
            freeDays={freeDays} 
            onFreeDayChange={setFreeDays} 
            headers={headers} 
          />
          <DayTasksPanel 
            selectedDate={selectedDate} 
            tasks={tasks} 
            recurringEvents={recurringEvents} 
            onToggle={toggleTask} 
            onDelete={deleteTask} 
            onSave={saveTask} 
            onToast={showToast} 
            onUncheck={uncheckTask} 
            loadingTaskIds={loadingTaskIds} 
            deletingTaskIds={deletingTaskIds} 
            api={API} 
            headers={headers} 
            onRefresh={fetchData} 
            freeDays={freeDays} 
          />
          
          {/* Formularz dodawania zadania */}
          {!showAddTask ? (
            <button className="add-task-btn" onClick={() => setShowAddTask(true)}>{t("addTaskBtn")}</button>
          ) : (
            <div className="add-task">
              <h3>+ {t("newQuestFor")} {taskDate}</h3>
              <input placeholder={t("taskTitlePlaceholder")} value={title} onChange={(e) => setTitle(e.target.value)} />
              <textarea placeholder={t("taskDescPlaceholder")} value={desc} onChange={(e) => setDesc(e.target.value)} />
              
              <div className="add-task-meta">
                <select value={taskType} onChange={(e) => setTaskType(e.target.value)}>
                  <option value="quest">{t("questTypeQuest")}</option>
                  <option value="event">{t("questTypeEvent")}</option>
                </select>
                {taskType === "quest" && (
                  <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                    <option value="easy">⚔️ {t("difficultyEasy")} (+10 EXP)</option>
                    <option value="medium">🗡️ {t("difficultyMedium")} (+25 EXP)</option>
                    <option value="hard">💀 {t("difficultyHard")} (+50 EXP)</option>
                  </select>
                )}
                {taskType === "event" && (
                  <select value={eventCategory} onChange={(e) => setEventCategory(e.target.value)}>
                    <option value="">{t("selectEventCategory")}</option>
                    {EVENT_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.emoji} {c.label}</option>)}
                  </select>
                )}
                {taskType === "quest" && (
                  <select value={category} onChange={(e) => setCategory(e.target.value)}>
                    {CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.emoji} {c.value}</option>)}
                  </select>
                )}
                <DatePicker value={taskDate} onChange={setTaskDate} label={t("dueDate")} />
              </div>
              
              <div className="task-options-row">
                <label className="important-toggle">
                  <input type="checkbox" checked={important} onChange={(e) => { setImportant(e.target.checked); if (e.target.checked && reminderOffset === "") setReminderOffset("7"); }} />
                  <span>{t("importantLabel")}</span>
                </label>
                <select value={reminderOffset} onChange={(e) => setReminderOffset(e.target.value)}>
                  {getReminderOptions().map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              
              {/* Podgląd EXP */}
              {taskType === "quest" && (() => { const p = getExpPreview(difficulty, taskDate); const info = getExpTimingLabels()[p.timing]; return <p className="exp-preview-hint">{t("finishTodayLabel")}: <strong>+{p.amount} EXP</strong> ({info.text})</p>; })()}
              {taskType === "event" && <p className="exp-preview-hint">{t("eventNoExpHint")}</p>}
              
              <div className="row">
                <button onClick={addTask} disabled={isAddingTask}>{isAddingTask ? t("addingBtn") : taskType === "quest" ? t("addQuestBtn") : t("addEventBtn")}</button>
                <button onClick={() => setShowAddTask(false)} className="cancel-btn">{t("cancel")}</button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Zawartość zakładki "Cykliczne" */}
      {mainTab === "recurring" && (
        <RecurringPanel
          api={API}
          headers={headers}
          onToast={showToast}
          onRefresh={fetchData}
          selectedDate={selectedDate}
          onDateSelect={handleDateSelect}
        />
      )}

      {/* Zawartość zakładki "Plan" */}
      {mainTab === "schedule" && (
        <SchedulePanel
          api={API}
          headers={headers}
          entries={scheduleEntries}
          setEntries={setScheduleEntries}
          selectedDate={selectedDate}
          onDateSelect={handleDateSelect}
          onToast={showToast}
          enqueueRequest={enqueueRequest}
          freeDays={freeDays}
          setFreeDays={setFreeDays}
          recurringEvents={recurringEvents}
        />
      )}

      {/* Zawartość zakładki "Zakupy" */}
      {mainTab === "shopping" && (
        <ShoppingPanel
          api={API}
          headers={headers}
          items={shoppingItems}
          setItems={setShoppingItems}
          recipes={recipes}
          onUserUpdate={updateUserFromModule}
          onToast={showToast}
          enqueueRequest={enqueueRequest}
        />
      )}

      {/* Zawartość zakładki "Przepisy" */}
      {mainTab === "recipes" && (
        <RecipesPanel
          api={API}
          headers={headers}
          recipes={recipes}
          setRecipes={setRecipes}
          onShoppingItemsChange={setShoppingItems}
          onToast={showToast}
          enqueueRequest={enqueueRequest}
        />
      )}

      {/* Zawartość zakładki "Notatki" */}
      {mainTab === "notes" && (
        <NotesPanel
          api={API}
          headers={headers}
          notes={notes}
          setNotes={setNotes}
          onToast={showToast}
        />
      )}

      {/* Zawartość zakładki "Zarobki" */}
      {mainTab === "earnings" && (
        <EarningsPanel
          api={API}
          headers={headers}
          entries={workEntries}
          setEntries={setWorkEntries}
          summary={workSummary}
          setSummary={setWorkSummary}
          selectedDate={selectedDate}
          onDateSelect={handleDateSelect}
          onUserUpdate={updateUserFromModule}
          onToast={showToast}
          enqueueRequest={enqueueRequest}
          freeDays={freeDays}
          setFreeDays={setFreeDays}
          recurringEvents={recurringEvents}
        />
      )}

      {/* Zawartość zakładki "Ustawienia" */}
      {mainTab === "settings" && (
        <CategoriesPanel
          api={API}
          headers={headers}
          onToast={showToast}
          user={user}
          onRenameProfile={renameProfile}
          onDownloadBackup={downloadDatabaseBackup}
          onResetProgress={resetProgress}
          notificationsEnabled={notificationsEnabled}
          notificationsUnsupported={notificationsUnsupported}
          onToggleNotifications={toggleNotifications}
        />
      )}

        </main>
      </div>

      {/* Toasty (komunikaty) */}
      {toasts.length > 0 && <Toast toasts={toasts} />}
    </div>
  );
}