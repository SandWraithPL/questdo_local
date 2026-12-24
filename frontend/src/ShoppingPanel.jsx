// Panel listy zakupów - zarządzanie produktami i historią (tryb lokalny)
import { useMemo, useState, useEffect } from "react";
import axios from "axios";
import { applyUserFromResponse, validateQuantity, isValidQtyInput } from "./helpers";
import { useEditItem } from "./hooks/useEditItem";
import { useLanguage } from "./i18n.jsx";

// Formatuje kwotę na polski format (np. 10,50 zł)
function formatMoney(value) {
  const num = Number(value || 0);
  const formatted = num.toFixed(2).replace(".", ",");
  return `${formatted} zł`;
}

function formatQuantity(value) {
  if (!value) return "";
  return value.replace(".", ",");
}

// Kategorie produktów
const SHOPPING_CATEGORIES = [
  { value: "veggies", emoji: "🥦", label: "Warzywa" },
  { value: "fruits", emoji: "🍎", label: "Owoce" },
  { value: "dairy", emoji: "🥛", label: "Nabiał" },
  { value: "bread", emoji: "🍞", label: "Pieczywo" },
  { value: "meat", emoji: "🥩", label: "Mięso" },
  { value: "drinks", emoji: "🧃", label: "Napoje" },
  { value: "chemicals", emoji: "🧴", label: "Chemia" },
  { value: "sweets", emoji: "🍫", label: "Słodycze" },
  { value: "other", emoji: "📦", label: "Inne" },
];

function getCategory(cat) {
  return SHOPPING_CATEGORIES.find((c) => c.value === cat) || SHOPPING_CATEGORIES[8];
}

// Tworzy odznakę z ceną produktu
function formatPriceBadge(item) {
  if (!(item.price > 0)) return null;
  const qty = item.quantity ? `${formatQuantity(item.quantity)} ${item.unit || "szt"} × ${formatMoney(item.price)} = ${formatMoney((parseFloat(item.quantity) || 0) * item.price)}` : formatMoney(item.price);
  return <span className="badge category">💰 {qty}</span>;
}

function handleQtyInput(value, unit, setter) {
  if (isValidQtyInput(value, unit)) setter(value);
}

