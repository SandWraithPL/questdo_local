// Panel zarzadzania cyklicznymi wydarzeniami (urodziny, rocznice, przypomnienia)
import { useState, useEffect } from "react";
import axios from "axios";
import DatePicker from "./DatePicker";
import { useLanguage } from "./i18n.jsx";
import { getLocale } from "./i18nHelpers";
import { EditIcon, TrashIcon, CheckIcon, CloseIcon } from "./Icons";

// Kategorie wydarzeń
const EVENT_CATEGORIES = [
  { value: "birthday", emoji: "🎂", labelKey: "eventBirthday", fallback: "Urodziny" },
  { value: "anniversary", emoji: "💍", labelKey: "eventAnniversary", fallback: "Rocznica" },
  { value: "holiday", emoji: "🎉", labelKey: "holidayLabel", fallback: "Święto" },
  { value: "reminder", emoji: "🔔", labelKey: "eventReminder", fallback: "Przypomnienie" },
];

const EVENT_CAT_LABELS = {
  birthday: { pl: "Urodziny", en: "Birthday", es: "Cumpleaños" },
  anniversary: { pl: "Rocznica", en: "Anniversary", es: "Aniversario" },
  holiday: { pl: "Święto", en: "Holiday", es: "Festivo" },
  reminder: { pl: "Przypomnienie", en: "Reminder", es: "Recordatorio" },
};

function getEventCategoryEmoji(cat) {
  return EVENT_CATEGORIES.find((c) => c.value === cat)?.emoji || "📅";
}

function getEventCategoryLabel(cat, language = "pl") {
  return EVENT_CAT_LABELS[cat]?.[language] || EVENT_CAT_LABELS[cat]?.pl || cat;
}

const INTERVAL_SINGLE = {
  daily: { pl: "Codziennie", en: "Daily", es: "Diario" },
  weekly: { pl: "Co tydzień", en: "Weekly", es: "Semanal" },
  monthly: { pl: "Co miesiąc", en: "Monthly", es: "Mensual" },
  yearly: { pl: "Co rok", en: "Yearly", es: "Anual" },
};

const INTERVAL_UNIT = {
  daily: { pl: "dni", en: "days", es: "días" },
  weekly: { pl: "tygodnie", en: "weeks", es: "semanas" },
  monthly: { pl: "miesiące", en: "months", es: "meses" },
  yearly: { pl: "lata", en: "years", es: "años" },
};

const EVERY_PREFIX = { pl: "Co", en: "Every", es: "Cada" };

function getIntervalLabel(event, language = "pl") {
  const value = event.interval_value || 1;
  if (value === 1) return INTERVAL_SINGLE[event.interval_type]?.[language] || event.interval_type;
  const unit = INTERVAL_UNIT[event.interval_type]?.[language] || "";
  return `${EVERY_PREFIX[language] || "Co"} ${value} ${unit}`;
}

