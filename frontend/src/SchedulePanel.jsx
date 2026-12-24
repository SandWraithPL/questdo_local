// Panel planu zajec - zarzadzanie harmonogramem, import/export
import { useMemo, useState, useEffect } from "react";
import axios from "axios";
import SharedCalendar, { getWeekdaysLong } from "./SharedCalendar";
import TimePicker from "./TimePicker";
import DatePicker from "./DatePicker";
import FreeDayManager from "./FreeDayManager";
import { toVirtualRecurringTasks } from "./recurringHelpers";
import { useLanguage } from "./i18n.jsx";
import { getLocale, translateHolidayName } from "./i18nHelpers";
import { EditIcon, TrashIcon, CopyIcon, DownloadIcon, UploadIcon, CheckIcon, CloseIcon, RepeatIcon, ClockIcon, PinLocationIcon, UserIcon } from "./Icons";

// Kategorie eventów
const EVENT_CATEGORIES = [
  { value: "birthday", emoji: "🎂", label: "Urodziny" },
  { value: "anniversary", emoji: "💍", label: "Rocznica" },
  { value: "holiday", emoji: "🎉", label: "Święto" },
  { value: "reminder", emoji: "🔔", label: "Przypomnienie" },
];

function getEventCategoryEmoji(cat) {
  return EVENT_CATEGORIES.find((c) => c.value === cat)?.emoji || "📅";
}

function getEventCategoryLabel(cat) {
  return EVENT_CATEGORIES.find((c) => c.value === cat)?.label || "Inne";
}