function formatLocalDateTime(dateString) {
  const date = new Date(dateString);
  return date.toLocaleDateString("pl-PL", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

// GŁÓWNY KOMPONENT
export default function ShoppingPanel({
  api,
  headers,
  items,
  setItems,
  onUserUpdate,
  onToast,
  enqueueRequest,
}) {
  const { t } = useLanguage();

  // Stany formularza dodawania
  const [name, setName] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("szt");
  const [category, setCategory] = useState("other");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState([]);
  const [selectedHistory, setSelectedHistory] = useState(null);
  const [historyDetail, setHistoryDetail] = useState(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [editPrice, setEditPrice] = useState("");
  const [summary, setSummary] = useState(null);
  const [defaultCategory, setDefaultCategory] = useState("other");
  const [showDefaultImport, setShowDefaultImport] = useState(false);

  // Zapisuje edytowany produkt
  const saveItem = async (id, form) => {
    if (!form.name?.trim()) return;
    if (!validateQuantity(form.qty, form.unit, onToast)) return;

    enqueueRequest(async () => {
      try {
        const res = await axios.patch(`${api}/shopping/${id}`, {
          name: form.name,
          quantity: form.qty.replace(",", "."),
          unit: form.unit,
          category: form.cat,
          price: parseFloat(form.price) || 0,
        }, { headers });
        setItems((prev) => prev.map((i) => (i.id === id ? res.data.item : i)));
        await loadSummary();
        onToast("✅ Zapisano");
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd zapisu");
      }
    });
  };

  const { editingId, editForm, setEditForm, startEdit, cancelEdit, saveEdit } = useEditItem(saveItem);

  // Statystyki
  const boughtCount = items.filter((i) => i.bought).length;
  const leftCount = items.length - boughtCount;
  const percent = items.length ? Math.round((boughtCount / items.length) * 100) : 0;

  // Filtrowanie produktów
  const filtered = useMemo(() => {
    let list = items;
    if (filter === "bought") list = list.filter((i) => i.bought);
    if (filter === "unbought") list = list.filter((i) => !i.bought);
    if (search.trim()) {
      const s = search.toLowerCase();
      list = list.filter((i) => i.name.toLowerCase().includes(s) || getCategory(i.category).label.toLowerCase().includes(s));
    }
    return list;
  }, [items, filter, search]);

  // Ładuje podsumowanie finansowe
  const loadSummary = async () => {
    try {
      const res = await axios.get(`${api}/shopping/summary`, { headers });
      setSummary(res.data);
    } catch {}
  };

  // Ładuje listę zakupów
  const loadShoppingItems = async () => {
    try {
      const res = await axios.get(`${api}/shopping`, { headers });
      setItems(res.data);
      await loadSummary();
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd ładowania listy");
    }
  };

  // Ładuje dane przy starcie
  useEffect(() => {
    loadShoppingItems();
    loadDefaultCategory();
  }, []);

  // Ładuje domyślną kategorię użytkownika
  const loadDefaultCategory = async () => {
    try {
      const res = await axios.get(`${api}/settings/default-category`, { headers });
      setDefaultCategory(res.data.category || "other");
      setCategory(res.data.category || "other");
    } catch {}
  };

  // Dodaje produkt do listy
  const addItem = () => {
    if (!name.trim()) {
      onToast("Podaj nazwę produktu");
      return;
    }
    if (!validateQuantity(qty, unit, onToast)) return;

    enqueueRequest(async () => {
      try {
        const payload = {
          name,
          quantity: qty.replace(",", "."),
          unit,
          category,
          price: parseFloat(editPrice) || 0,
        };

        await axios.post(`${api}/shopping`, payload, { headers });
        await loadShoppingItems();

        setName("");
        setQty("");
        setUnit("szt");
        setCategory(defaultCategory);
        setEditPrice("");
        setShowSuggestions(false);
        setSuggestions([]);

        onToast("✅ Dodano do listy zakupów");
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd dodawania");
      }
    });
  };

  // Przełącza status kupiony/niekupiony
  const toggleBought = (item) => {
    const newBought = !item.bought;

    enqueueRequest(async () => {
      try {
        await axios.patch(`${api}/shopping/${item.id}`, { bought: newBought }, { headers });
        await loadShoppingItems();

        if (newBought) {
          onToast("🛒 Kupione!");
        } else {
          onToast("↩️ Cofnięto zakup");
        }
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd aktualizacji");
      }
    });
  };

  // Usuwa produkt
  const deleteItem = (item) => {
    enqueueRequest(async () => {
      try {
        const res = await axios.delete(`${api}/shopping/${item.id}`, { headers });
        await loadShoppingItems();
        applyUserFromResponse(res.data, onUserUpdate);
        await loadSummary();
        onToast("🗑️ Usunięto produkt");
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd usuwania");
      }
    });
  };

  // Rozpoczyna edycję produktu
  const startEditItem = (item) => {
    startEdit(item, {
      name: item.name,
      qty: item.quantity || "",
      unit: item.unit || "szt",
      cat: item.category || "other",
      price: item.price ? String(item.price) : "",
    });
  };

  // Usuwa wszystkie kupione produkty
  const clearBought = () => {
    enqueueRequest(async () => {
      try {
        await axios.delete(`${api}/shopping/bought/clear`, { headers });
        await loadShoppingItems();
        await loadSummary();
        onToast("🗑️ Usunięto kupione produkty");
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd czyszczenia");
      }
    });
  };

  // Ładuje historię zakupów
  const loadHistory = async () => {
    try {
      const res = await axios.get(`${api}/shopping/history`, { headers });
      setHistory(res.data);
      setShowHistory(true);
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd ładowania historii");
    }
  };

  // Wyświetla szczegóły historii
  const viewHistoryDetail = async (historyId) => {
    try {
      const res = await axios.get(`${api}/shopping/history/${historyId}`, { headers });
      setHistoryDetail(res.data);
      setSelectedHistory(historyId);
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd ładowania szczegółów");
    }
  };

  // Eksportuje historię zakupów do pliku
  const exportHistory = async (historyId) => {
    try {
      const res = await axios.post(`${api}/shopping/history/export?history_id=${historyId}`, {}, { headers });
      const blob = new Blob([res.data.content], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.data.filename;
      a.click();
      URL.revokeObjectURL(url);
      onToast("📥 Wyeksportowano listę zakupów");
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd eksportu");
    }
  };

  // Eksportuje domyślne artykuły do pliku
  const exportDefaultArticles = async () => {
    try {
      const res = await axios.post(`${api}/default-articles/export`, {}, { headers });
      const blob = new Blob([res.data.content], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.data.filename;
      a.click();
      URL.revokeObjectURL(url);
      onToast("📥 Wyeksportowano domyślne artykuły");
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd eksportu");
    }
  };

  // Importuje domyślne artykuły z pliku
  const importDefaultArticles = async (file) => {
    if (!file) {
      onToast("Wybierz plik do importu");
      return;
    }

    const text = await file.text();
    const entries = [];
    const lines = text.split("\n");
    let currentEntry = null;

    for (const line of lines) {
      if (line === "[ARTICLE]") {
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
      onToast("Nie znaleziono żadnych artykułów w pliku");
      return;
    }

    const validEntries = entries.filter(e => e.name && e.name.trim());

    try {
      const res = await axios.post(`${api}/default-articles/import`, { entries: validEntries }, { headers });
      onToast(`📤 Zaimportowano ${res.data.imported} artykułów`);
      if (res.data.errors.length > 0) {
        onToast(`Błędy: ${res.data.errors.slice(0, 3).join(", ")}`);
      }
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd importu");
    }
  };

  // Usuwa historię
  const deleteHistory = async (historyId, canEdit) => {
    if (!canEdit) {
      onToast("Nie można usunąć tej listy (minęło więcej niż 24h)");
      return;
    }
    try {
      await axios.delete(`${api}/shopping/history/${historyId}`, { headers });
      setHistory((prev) => prev.filter((h) => h.id !== historyId));
      if (selectedHistory === historyId) {
        setSelectedHistory(null);
        setHistoryDetail(null);
      }
      onToast("🗑️ Usunięto z historii");
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd usuwania");
    }
  };

  // Wczytuje listę z historii
  const loadFromHistory = async (historyId) => {
    try {
      const res = await axios.post(`${api}/shopping/history/${historyId}/load`, {}, { headers });
      setItems((prev) => [...res.data.items, ...prev]);
      if (res.data.deleted_history) {
        setHistory((prev) => prev.filter((h) => h.id !== historyId));
        onToast("📋 Wczytano listę z historii (edycja możliwa)");
      } else {
        onToast("📋 Wczytano listę jako szablon");
      }
      setShowHistory(false);
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd wczytywania");
    }
  };

  // Wyszukuje domyślne artykuły
  const searchDefaultArticles = async (query) => {
    if (query.length < 2) {
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }
    try {
      const res = await axios.get(`${api}/default-articles/search`, { headers, params: { q: query } });
      setSuggestions(res.data);
      setShowSuggestions(res.data.length > 0);
    } catch (err) {}
  };

  // Wybiera sugerowany artykuł
  const selectSuggestion = (suggestion) => {
    setName(suggestion.name);
    setQty("");
    setUnit(suggestion.unit || "szt");
    setCategory(suggestion.category || "other");
    setEditPrice(suggestion.default_price ? String(suggestion.default_price) : "");
    setShowSuggestions(false);
    setSuggestions([]);
  };

  // Zaznacza wszystkie produkty jako kupione
  const selectAll = () => {
    setItems((prev) => prev.map((i) => ({ ...i, bought: true })));
    enqueueRequest(async () => {
      try {
        for (const item of items) {
          if (!item.bought) {
            await axios.patch(`${api}/shopping/${item.id}`, { bought: true }, { headers });
          }
        }
        const res = await axios.get(`${api}/shopping`, { headers });
        setItems(res.data);
        onToast("✅ Zaznaczono wszystkie produkty");
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd zaznaczania");
      }
    });
  };

  // Kończy listę zakupów i zapisuje w historii
  const completeShoppingList = async () => {
    const boughtItems = items.filter((i) => i.bought);
    if (boughtItems.length === 0) {
      onToast("Brak kupionych produktów do zapisania");
      return;
    }
    try {
      const itemsJson = JSON.stringify(boughtItems);
      const payload = {
        items_json: itemsJson,
        total_items: boughtItems.length,
        total_spent: boughtItems.reduce((sum, i) => sum + ((parseFloat(i.quantity) || 0) * (i.price || 0)), 0),
        notes: "",
        is_template: false
      };
      await axios.post(`${api}/shopping/history`, payload, { headers });
      await axios.delete(`${api}/shopping/bought/clear`, { headers });
      setItems((prev) => prev.filter((i) => !i.bought));
      await loadSummary();
      onToast("💾 Lista zapisana w historii");
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd zapisu historii");
    }
  };

  return (
    <div className="module-panel shopping-panel">
      {/* Nagłówek listy zakupów */}
      <div className="shopping-header">
        <h3>🛒 Lista zakupów</h3>
      </div>

      {/* Podsumowanie finansowe */}
      {summary && (
        <div className="earnings-summary">
          <div className="earnings-stat">
            <span className="earnings-stat-label">Lista</span>
            <strong>{formatMoney(summary.current_list ?? 0)}</strong>
          </div>
          <div className="earnings-stat">
            <span className="earnings-stat-label">Dzień</span>
            <strong>{formatMoney(Object.values(summary.by_day ?? {}).slice(-1)[0] ?? 0)}</strong>
          </div>
          <div className="earnings-stat">
            <span className="earnings-stat-label">Tydzień</span>
            <strong>{formatMoney(Object.values(summary.by_week ?? {}).slice(-1)[0] ?? 0)}</strong>
          </div>
          <div className="earnings-stat">
            <span className="earnings-stat-label">Miesiąc</span>
            <strong>{formatMoney(Object.values(summary.by_month ?? {}).slice(-1)[0] ?? 0)}</strong>
          </div>
          <div className="earnings-stat muted">
            <span className="earnings-stat-label">Łącznie</span>
            <strong>{formatMoney(summary.all_time ?? 0)}</strong>
          </div>
        </div>
      )}

      {/* Formularz dodawania produktu */}
      <div className="add-task">
        <h3>🛒 Dodaj produkt</h3>
        <div className="form-row-inline">
          <div style={{ position: "relative", flex: 1 }}>
            <input
              placeholder="Nazwa (wymagane)"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                searchDefaultArticles(e.target.value);
              }}
              onKeyDown={(e) => e.key === "Enter" && addItem()}
            />
            {/* Lista sugestii z domyślnych artykułów */}
            {showSuggestions && suggestions.length > 0 && (
              <div className="suggestions-dropdown">
                {suggestions.map((s) => (
                  <div key={s.id} className="suggestion-item" onClick={() => selectSuggestion(s)}>
                    <span>{s.name}</span>
                    <span className="suggestion-price">{s.default_price > 0 ? formatMoney(s.default_price) : ""}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <input
            className="input-small"
            placeholder="Ilość"
            value={qty}
            onChange={(e) => handleQtyInput(e.target.value, unit, setQty)}
          />
          <select value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="szt">szt.</option>
            <option value="kg">kg</option>
            <option value="l">l</option>
          </select>
          <input className="input-small" placeholder="Cena jedn. (zł)" value={editPrice} onChange={(e) => setEditPrice(e.target.value)} type="number" step="0.01" min="0" />
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {SHOPPING_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>{c.emoji} {c.label}</option>
            ))}
          </select>
        </div>
        <button type="button" className="add-task-btn" onClick={addItem}>+ Dodaj do listy</button>
      </div>

      {/* Wyszukiwarka */}
      <input className="search-input" placeholder="🔍 Szukaj produktu..." value={search} onChange={(e) => setSearch(e.target.value)} />

      {/* Przyciski akcji */}
      <div className="import-export-row">
        <button type="button" className="icon-btn history-btn" onClick={selectAll} title={t("selectAll")}>✅ {t("selectAll")}</button>
        <button type="button" className="icon-btn history-btn" onClick={loadHistory} title={t("historyList")}>📜 {t("historyList")}</button>
        <button type="button" className="icon-btn save-history-btn" onClick={completeShoppingList} title={t("completeList")}>💾 {t("completeList")}</button>
        <button type="button" className="icon-btn" onClick={exportDefaultArticles} title={t("exportDefault")}>📥</button>
        <button type="button" className="icon-btn" onClick={() => setShowDefaultImport(!showDefaultImport)} title="Importuj domyślne artykuły">📤</button>
      </div>

      {/* Filtry i statystyki */}
      <div className="stats-bar">
        <div className="filter-group">
          {[
            { id: "all", label: t("filterAll") },
            { id: "unbought", label: t("filterUnbought") },
            { id: "bought", label: t("filterBought") },
          ].map((f) => (
            <button key={f.id} type="button" className={`filter-btn ${filter === f.id ? "active" : ""}`} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>
        <div className="stats-counter">
          <span>Wszystkich: <strong>{items.length}</strong></span>
          <span>Kupionych: <strong>{boughtCount}</strong></span>
          <span>Pozostało: <strong>{leftCount}</strong></span>
        </div>
      </div>

      {/* Pasek postępu */}
      {items.length > 0 && (
        <div className="progress-wrap">
          <div className="progress-bar"><div className="progress-fill" style={{ width: `${percent}%` }} /></div>
          <span>{percent}% ukończone</span>
        </div>
      )}

      {/* Lista produktów */}
      <div className="product-list">
        {filtered.length === 0 && (
          <p className="empty">{items.length ? "Brak produktów pasujących do filtrów." : "Lista jest pusta. Dodaj pierwszy produkt! 🛒"}</p>
        )}
        {filtered.map((item) => {
          const cat = getCategory(item.category);
          const editing = editingId === item.id;
          return (
            <div key={item.id} className={`task-card shopping-card ${item.bought ? "done" : "easy"}`}>
              <button type="button" className={`task-check ${item.bought ? "checked" : ""}`} onClick={() => toggleBought(item)}>
                {item.bought ? "✓" : ""}
              </button>
              {editing ? (
                // Tryb edycji
                <div className="edit-mode">
                  <input value={editForm.name || ""} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} placeholder="Nazwa" />
                  <input
                    className="input-small"
                    value={editForm.qty || ""}
                    onChange={(e) => handleQtyInput(e.target.value, editForm.unit || "szt", (v) => setEditForm({ ...editForm, qty: v }))}
                    placeholder="Ilość"
                  />
                  <select value={editForm.unit || "szt"} onChange={(e) => setEditForm({ ...editForm, unit: e.target.value })}>
                    <option value="szt">szt.</option>
                    <option value="kg">kg</option>
                    <option value="l">l</option>
                  </select>
                  <input className="input-small" value={editForm.price || ""} onChange={(e) => setEditForm({ ...editForm, price: e.target.value })} placeholder="Cena jedn. (zł)" type="number" step="0.01" min="0" />
                  <select value={editForm.cat || "other"} onChange={(e) => setEditForm({ ...editForm, cat: e.target.value })}>
                    {SHOPPING_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>{c.emoji} {c.label}</option>
                    ))}
                  </select>
                  <button type="button" className="save-mini" onClick={() => saveEdit(item)}>✓</button>
                  <button type="button" className="cancel-mini" onClick={cancelEdit}>✗</button>
                </div>
              ) : (
                // Widok normalny
                <>
                  <div className="task-info">
                    <h4 className={item.bought ? "done" : ""}>{item.name}</h4>
                    <div className="task-meta">
                      {item.quantity && <span className="badge category">{formatQuantity(item.quantity)} {item.unit || "szt"}</span>}
                      <span className="badge category">{cat.emoji} {cat.label}</span>
                      {formatPriceBadge(item)}
                    </div>
                  </div>
                  <div className="task-actions">
                    <button type="button" className="icon-btn" onClick={() => startEditItem(item)} title="Edytuj">✏️</button>
                    <button type="button" className="icon-btn delete" onClick={() => deleteItem(item)} title="Usuń">🗑️</button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Przycisk usuwania kupionych */}
      {boughtCount > 0 && (
        <button type="button" className="danger-btn" onClick={clearBought}>🗑️ Usuń kupione ({boughtCount})</button>
      )}

      {/* Panel historii zakupów */}
      {showHistory && (
        <div className="history-panel">
          <div className="history-header">
            <h3>📜 Historia list zakupów</h3>
            <button type="button" className="icon-btn" onClick={() => setShowHistory(false)}>✕</button>
          </div>
          {history.length === 0 ? (
            <p className="empty">Brak zapisanych list w historii.</p>
          ) : (
            <div className="history-list">
              {history.map((h) => {
                const completedAt = new Date(h.completed_at);
                const now = new Date();
                const hoursSinceCompletion = (now - completedAt) / (1000 * 60 * 60);
                const canEdit = hoursSinceCompletion < 24;

                return (
                  <div key={h.id} className="history-card" style={{ cursor: "pointer" }} onClick={() => viewHistoryDetail(h.id)}>
                    <div className="history-info">
                      <span className="history-date">{formatLocalDateTime(h.completed_at)}</span>
                      <span className="history-count">{h.total_items} produktów</span>
                      <span className="history-total" style={{ color: "#ff8906", fontSize: "0.85rem" }}>
                        💰 {formatMoney(h.total_spent)}
                      </span>
                      {!canEdit && (
                        <span className="badge locked-badge" style={{ marginTop: "4px" }}>🔒 Zablokowane (24h)</span>
                      )}
                    </div>
                    <div className="history-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => loadFromHistory(h.id)}
                        title="Wczytaj listę"
                      >
                        📋
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => exportHistory(h.id)}
                        title="Eksportuj listę"
                      >
                        📥
                      </button>
                      <button
                        type="button"
                        className="icon-btn delete"
                        onClick={() => deleteHistory(h.id, canEdit)}
                        title={canEdit ? "Usuń" : "Nie można usunąć (minęło 24h)"}
                        disabled={!canEdit}
                        style={{ opacity: canEdit ? 1 : 0.5 }}
                      >
                        🗑️
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal importu domyślnych artykułów */}
      {showDefaultImport && (
        <div className="add-task">
          <h3>📤 Importuj domyślne artykuły</h3>
          <input
            type="file"
            accept=".txt"
            onChange={(e) => {
              const file = e.target.files[0];
              if (file) {
                importDefaultArticles(file);
                setShowDefaultImport(false);
              }
            }}
          />
          <div className="row">
            <button type="button" className="cancel-btn" onClick={() => setShowDefaultImport(false)}>Anuluj</button>
          </div>
        </div>
      )}

      {/* Szczegóły wybranej historii */}
      {selectedHistory && historyDetail && (
        <div className="history-detail-panel">
          <div className="history-header">
            <h3>📋 Szczegóły listy z {formatLocalDateTime(historyDetail.completed_at)}</h3>
            <button type="button" className="icon-btn" onClick={() => { setSelectedHistory(null); setHistoryDetail(null); }}>✕</button>
          </div>
          <div className="history-items">
            <div className="history-summary" style={{ marginBottom: "12px", padding: "8px", background: "#2a2a3e", borderRadius: "8px" }}>
              <span>📦 {historyDetail.total_items} produktów</span>
              <span style={{ marginLeft: "16px", color: "#ff8906" }}>💰 {formatMoney(historyDetail.total_spent)}</span>
              {!historyDetail.can_edit && (
                <span className="badge locked-badge" style={{ marginLeft: "16px" }}>🔒 Tylko podgląd (minęło 24h)</span>
              )}
            </div>
            {JSON.parse(historyDetail.items_json).map((item, idx) => {
              const cat = getCategory(item.category);
              return (
                <div key={idx} className="task-card shopping-card done">
                  <div className="task-info">
                    <h4 className="done">{item.name}</h4>
                    <div className="task-meta">
                      {item.quantity && <span className="badge category">{formatQuantity(item.quantity)} {item.unit || "szt"}</span>}
                      <span className="badge category">{cat.emoji} {cat.label}</span>
                      {formatPriceBadge(item)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="history-footer">
            <p>{historyDetail.can_edit ? "✅ Możesz edytować tę listę (mniej niż 24h)" : "🔒 Tylko podgląd (minęło więcej niż 24h)"}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export { SHOPPING_CATEGORIES };