function formatDisplayDate(dateStr, language = "pl") {
  if (!dateStr) return "";
  return new Date(`${dateStr}T12:00:00`).toLocaleDateString(getLocale(language), {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export default function RecurringPanel({ api, headers, onToast, onRefresh }) {
  const { t, language } = useLanguage();

  const [recurringEvents, setRecurringEvents] = useState([]);
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("birthday");
  const [intervalType, setIntervalType] = useState("yearly");
  const [intervalValue, setIntervalValue] = useState(1);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState("birthday");
  const [editIntervalType, setEditIntervalType] = useState("yearly");
  const [editIntervalValue, setEditIntervalValue] = useState(1);
  const [editStartDate, setEditStartDate] = useState("");
  const [editEndDate, setEditEndDate] = useState("");

  // Ładuje cykliczne wydarzenia z API
  const loadRecurringEvents = async () => {
    try {
      const res = await axios.get(`${api}/recurring-events`, { headers });
      setRecurringEvents(res.data);
    } catch (err) {}
  };

  useEffect(() => {
    loadRecurringEvents();
  }, []);

  // Resetuje formularz dodawania
  const resetForm = () => {
    setTitle("");
    setCategory("birthday");
    setIntervalType("yearly");
    setIntervalValue(1);
    setStartDate("");
    setEndDate("");
  };

  // Dodaje nowe cykliczne wydarzenie
  const addRecurringEvent = async () => {
    if (!title.trim()) {
      onToast("Podaj nazwę wydarzenia");
      return;
    }
    if (!startDate) {
      onToast("Podaj datę startową");
      return;
    }
    try {
      await axios.post(`${api}/recurring-events`, {
        title,
        category,
        interval_type: intervalType,
        interval_value: intervalValue,
        start_date: startDate,
        end_date: endDate || null,
      }, { headers });
      resetForm();
      setShowAdd(false);
      onToast(t("recurringAdded"));
      loadRecurringEvents();
      onRefresh?.();
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd dodawania");
    }
  };

  // Usuwa wydarzenie
  const deleteRecurringEvent = async (id) => {
    if (!window.confirm(`Czy na pewno chcesz usunąć to wydarzenie cykliczne?`)) return;

    try {
      await axios.delete(`${api}/recurring-events/${id}`, { headers });
      onToast(t("recurringDeleted"));
      loadRecurringEvents();
      onRefresh?.();
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd usuwania");
    }
  };

  // Usuwa wszystkie wydarzenia
  const deleteAllRecurringEvents = async () => {
    const count = recurringEvents.length;
    if (count === 0) {
      onToast("Brak wydarzeń do usunięcia");
      return;
    }
    if (!window.confirm(`Czy na pewno chcesz usunąć WSZYSTKIE ${count} wydarzeń cyklicznych?`)) return;

    try {
      await Promise.all(recurringEvents.map(event => axios.delete(`${api}/recurring-events/${event.id}`, { headers })));
      onToast(t("recurringDeletedAll", { count }));
      loadRecurringEvents();
      onRefresh?.();
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd usuwania");
    }
  };

  // Rozpoczyna edycję
  const startEdit = (event) => {
    setEditingId(event.id);
    setEditTitle(event.title);
    setEditCategory(event.category);
    setEditIntervalType(event.interval_type || "yearly");
    setEditIntervalValue(event.interval_value || 1);
    setEditStartDate(event.start_date || "");
    setEditEndDate(event.end_date || "");
  };

  // Zapisuje edytowane wydarzenie
  const saveEdit = async () => {
    if (!editTitle.trim()) return;
    if (!editStartDate) {
      onToast("Podaj datę startową");
      return;
    }
    try {
      await axios.patch(`${api}/recurring-events/${editingId}`, {
        title: editTitle,
        category: editCategory,
        interval_type: editIntervalType,
        interval_value: editIntervalValue,
        start_date: editStartDate,
        end_date: editEndDate || null,
        month: null,
        day: null,
      }, { headers });
      setEditingId(null);
      onToast(t("recurringUpdated"));
      loadRecurringEvents();
      onRefresh?.();
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd aktualizacji");
    }
  };

  // Sortuje wydarzenia po dacie startowej
  const sortedEvents = [...recurringEvents].sort((a, b) => {
    const aDate = a.start_date ? new Date(a.start_date) : new Date(0);
    const bDate = b.start_date ? new Date(b.start_date) : new Date(0);
    return aDate - bDate;
  });

  return (
    <div className="module-panel recurring-panel">
      <div className="day-tasks-panel">
        <div className="tasks-header">
          <h3>{t("recurringEventsTitle")}</h3>
          <button type="button" className="danger-btn danger-btn--inline" onClick={deleteAllRecurringEvents}>
            <TrashIcon size={14} /> {t("deleteAll")}
          </button>
        </div>
        <p className="panel-hint">{t("recurringHint")}</p>
      </div>

      {/* Formularz dodawania */}
      {!showAdd ? (
        <button type="button" className="add-task-btn" onClick={() => setShowAdd(true)}>
          {t("recurringAddBtn")}
        </button>
      ) : (
        <div className="add-task">
          <h3>{t("recurringAddTitle")}</h3>
          <input placeholder={t("recurringNamePlaceholder")} value={title} onChange={(e) => setTitle(e.target.value)} />
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {EVENT_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>{c.emoji} {getEventCategoryLabel(c.value, language)}</option>
            ))}
          </select>
          <div className="add-task-meta">
            <select value={intervalType} onChange={(e) => setIntervalType(e.target.value)}>
              <option value="daily">{INTERVAL_SINGLE.daily[language]}</option>
              <option value="weekly">{INTERVAL_SINGLE.weekly[language]}</option>
              <option value="monthly">{INTERVAL_SINGLE.monthly[language]}</option>
              <option value="yearly">{INTERVAL_SINGLE.yearly[language]}</option>
            </select>
            <input
              type="number"
              min="1"
              max="365"
              placeholder={t("recurringIntervalLabel")}
              value={intervalValue}
              onChange={(e) => setIntervalValue(parseInt(e.target.value, 10) || 1)}
            />
          </div>
          <DatePicker value={startDate} onChange={setStartDate} label={t("recurringStartDate")} />
          <DatePicker value={endDate} onChange={setEndDate} label={t("recurringEndDate")} />
          <div className="row">
            <button type="button" className="add-task-btn" onClick={addRecurringEvent}>{t("recurringAddBtn")}</button>
            <button type="button" className="cancel-btn" onClick={() => { setShowAdd(false); resetForm(); }}>{t("cancel")}</button>
          </div>
        </div>
      )}

      {/* Lista wydarzeń */}
      <div className="day-tasks-panel">
        {sortedEvents.length === 0 && (
          <p className="empty">{t("recurringEmpty")}</p>
        )}
        {sortedEvents.map((event) => {
          const editing = editingId === event.id;
          return (
            <div key={event.id} className="task-card medium event">
              {editing ? (
                <div className="edit-mode">
                  <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} placeholder={t("nameRequired")} />
                  <select value={editCategory} onChange={(e) => setEditCategory(e.target.value)}>
                    {EVENT_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>{c.emoji} {getEventCategoryLabel(c.value, language)}</option>
                    ))}
                  </select>
                  <select value={editIntervalType} onChange={(e) => setEditIntervalType(e.target.value)}>
                    <option value="daily">{INTERVAL_SINGLE.daily[language]}</option>
                    <option value="weekly">{INTERVAL_SINGLE.weekly[language]}</option>
                    <option value="monthly">{INTERVAL_SINGLE.monthly[language]}</option>
                    <option value="yearly">{INTERVAL_SINGLE.yearly[language]}</option>
                  </select>
                  <input
                    type="number"
                    min="1"
                    max="365"
                    placeholder={t("recurringIntervalLabel")}
                    value={editIntervalValue}
                    onChange={(e) => setEditIntervalValue(parseInt(e.target.value, 10) || 1)}
                  />
                  <DatePicker value={editStartDate} onChange={setEditStartDate} label={t("recurringStartDate")} />
                  <DatePicker value={editEndDate} onChange={setEditEndDate} label={t("recurringEndDate")} />
                  <button type="button" className="save-mini" onClick={saveEdit}><CheckIcon size={13} /></button>
                  <button type="button" className="cancel-mini" onClick={() => setEditingId(null)}><CloseIcon size={13} /></button>
                </div>
              ) : (
                <>
                  <div className="task-info">
                    <h4>{getEventCategoryEmoji(event.category)} {event.title}</h4>
                    <div className="task-meta">
                      <span className="badge category">{getEventCategoryLabel(event.category, language)}</span>
                      <span className="badge recurring">{getIntervalLabel(event, language)}</span>
                      {event.start_date && <span className="badge timing-ontime">{t("scheduleStart")} {formatDisplayDate(event.start_date, language)}</span>}
                      {event.end_date && <span className="badge timing-late">{t("scheduleEnd")} {formatDisplayDate(event.end_date, language)}</span>}
                    </div>
                  </div>
                  <div className="task-actions">
                    <button type="button" className="icon-btn" onClick={() => startEdit(event)} title={t("edit")}><EditIcon size={14} /></button>
                    <button type="button" className="icon-btn delete" onClick={() => deleteRecurringEvent(event.id)} title={t("delete")}><TrashIcon size={14} /></button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}