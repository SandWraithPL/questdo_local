// Panel listy zakupow - zarzadzanie produktami i historia (tryb lokalny)
import { useMemo, useState, useEffect } from "react";
import axios from "axios";
import { applyUserFromResponse, validateQuantity, isValidQtyInput } from "./helpers";
import { useEditItem } from "./hooks/useEditItem";
import { useLanguage } from "./i18n.jsx";
import { getLocale } from "./i18nHelpers";
import { EditIcon, TrashIcon, CopyIcon, DownloadIcon, UploadIcon, CheckIcon, CloseIcon, BookIcon, PinIcon } from "./Icons";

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

// Kategorie produktów (z tłumaczeniami PL / EN / ES)
const SHOPPING_CAT_LABELS = {
  veggies: { pl: "Warzywa", en: "Vegetables", es: "Verduras" },
  fruits: { pl: "Owoce", en: "Fruits", es: "Frutas" },
  dairy: { pl: "Nabiał", en: "Dairy", es: "Lácteos" },
  bread: { pl: "Pieczywo", en: "Bakery", es: "Panadería" },
  meat: { pl: "Mięso", en: "Meat", es: "Carne" },
  drinks: { pl: "Napoje", en: "Drinks", es: "Bebidas" },
  chemicals: { pl: "Chemia", en: "Household", es: "Limpieza" },
  sweets: { pl: "Słodycze", en: "Sweets", es: "Dulces" },
  other: { pl: "Inne", en: "Other", es: "Otros" },
};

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

export function getShoppingCategoryLabel(value, language = "pl") {
  return SHOPPING_CAT_LABELS[value]?.[language] || SHOPPING_CAT_LABELS.other[language] || "Inne";
}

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

