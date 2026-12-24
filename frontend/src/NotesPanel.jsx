// Panel ważnych notatek życiowych (instrukcje, pranie, auto, sprzęt itp.)
import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { useLanguage } from "./i18n.jsx";
import { getLocale } from "./i18nHelpers";
import { ChevronDown, ChevronUp, EditIcon, TrashIcon, CopyIcon, PinIcon, CheckIcon, CloseIcon } from "./Icons";

const NOTE_CATEGORIES = [
  { value: "dom", emoji: "🏠", labelKey: "noteCatDom" },
  { value: "ubrania", emoji: "👕", labelKey: "noteCatUbrania" },
  { value: "auto", emoji: "🚗", labelKey: "noteCatAuto" },
  { value: "sprzet", emoji: "🔧", labelKey: "noteCatSprzet" },
  { value: "zdrowie", emoji: "💊", labelKey: "noteCatZdrowie" },
  { value: "finanse", emoji: "💳", labelKey: "noteCatFinanse" },
  { value: "dokumenty", emoji: "📄", labelKey: "noteCatDokumenty" },
  { value: "inne", emoji: "📌", labelKey: "noteCatInne" },
];

function getNoteCategory(value) {
  return NOTE_CATEGORIES.find((c) => c.value === value) || NOTE_CATEGORIES[NOTE_CATEGORIES.length - 1];
}