// Konwertuje datę na string YYYY-MM-DD
function toDateStr(d) {
  if (!d) return new Date().toISOString().slice(0, 10);
  if (typeof d === "string") return d.slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default function SchedulePanel({
  api,
  headers,
  entries,
  setEntries,
  selectedDate,
  onDateSelect,
  onToast,
  enqueueRequest,
  freeDays = [],
  setFreeDays,
  recurringEvents = [],
}) {
  const { t, language } = useLanguage();
  const locale = getLocale(language);

  // Stany formularza
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [lecturer, setLecturer] = useState("");
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("09:30");
  const [isRecurring, setIsRecurring] = useState(true);
  const [dayOfWeek, setDayOfWeek] = useState(0);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [manualEntryDate, setManualEntryDate] = useState("");
  const [copyModal, setCopyModal] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editLecturer, setEditLecturer] = useState("");
  const [editStartTime, setEditStartTime] = useState("");
  const [editEndTime, setEditEndTime] = useState("");

  const selectedStr = selectedDate instanceof Date
    ? selectedDate.toISOString().slice(0, 10)
    : String(selectedDate).slice(0, 10);

  useEffect(() => {
    setManualEntryDate(selectedStr);
  }, [selectedStr]);

  // Pobiera wpisy dla wybranego dnia + wirtualne z recurring
  const dayEntries = useMemo(() => {
    const dayEntries = entries.filter((e) => e.entry_date === selectedStr);
    const virtual = toVirtualRecurringTasks(recurringEvents, selectedStr, dayEntries);
    return [...dayEntries, ...virtual].sort((a, b) => {
      if (a.isRecurringVirtual && !b.isRecurringVirtual) return -1;
      if (!a.isRecurringVirtual && b.isRecurringVirtual) return 1;
      if (a.isRecurringVirtual && b.isRecurringVirtual) return 0;
      return String(a.start_time || "").localeCompare(String(b.start_time || ""));
    });
  }, [entries, selectedStr, recurringEvents]);

  const sortedDayEntries = dayEntries;

  // Dodaje nowy wpis do planu
  const addEntry = () => {
    if (!title.trim()) {
      onToast("Podaj nazwę zajęć");
      return;
    }
    if (isRecurring && !startDate) {
      onToast("Podaj datę rozpoczęcia dla zajęć cyklicznych");
      return;
    }
    if (!isRecurring && !manualEntryDate) {
      onToast("Podaj datę zajęć");
      return;
    }

    // Tworzymy optymistyczny wpis
    const tempId = `temp-${Date.now()}`;
    const tempEntry = {
      id: tempId,
      title,
      location,
      lecturer,
      start_time: startTime,
      end_time: endTime,
      entry_date: isRecurring ? null : manualEntryDate,
      is_recurring: isRecurring,
      day_of_week: isRecurring ? dayOfWeek : null,
      start_date: isRecurring ? startDate : null,
      end_date: isRecurring && endDate ? endDate : null,
      completed: false,
      isOptimistic: true,
    };
    setEntries(prev => [...prev, tempEntry]);

    // Reset formularza
    setTitle("");
    setLocation("");
    setLecturer("");
    setStartDate("");
    setEndDate("");
    setManualEntryDate(selectedStr);
    setShowAdd(false);

    enqueueRequest(async () => {
      try {
        const payload = {
          title,
          location,
          lecturer,
          start_time: startTime,
          end_time: endTime,
          is_recurring: isRecurring,
          day_of_week: isRecurring ? dayOfWeek : null,
          entry_date: isRecurring ? null : manualEntryDate,
          start_date: isRecurring ? startDate : null,
          end_date: isRecurring && endDate ? endDate : null,
        };
        const res = await axios.post(`${api}/schedule`, payload, { headers });
        const newEntries = Array.isArray(res.data) ? res.data : [res.data];

        setEntries(prev => {
          const filtered = prev.filter(e => e.id !== tempId);
          return [...filtered, ...newEntries];
        });

        onToast(t("scheduleAddedToast", { count: newEntries.length }));
      } catch (err) {
        setEntries(prev => prev.filter(e => e.id !== tempId));
        onToast(err.response?.data?.detail || "Błąd dodawania");
      }
    });
  };

  // Usuwa wpis
  const deleteEntry = (entry) => {
    enqueueRequest(async () => {
      try {
        await axios.delete(`${api}/schedule/${entry.id}`, { headers });
        setEntries((prev) => prev.filter((e) => e.id !== entry.id));
        onToast(t("scheduleDeletedToast"));
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd usuwania");
      }
    });
  };

  // Rozpoczyna edycję
  const startEdit = (entry) => {
    setEditingId(entry.id);
    setEditTitle(entry.title);
    setEditLocation(entry.location || "");
    setEditLecturer(entry.lecturer || "");
    setEditStartTime(entry.start_time);
    setEditEndTime(entry.end_time);
  };

  // Zapisuje edycję
  const saveEdit = async () => {
    if (!editTitle.trim()) {
      onToast("Podaj nazwę zajęć");
      return;
    }

    const original = entries.find(e => e.id === editingId);
    if (!original) return;

    const timeChanged = (editStartTime !== original.start_time) || (editEndTime !== original.end_time);

    // Automatyczne ukończenie jeśli czas minął
    let newCompleted = original.completed;
    if (timeChanged) {
      const today = new Date().toISOString().slice(0, 10);
      const now = new Date();
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const [h, m] = editEndTime.split(":").map(Number);
      const endMinutes = h * 60 + m;

      if (original.entry_date < today) {
        newCompleted = true;
      } else if (original.entry_date === today) {
        newCompleted = endMinutes <= nowMinutes;
      } else if (original.entry_date > today) {
        newCompleted = false;
      }
    }

    enqueueRequest(async () => {
      try {
        await axios.patch(`${api}/schedule/${editingId}`, {
          title: editTitle,
          location: editLocation,
          lecturer: editLecturer,
          start_time: editStartTime,
          end_time: editEndTime,
          completed: newCompleted
        }, { headers });

        const res = await axios.get(`${api}/schedule`, { headers });
        setEntries(res.data);
        setEditingId(null);
        onToast(t("scheduleUpdatedToast"));
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd aktualizacji");
      }
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditTitle("");
    setEditLocation("");
    setEditLecturer("");
    setEditStartTime("");
    setEditEndTime("");
  };

  // Eksportuje plan do pliku
  const handleExport = async () => {
    try {
      const res = await axios.post(`${api}/schedule/export`, {}, { headers });
      const blob = new Blob([res.data.content], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.data.filename;
      a.click();
      URL.revokeObjectURL(url);
      onToast("📥 Wyeksportowano plan zajęć");
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd eksportu");
    }
  };

  // Importuje plan z pliku
  const handleImport = async (file) => {
    if (!file) {
      onToast("Wybierz plik do importu");
      return;
    }

    const text = await file.text();
    const entries = [];
    const lines = text.split("\n");
    let currentEntry = null;

    for (const line of lines) {
      if (line === "[ENTRY]") {
        currentEntry = {};
      } else if (currentEntry && line.includes(":")) {
        const [key, ...valueParts] = line.split(":");
        const value = valueParts.join(":").trim();
        currentEntry[key] = value;
      } else if (line === "" && currentEntry) {
        entries.push(currentEntry);
        currentEntry = null;
      }
    }
    if (currentEntry) entries.push(currentEntry);

    if (entries.length === 0) {
      onToast("Nie znaleziono żadnych wpisów w pliku");
      return;
    }

    const validEntries = entries.filter(e => e.title && e.title.trim());

    try {
      const res = await axios.post(`${api}/schedule/import`, { entries: validEntries }, { headers });
      const entriesRes = await axios.get(`${api}/schedule`, { headers });
      setEntries(entriesRes.data);
      setShowImport(false);
      onToast(`📤 Zaimportowano ${res.data.imported} wpisów`);
      if (res.data.errors.length > 0) {
        onToast(`Błędy: ${res.data.errors.slice(0, 3).join(", ")}`);
      }
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd importu");
    }
  };

  // Usuwa wszystkie nieukończone wpisy
  const handleDeleteAll = () => {
    const unfinished = entries.filter(e => !e.completed);
    if (unfinished.length === 0) {
      onToast("Brak nieukończonych zajęć do usunięcia");
      return;
    }
    if (!window.confirm(`Czy na pewno chcesz usunąć ${unfinished.length} nieukończonych zajęć?`)) {
      return;
    }
    enqueueRequest(async () => {
      try {
        const deletePromises = unfinished.map((entry) =>
          axios.delete(`${api}/schedule/${entry.id}`, { headers })
        );
        await Promise.all(deletePromises);
        setEntries((prev) => prev.filter((e) => e.completed));
        onToast(t("scheduleDeletedAllToast", { count: unfinished.length }));
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd usuwania planu");
      }
    });
  };

  // Kopiuje wpis na inny dzień
  const copySchedule = async (entryId, targetDate) => {
    const original = entries.find(e => e.id === entryId);
    if (!original) return;

    enqueueRequest(async () => {
      try {
        await axios.post(`${api}/schedule`, {
          title: original.title,
          location: original.location || "",
          lecturer: original.lecturer || "",
          start_time: original.start_time,
          end_time: original.end_time,
          entry_date: targetDate,
          is_recurring: false,
        }, { headers });

        const res = await axios.get(`${api}/schedule`, { headers });
        setEntries(res.data);
        setCopyModal(null);
        onToast(t("scheduleCopiedToast"));
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd kopiowania");
      }
    });
  };

  return (
    <div className="module-panel schedule-panel">
      {/* Wspólny kalendarz */}
      <SharedCalendar
        items={entries}
        selectedDate={selectedDate}
        onDateSelect={onDateSelect}
        matchItemToDate={(item, dateStr) => item.entry_date === dateStr}
        getItemLabel={(item) => item.title}
        isItemCompleted={(item) => item.completed === true}
        renderItemMeta={(item) => (
          <div className="task-meta">
            <span className="badge category"><ClockIcon size={12} /> {item.start_time}-{item.end_time}</span>
            {item.is_recurring && <span className="badge category"><RepeatIcon size={12} /> {getWeekdaysLong()[item.day_of_week]}</span>}
            {item.location && <span className="badge category"><PinLocationIcon size={12} /> {item.location}</span>}
            {item.lecturer && <span className="badge category"><UserIcon size={12} /> {item.lecturer}</span>}
            {item.completed && <span className="badge exp"><CheckIcon size={11} /> {t("completed")}</span>}
          </div>
        )}
        onItemDelete={deleteEntry}
        sectionTitle={`📚 ${t("scheduleCalendarTitle")}`}
        emptyLabel={t("scheduleEmpty")}
        itemNoun={t("scheduleEntries")}
        collapsedStorageKey="questdo-schedule-calendar-collapsed"
        defaultCollapsed={false}
        freeDays={freeDays}
        recurringEvents={recurringEvents}
        freeDayManager={setFreeDays && (
          <FreeDayManager
            freeDays={freeDays}
            setFreeDays={setFreeDays}
            selectedDate={selectedDate}
            api={api}
            headers={headers}
            onToast={onToast}
            enqueueRequest={enqueueRequest}
          />
        )}
      />

      {/* Lista wpisów dla wybranego dnia */}
      <div className="day-tasks-panel">
        <div className="tasks-header">
          <h3>
            {t("scheduleTitle")} - {new Date(`${selectedStr}T12:00:00`).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}
            {(() => {
              const freeDay = freeDays.find(fd => fd.date === selectedStr);
              const holidayName = translateHolidayName(freeDay?.notes, language);
              return holidayName && (
                <span className="tasks-holiday-note">
                  {' '}· <strong>{holidayName}</strong>
                </span>
              );
            })()}
          </h3>
          <div className="import-export-buttons">
            <button type="button" className="icon-btn" onClick={handleExport} title={t("exportSchedule")}><DownloadIcon size={15} /></button>
            <button type="button" className="icon-btn" onClick={() => setShowImport(!showImport)} title={t("importSchedule")}><UploadIcon size={15} /></button>
            <button type="button" className="danger-btn danger-btn--inline" onClick={handleDeleteAll} title={t("deleteUnfinished")}><TrashIcon size={14} /> {t("deleteUnfinished")}</button>
          </div>
        </div>

        {sortedDayEntries.length === 0 && <p className="empty">{t("scheduleEmptyList")}</p>}

        {sortedDayEntries.map((entry) => {
          const editing = editingId === entry.id;
          const isVirtual = entry.isRecurringVirtual;

          // Wirtualne wydarzenia z recurring
          if (isVirtual) {
            return (
              <div key={entry.id} className="task-card event schedule-card virtual-event">
                <div className="task-check event-indicator">{getEventCategoryEmoji(entry.event_category || 'reminder')}</div>
                <div className="task-info">
                  <h4><span className="event-mark">{getEventCategoryEmoji(entry.event_category || 'reminder')} </span>{entry.title}</h4>
                  <div className="task-meta">
                    <span className="badge event-type">{getEventCategoryLabel(entry.event_category || 'reminder')}</span>
                  </div>
                </div>
              </div>
            );
          }

          return (
            <div key={entry.id} className={`task-card medium schedule-card ${entry.completed ? "done" : ""}`}>
              {editing ? (
                // Tryb edycji
                <div className="edit-mode">
                  <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} placeholder={t("scheduleNamePlaceholder")} />
                  <input value={editLocation} onChange={(e) => setEditLocation(e.target.value)} placeholder={t("scheduleRoomPlaceholder")} />
                  <input value={editLecturer} onChange={(e) => setEditLecturer(e.target.value)} placeholder={t("scheduleTeacherPlaceholder")} />
                  <div className="add-task-meta">
                    <TimePicker value={editStartTime} onChange={setEditStartTime} label={`${t("scheduleStart")}:`} />
                    <TimePicker value={editEndTime} onChange={setEditEndTime} label={`${t("scheduleEnd")}:`} />
                  </div>
                  <button type="button" className="save-mini" onClick={saveEdit}><CheckIcon size={13} /></button>
                  <button type="button" className="cancel-mini" onClick={cancelEdit}><CloseIcon size={13} /></button>
                </div>
              ) : (
                // Widok normalny
                <>
                  <div className="task-info">
                    <h4 className={entry.completed ? "done" : ""}>{entry.title}</h4>
                    <div className="task-meta">
                      <span className="badge category"><ClockIcon size={12} /> {entry.start_time}-{entry.end_time}</span>
                      {entry.is_recurring && <span className="badge category"><RepeatIcon size={12} /> {getWeekdaysLong()[entry.day_of_week]}</span>}
                      {entry.location && <span className="badge category"><PinLocationIcon size={12} /> {entry.location}</span>}
                      {entry.lecturer && <span className="badge category"><UserIcon size={12} /> {entry.lecturer}</span>}
                      {entry.completed && <span className="badge exp"><CheckIcon size={12} /> {t("completed")}</span>}
                    </div>
                  </div>
                  <div className="task-actions">
                    <button type="button" className="icon-btn" onClick={() => startEdit(entry)} title={t("edit")}><EditIcon size={14} /></button>
                    <button type="button" className="icon-btn" onClick={() => setCopyModal({ entryId: entry.id, targetDate: toDateStr(new Date()) })} title={t("copy")}><CopyIcon size={14} /></button>
                    <button type="button" className="icon-btn delete" onClick={() => deleteEntry(entry)}><TrashIcon size={14} /></button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Modal importu */}
      {showImport && (
        <div className="add-task">
          <h3>📤 {t("importSchedule")}</h3>
          <input
            type="file"
            accept=".txt"
            onChange={(e) => {
              const file = e.target.files[0];
              if (file) {
                handleImport(file);
              }
            }}
          />
          <div className="row">
            <button type="button" className="cancel-btn" onClick={() => setShowImport(false)}>{t("cancel")}</button>
          </div>
        </div>
      )}

      {/* Modal kopiowania */}
      {copyModal && (
        <div className="add-task">
          <h3><CopyIcon size={14} /> {t("copy")}</h3>
          <DatePicker value={copyModal.targetDate} onChange={(date) => setCopyModal({ ...copyModal, targetDate: date })} label={t("targetDate")} />
          <div className="row">
            <button type="button" className="add-task-btn" onClick={() => copySchedule(copyModal.entryId, copyModal.targetDate)}>{t("copy")}</button>
            <button type="button" className="cancel-btn" onClick={() => setCopyModal(null)}>{t("cancel")}</button>
          </div>
        </div>
      )}

      {/* Formularz dodawania */}
      {!showAdd ? (
        <button type="button" className="add-task-btn" onClick={() => setShowAdd(true)}>+ {t("addToSchedule")}</button>
      ) : (
        <div className="add-task">
          <h3>{t("scheduleAddTitle")}</h3>
          <input placeholder={t("scheduleNamePlaceholder")} value={title} onChange={(e) => setTitle(e.target.value)} />
          <input placeholder={t("scheduleRoomPlaceholder")} value={location} onChange={(e) => setLocation(e.target.value)} />
          <input placeholder={t("scheduleTeacherPlaceholder")} value={lecturer} onChange={(e) => setLecturer(e.target.value)} />
          <div className="add-task-meta">
            <TimePicker value={startTime} onChange={setStartTime} label={`${t("scheduleStart")}:`} />
            <TimePicker value={endTime} onChange={setEndTime} label={`${t("scheduleEnd")}:`} />
          </div>
          <label className="important-toggle">
            <input type="checkbox" checked={isRecurring} onChange={(e) => setIsRecurring(e.target.checked)} />
            <span>{t("tabRecurring")} ({t("everyWeek")})</span>
          </label>
          {isRecurring ? (
            <>
              <select value={dayOfWeek} onChange={(e) => setDayOfWeek(Number(e.target.value))}>
                {getWeekdaysLong().map((day, idx) => (
                  <option key={day} value={idx}>{day}</option>
                ))}
              </select>
              <DatePicker value={startDate} onChange={setStartDate} label={t("recurringStartDate")} />
              <DatePicker value={endDate} onChange={setEndDate} label={t("recurringEndDate")} />
            </>
          ) : (
            <DatePicker value={manualEntryDate} onChange={setManualEntryDate} label={t("dueDate")} />
          )}
          <div className="row">
            <button type="button" className="add-task-btn" onClick={addEntry}>{t("addToSchedule")}</button>
            <button type="button" className="cancel-btn" onClick={() => setShowAdd(false)}>{t("cancel")}</button>
          </div>
        </div>
      )}
    </div>
  );
}