function formatLocalDateTime(dateString, language = "pl") {
  const date = new Date(dateString);
  return date.toLocaleDateString(getLocale(language), {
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
  recipes = [],
  onUserUpdate,
  onToast,
  enqueueRequest,
}) {
  const { t, language } = useLanguage();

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
  const [showRecipePicker, setShowRecipePicker] = useState(false);
  const [pickedRecipeId, setPickedRecipeId] = useState(null);
  const [pickedServings, setPickedServings] = useState(1);
  const [pickedIngIndices, setPickedIngIndices] = useState(new Set());

  const activePickedRecipe = useMemo(
    () => recipes.find((r) => r.id === pickedRecipeId) || null,
    [recipes, pickedRecipeId]
  );

  const openRecipeChoice = (recipe) => {
    setPickedRecipeId(recipe.id);
    setPickedServings(recipe.servings || 1);
    setPickedIngIndices(new Set((recipe.ingredients || []).map((_, idx) => idx)));
  };

  const addPickedRecipeToShopping = async () => {
    if (!activePickedRecipe) return;
    const indices = Array.from(pickedIngIndices);
    if (indices.length === 0) {
      onToast("Wybierz przynajmniej jeden składnik");
      return;
    }
    enqueueRequest(async () => {
      try {
        const res = await axios.post(
          `${api}/recipes/${activePickedRecipe.id}/to-shopping`,
          {
            servings: Math.max(0.5, Number(pickedServings) || activePickedRecipe.servings || 1),
            ingredient_indices: indices,
            merge: true,
          },
          { headers }
        );
        if (Array.isArray(res.data?.items)) setItems(res.data.items);
        await loadSummary();
        onToast(t("shoppingFromRecipeAdded", { added: res.data?.added_count || 0, updated: res.data?.updated_count || 0 }));
        setShowRecipePicker(false);
        setPickedRecipeId(null);
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd dodawania z przepisu");
      }
    });
  };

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
        onToast(t("saved"));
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

        onToast(t("shoppingItemAdded"));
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
          onToast(t("shoppingBought"));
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
        onToast(t("shoppingItemDeleted"));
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
        onToast(t("shoppingBoughtCleared"));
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
      onToast(t("shoppingExported"));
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
      onToast(t("shoppingDefaultExported"));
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
      onToast(t("shoppingHistoryDeleted"));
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
        onToast(t("shoppingHistoryLoaded"));
      } else {
        onToast(t("shoppingHistoryTemplate"));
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
        onToast(t("shoppingAllSelected"));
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
        <h3>{t("shoppingListTitle")}</h3>
      </div>

      {/* Podsumowanie finansowe */}
      {summary && (
        <div className="earnings-summary">
          <div className="earnings-stat">
            <span className="earnings-stat-label">{t("shoppingSummaryList")}</span>
            <strong>{formatMoney(summary.current_list ?? 0)}</strong>
          </div>
          <div className="earnings-stat">
            <span className="earnings-stat-label">{t("shoppingSummaryDay")}</span>
            <strong>{formatMoney(Object.values(summary.by_day ?? {}).slice(-1)[0] ?? 0)}</strong>
          </div>
          <div className="earnings-stat">
            <span className="earnings-stat-label">{t("shoppingSummaryWeek")}</span>
            <strong>{formatMoney(Object.values(summary.by_week ?? {}).slice(-1)[0] ?? 0)}</strong>
          </div>
          <div className="earnings-stat">
            <span className="earnings-stat-label">{t("shoppingSummaryMonth")}</span>
            <strong>{formatMoney(Object.values(summary.by_month ?? {}).slice(-1)[0] ?? 0)}</strong>
          </div>
          <div className="earnings-stat muted">
            <span className="earnings-stat-label">{t("shoppingSummaryAll")}</span>
            <strong>{formatMoney(summary.all_time ?? 0)}</strong>
          </div>
        </div>
      )}

      {/* Formularz dodawania produktu */}
      <div className="add-task">
        <h3>{t("shoppingAddTitle")}</h3>
        <div className="form-row-inline">
          <div className="suggest-input-wrap">
            <input
              placeholder={t("nameRequired")}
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
            placeholder={t("shoppingQty")}
            value={qty}
            onChange={(e) => handleQtyInput(e.target.value, unit, setQty)}
          />
          <select value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="szt">szt.</option>
            <option value="kg">kg</option>
            <option value="l">l</option>
          </select>
          <input className="input-small" placeholder={t("shoppingUnitPrice")} value={editPrice} onChange={(e) => setEditPrice(e.target.value)} type="number" step="0.01" min="0" />
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {SHOPPING_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>{c.emoji} {getShoppingCategoryLabel(c.value, language)}</option>
            ))}
          </select>
        </div>
        <button type="button" className="add-task-btn" onClick={addItem}>{t("shoppingAddBtn")}</button>
      </div>

      {/* Wyszukiwarka */}
      <input className="search-input" placeholder={t("shoppingSearchPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} />

      {/* Przyciski akcji */}
      <div className="import-export-row">
        <button
          type="button"
          className={`export-btn ${showRecipePicker ? "is-active" : ""}`}
          onClick={() => {
            const next = !showRecipePicker;
            setShowRecipePicker(next);
            if (!next) setPickedRecipeId(null);
          }}
        >
          {t("shoppingFromRecipe")}
        </button>
        <button type="button" className="icon-btn history-btn" onClick={selectAll} title={t("selectAll")}><CheckIcon size={14} /> {t("selectAll")}</button>
        <button type="button" className="icon-btn history-btn" onClick={loadHistory} title={t("historyList")}>{t("historyList")}</button>
        <button type="button" className="icon-btn save-history-btn" onClick={completeShoppingList} title={t("completeList")}>{t("completeList")}</button>
        <button type="button" className="icon-btn" onClick={exportDefaultArticles} title={t("exportDefault")}><DownloadIcon size={14} /></button>
        <button type="button" className="icon-btn" onClick={() => setShowDefaultImport(!showDefaultImport)} title={t("shoppingImportDefault")}><UploadIcon size={14} /></button>
      </div>

      {/* Wybór przepisu do dodania składników */}
      {showRecipePicker && (
        <div className="add-task recipe-picker-panel">
          <div className="history-header">
            <h3>{t("shoppingPickRecipeTitle")}</h3>
            <button type="button" className="icon-btn" onClick={() => { setShowRecipePicker(false); setPickedRecipeId(null); }} aria-label={t("close")}><CloseIcon size={14} /></button>
          </div>

          {recipes.length === 0 ? (
            <p className="panel-hint">{t("shoppingNoRecipes")}</p>
          ) : !activePickedRecipe ? (
            <div className="recipe-picker-grid">
              {recipes.map((recipe) => {
                const count = (recipe.ingredients || []).length;
                return (
                  <button
                    key={recipe.id}
                    type="button"
                    className="recipe-picker-item"
                    onClick={() => openRecipeChoice(recipe)}
                    disabled={count === 0}
                  >
                    <strong>{recipe.title}</strong>
                    <span>🍽️ {recipe.servings || 1} {t("recipesServingsShort")} · 🥕 {count} {t("recipesIngredientsShort")}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="recipe-to-shopping-box">
              <div className="recipe-to-shopping-top">
                <strong>{activePickedRecipe.title}</strong>
                <label htmlFor="shopping-recipe-servings">{t("recipesServingsCount")}</label>
                <input
                  id="shopping-recipe-servings"
                  type="number"
                  min="1"
                  step="1"
                  value={pickedServings}
                  onChange={(e) => setPickedServings(e.target.value)}
                />
                <button type="button" className="export-btn" onClick={() => setPickedRecipeId(null)}>
                  {t("shoppingOtherRecipe")}
                </button>
              </div>
              <div className="recipe-check-list">
                {(activePickedRecipe.ingredients || []).map((ing, idx) => {
                  const checked = pickedIngIndices.has(idx);
                  const cat = getCategory(ing.category);
                  const base = Math.max(1, Number(activePickedRecipe.servings) || 1);
                  const parsed = parseFloat(String(ing.quantity || "").replace(",", "."));
                  const scaled = !Number.isNaN(parsed)
                    ? String(parseFloat(((parsed * (Number(pickedServings) || base)) / base).toFixed(2))).replace(".", ",")
                    : ing.quantity || "";
                  return (
                    <label key={idx} className={`recipe-check-item ${checked ? "is-checked" : ""}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setPickedIngIndices((prev) => {
                            const next = new Set(prev);
                            if (next.has(idx)) next.delete(idx);
                            else next.add(idx);
                            return next;
                          })
                        }
                      />
                      <span>
                        {cat.emoji} {ing.name}
                        {scaled ? ` — ${scaled} ${ing.unit}` : ""}
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="row">
                <button type="button" className="rate-save-btn" onClick={addPickedRecipeToShopping}>
                  + {t("shoppingAddSelected")} ({pickedIngIndices.size}) {t("shoppingToList")}
                </button>
                <button type="button" className="cancel-btn" onClick={() => { setShowRecipePicker(false); setPickedRecipeId(null); }}>
                  {t("cancel")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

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
          <span>{t("statAll")}: <strong>{items.length}</strong></span>
          <span>{t("shoppingBought")}: <strong>{boughtCount}</strong></span>
          <span>{t("shoppingLeft")}: <strong>{leftCount}</strong></span>
        </div>
      </div>

      {/* Pasek postępu */}
      {items.length > 0 && (
        <div className="progress-wrap">
          <div className="progress-bar"><div className="progress-fill" style={{ width: `${percent}%` }} /></div>
          <span>{percent}% {t("progressCompleted")}</span>
        </div>
      )}

      {/* Lista produktów */}
      <div className="product-list">
        {filtered.length === 0 && (
          <p className="empty">{items.length ? t("shoppingNoMatch") : t("shoppingEmpty")}</p>
        )}
        {filtered.map((item) => {
          const cat = getCategory(item.category);
          const editing = editingId === item.id;
          return (
            <div key={item.id} className={`task-card shopping-card ${item.bought ? "done" : "easy"}`}>
              <button type="button" className={`task-check ${item.bought ? "checked" : ""}`} onClick={() => toggleBought(item)}>
                {item.bought ? <CheckIcon size={13} /> : ""}
              </button>
              {editing ? (
                <div className="edit-mode">
                  <input value={editForm.name || ""} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} placeholder={t("nameRequired")} />
                  <input
                    className="input-small"
                    value={editForm.qty || ""}
                    onChange={(e) => handleQtyInput(e.target.value, editForm.unit || "szt", (v) => setEditForm({ ...editForm, qty: v }))}
                    placeholder={t("shoppingQty")}
                  />
                  <select value={editForm.unit || "szt"} onChange={(e) => setEditForm({ ...editForm, unit: e.target.value })}>
                    <option value="szt">szt.</option>
                    <option value="kg">kg</option>
                    <option value="l">l</option>
                  </select>
                  <input className="input-small" value={editForm.price || ""} onChange={(e) => setEditForm({ ...editForm, price: e.target.value })} placeholder={t("shoppingUnitPrice")} type="number" step="0.01" min="0" />
                  <select value={editForm.cat || "other"} onChange={(e) => setEditForm({ ...editForm, cat: e.target.value })}>
                    {SHOPPING_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>{c.emoji} {getShoppingCategoryLabel(c.value, language)}</option>
                    ))}
                  </select>
                  <button type="button" className="save-mini" onClick={() => saveEdit(item)}><CheckIcon size={13} /></button>
                  <button type="button" className="cancel-mini" onClick={cancelEdit}><CloseIcon size={13} /></button>
                </div>
              ) : (
                <>
                  <div className="task-info">
                    <h4 className={item.bought ? "done" : ""}>{item.name}</h4>
                    <div className="task-meta">
                      {item.quantity && <span className="badge category">{formatQuantity(item.quantity)} {item.unit || "szt"}</span>}
                      <span className="badge category">{cat.emoji} {getShoppingCategoryLabel(cat.value, language)}</span>
                      {formatPriceBadge(item)}
                    </div>
                  </div>
                  <div className="task-actions">
                    <button type="button" className="icon-btn" onClick={() => startEditItem(item)} title={t("edit")}><EditIcon size={14} /></button>
                    <button type="button" className="icon-btn delete" onClick={() => deleteItem(item)} title={t("delete")}><TrashIcon size={14} /></button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Przycisk usuwania kupionych */}
      {boughtCount > 0 && (
        <button type="button" className="danger-btn" onClick={clearBought}><TrashIcon size={14} /> {t("delete")} ({boughtCount})</button>
      )}

      {/* Panel historii zakupów */}
      {showHistory && (
        <div className="history-panel">
          <div className="history-header">
            <h3>{t("historyList")}</h3>
            <button type="button" className="icon-btn" onClick={() => setShowHistory(false)} aria-label={t("close")}><CloseIcon size={14} /></button>
          </div>
          {history.length === 0 ? (
            <p className="empty">{t("noHistoryYet")}</p>
          ) : (
            <div className="history-list">
              {history.map((h) => {
                const completedAt = new Date(h.completed_at);
                const now = new Date();
                const hoursSinceCompletion = (now - completedAt) / (1000 * 60 * 60);
                const canEdit = hoursSinceCompletion < 24;

                return (
                  <div key={h.id} className="history-card" onClick={() => viewHistoryDetail(h.id)}>
                    <div className="history-info">
                      <span className="history-date">{formatLocalDateTime(h.completed_at, language)}</span>
                      <span className="history-count">{h.total_items} {t("shoppingProducts")}</span>
                      <span className="history-total">
                        💰 {formatMoney(h.total_spent)}
                      </span>
                      {!canEdit && (
                        <span className="badge locked-badge">{t("shoppingLocked24h")}</span>
                      )}
                    </div>
                    <div className="history-actions" onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="icon-btn" onClick={() => loadFromHistory(h.id)} title={t("copy")}><CopyIcon size={14} /></button>
                      <button type="button" className="icon-btn" onClick={() => exportHistory(h.id)} title="Export"><DownloadIcon size={14} /></button>
                      <button
                        type="button"
                        className="icon-btn delete"
                        onClick={() => deleteHistory(h.id, canEdit)}
                        title={canEdit ? t("delete") : t("shoppingCannotDelete24h")}
                        disabled={!canEdit}
                      >
                        <TrashIcon size={14} />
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
          <h3>{t("shoppingImportDefault")}</h3>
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
            <button type="button" className="cancel-btn" onClick={() => setShowDefaultImport(false)}>{t("cancel")}</button>
          </div>
        </div>
      )}

      {/* Szczegóły wybranej historii */}
      {selectedHistory && historyDetail && (
        <div className="history-detail-panel">
          <div className="history-header">
            <h3>{t("shoppingHistoryDetailTitle")} {formatLocalDateTime(historyDetail.completed_at, language)}</h3>
            <button type="button" className="icon-btn" onClick={() => { setSelectedHistory(null); setHistoryDetail(null); }} aria-label={t("close")}><CloseIcon size={14} /></button>
          </div>
          <div className="history-items">
            <div className="history-summary">
              <span>{historyDetail.total_items} {t("shoppingProducts")}</span>
              <span className="history-summary-total">{formatMoney(historyDetail.total_spent)}</span>
              {!historyDetail.can_edit && (
                <span className="badge locked-badge">{t("shoppingViewOnly24h")}</span>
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
                      <span className="badge category">{cat.emoji} {getShoppingCategoryLabel(cat.value, language)}</span>
                      {formatPriceBadge(item)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="history-footer">
            <p>{historyDetail.can_edit ? t("shoppingCanEdit24h") : t("shoppingViewOnly24h")}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export { SHOPPING_CATEGORIES };