function formatUpdatedDate(iso, language = "pl") {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString(getLocale(language), {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function sortNotes(list) {
  return [...list].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return String(b.updated_at || "").localeCompare(String(a.updated_at || "")) || (b.id - a.id);
  });
}

const EMPTY_FORM = {
  title: "",
  category: "inne",
  tags: "",
  content: "",
  pinned: false,
};

export default function NotesPanel({ api, headers, notes, setNotes, onToast }) {
  const { t, language } = useLanguage();
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [expandedId, setExpandedId] = useState(null);
  const [isSaving, setIsSaving] = useState(false);

  const loadNotes = async () => {
    try {
      const res = await axios.get(`${api}/notes`, { headers });
      setNotes(sortNotes(Array.isArray(res.data) ? res.data : []));
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd ładowania notatek");
    }
  };

  useEffect(() => {
    loadNotes();
  }, []);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((n) => {
      if (categoryFilter === "pinned" && !n.pinned) return false;
      if (categoryFilter !== "all" && categoryFilter !== "pinned" && n.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (n.title || "").toLowerCase().includes(q) ||
        (n.content || "").toLowerCase().includes(q) ||
        (n.tags || "").toLowerCase().includes(q)
      );
    });
  }, [notes, search, categoryFilter]);

  const pinnedCount = notes.filter((n) => n.pinned).length;

  const openNewForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
  };

  const openEditForm = (note) => {
    setEditingId(note.id);
    setForm({
      title: note.title || "",
      category: note.category || "inne",
      tags: note.tags || "",
      content: note.content || "",
      pinned: Boolean(note.pinned),
    });
    setShowForm(true);
  };

  const cancelForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  };

  const saveNote = async () => {
    const cleanTitle = form.title.trim();
    if (!cleanTitle) {
      onToast("Podaj tytuł notatki");
      return;
    }
    setIsSaving(true);
    try {
      const payload = {
        title: cleanTitle,
        category: form.category || "inne",
        tags: form.tags.trim(),
        content: form.content.trim(),
        pinned: Boolean(form.pinned),
      };
      if (editingId) {
        const res = await axios.patch(`${api}/notes/${editingId}`, payload, { headers });
        setNotes((prev) => sortNotes(prev.map((n) => (n.id === editingId ? res.data : n))));
        onToast(t("noteUpdated"));
      } else {
        const res = await axios.post(`${api}/notes`, payload, { headers });
        setNotes((prev) => sortNotes([res.data, ...prev]));
        setExpandedId(res.data.id);
        onToast(t("noteSaved"));
      }
      cancelForm();
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd zapisu notatki");
    } finally {
      setIsSaving(false);
    }
  };

  const togglePin = async (note) => {
    try {
      const res = await axios.patch(
        `${api}/notes/${note.id}`,
        { pinned: !note.pinned },
        { headers }
      );
      setNotes((prev) => sortNotes(prev.map((n) => (n.id === note.id ? res.data : n))));
      onToast(res.data.pinned ? t("notePinned") : t("noteUnpinned"));
    } catch (err) {
      onToast(err.response?.data?.detail || "Nie udało się zmienić przypięcia");
    }
  };

  const deleteNote = async (note) => {
    if (!window.confirm(`Usunąć notatkę „${note.title}"?`)) return;
    try {
      await axios.delete(`${api}/notes/${note.id}`, { headers });
      setNotes((prev) => prev.filter((n) => n.id !== note.id));
      if (expandedId === note.id) setExpandedId(null);
      onToast(t("noteDeleted"));
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd usuwania notatki");
    }
  };

  const copyContent = async (note) => {
    const text = note.content ? `${note.title}\n\n${note.content}` : note.title;
    try {
      await navigator.clipboard.writeText(text);
      onToast(t("notesCopied"));
    } catch {
      onToast(t("notesCopyFail"));
    }
  };

  return (
    <div className="module-panel notes-panel">
      {/* Pasek wyszukiwania i dodawania */}
      <div className="recipes-toolbar">
        <input
          className="search-input"
          type="search"
          placeholder={t("notesSearchPlaceholder")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button
          type="button"
          className="add-task-btn recipes-new-btn"
          onClick={() => (showForm && !editingId ? cancelForm() : openNewForm())}
        >
          {showForm && !editingId ? t("cancel") : t("notesNewBtn")}
        </button>
      </div>

      {/* Formularz dodawania / edycji notatki */}
      {showForm && (
        <div className="add-task note-form">
          <h3>{editingId ? t("notesEditTitle") : t("notesNewTitle")}</h3>
          <input
            placeholder={t("notesTitlePlaceholder")}
            value={form.title}
            onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
          />
          <div className="form-row-inline">
            <select
              value={form.category}
              onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
            >
              {NOTE_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>{c.emoji} {t(c.labelKey)}</option>
              ))}
            </select>
            <input
              placeholder={t("notesTagsPlaceholder")}
              value={form.tags}
              onChange={(e) => setForm((prev) => ({ ...prev, tags: e.target.value }))}
            />
            <label className="important-toggle note-pin-toggle">
              <input
                type="checkbox"
                checked={form.pinned}
                onChange={(e) => setForm((prev) => ({ ...prev, pinned: e.target.checked }))}
              />
              <span>{t("notesPin")}</span>
            </label>
          </div>
          <textarea
            placeholder={t("notesContentPlaceholder")}
            rows={6}
            value={form.content}
            onChange={(e) => setForm((prev) => ({ ...prev, content: e.target.value }))}
          />
          <div className="row">
            <button type="button" onClick={saveNote} disabled={isSaving}>
              {isSaving ? <><span className="spinner-xs" /> {t("saving")}</> : editingId ? t("saveChanges") : t("notesSaveBtn")}
            </button>
            <button type="button" className="cancel-btn" onClick={cancelForm}>{t("cancel")}</button>
          </div>
        </div>
      )}

      {/* Filtry kategorii */}
      <div className="notes-filters" role="group" aria-label={t("notesSavedTitle")}>
        <button
          type="button"
          className={`filter-btn ${categoryFilter === "all" ? "active" : ""}`}
          onClick={() => setCategoryFilter("all")}
        >
          {t("allLabel")} ({notes.length})
        </button>
        {pinnedCount > 0 && (
          <button
            type="button"
            className={`filter-btn ${categoryFilter === "pinned" ? "active" : ""}`}
            onClick={() => setCategoryFilter("pinned")}
          >
            {t("notesPinned")} ({pinnedCount})
          </button>
        )}
        {NOTE_CATEGORIES.map((c) => {
          const count = notes.filter((n) => n.category === c.value).length;
          if (count === 0 && categoryFilter !== c.value) return null;
          return (
            <button
              key={c.value}
              type="button"
              className={`filter-btn ${categoryFilter === c.value ? "active" : ""}`}
              onClick={() => setCategoryFilter(c.value)}
            >
              {c.emoji} {t(c.labelKey)} ({count})
            </button>
          );
        })}
      </div>

      {/* Lista notatek */}
      <div className="day-tasks-panel">
        <div className="tasks-header">
          <h3>{t("notesSavedTitle")}</h3>
          <span className="stats-counter">{t("visible")}: <strong>{filteredNotes.length}</strong></span>
        </div>

        {filteredNotes.length === 0 && (
          <div className="empty">
            {notes.length
              ? t("notesNoMatch")
              : t("notesEmpty")}
          </div>
        )}

        <div className="notes-grid">
          {filteredNotes.map((note) => {
            const cat = getNoteCategory(note.category);
            const isExpanded = expandedId === note.id;
            const tagsList = (note.tags || "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            const preview = (note.content || "").trim();
            const isLong = preview.length > 180 || preview.split("\n").length > 3;

            return (
              <article
                key={note.id}
                className={`note-card ${note.pinned ? "is-pinned" : ""}`}
              >
                <div className="note-card-header">
                  <button
                    type="button"
                    className="note-card-title-btn"
                    onClick={() => setExpandedId(isExpanded ? null : note.id)}
                    aria-expanded={isExpanded}
                  >
                    <span className="note-card-title">
                      {note.pinned && <span className="note-pin-mark" aria-hidden="true"><PinIcon size={12} /> </span>}
                      {note.title}
                    </span>
                  </button>
                  <div className="note-card-actions">
                    <button
                      type="button"
                      className={`icon-btn ${note.pinned ? "is-pinned" : ""}`}
                      onClick={() => togglePin(note)}
                      title={note.pinned ? t("notesUnpin") : t("notesPinTop")}
                    >
                      <PinIcon size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => copyContent(note)}
                      title={t("notesCopy")}
                    >
                      <CopyIcon size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => openEditForm(note)}
                      title={t("edit")}
                    >
                      <EditIcon size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn delete"
                      onClick={() => deleteNote(note)}
                      title={t("delete")}
                    >
                      <TrashIcon size={14} />
                    </button>
                  </div>
                </div>

                {preview && (
                  <p
                    className={`note-card-content ${!isExpanded && isLong ? "is-clamped" : ""}`}
                    onClick={() => isLong && setExpandedId(isExpanded ? null : note.id)}
                  >
                    {preview}
                  </p>
                )}

                {isLong && (
                  <button
                    type="button"
                    className="note-expand-link"
                    onClick={() => setExpandedId(isExpanded ? null : note.id)}
                  >
                    <span>{isExpanded ? t("notesCollapse") : t("notesShowAll")}</span>
                    {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                )}

                <div className="note-card-footer">
                  <div className="task-meta">
                    <span className="badge category">{cat.emoji} {t(cat.labelKey)}</span>
                    {tagsList.map((tag) => (
                      <span key={tag} className="badge note-tag">#{tag}</span>
                    ))}
                  </div>
                  {note.updated_at && (
                    <span className="note-updated">{formatUpdatedDate(note.updated_at, language)}</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
