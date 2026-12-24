// Panel przepisow - polaczony z domyslnymi artykulami i lista zakupow
import { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { SHOPPING_CATEGORIES, getShoppingCategoryLabel } from "./ShoppingPanel";
import { useLanguage } from "./i18n.jsx";
import { ChevronDown, ChevronUp, EditIcon, TrashIcon, CartIcon, CheckIcon, CloseIcon } from "./Icons";

const RECIPE_UNITS = [
  { value: "szt", label: "szt." },
  { value: "kg", label: "kg" },
  { value: "g", label: "g" },
  { value: "l", label: "l" },
  { value: "ml", label: "ml" },
  { value: "łyżka", label: "łyżka" },
  { value: "łyżeczka", label: "łyżeczka" },
  { value: "szkl", label: "szkl." },
];

function getCategory(cat) {
  return SHOPPING_CATEGORIES.find((c) => c.value === cat) || SHOPPING_CATEGORIES[SHOPPING_CATEGORIES.length - 1];
}

function formatMoney(value) {
  const num = Number(value || 0);
  return `${num.toFixed(2).replace(".", ",")} zł`;
}

function formatQty(value) {
  if (value === null || value === undefined || value === "") return "";
  return String(value).replace(".", ",");
}

function scaleQtyDisplay(rawQty, baseServings, targetServings) {
  if (!rawQty) return "";
  const parsed = parseFloat(String(rawQty).replace(",", "."));
  if (Number.isNaN(parsed)) return String(rawQty);
  const ratio = (Number(targetServings) || 1) / Math.max(1, Number(baseServings) || 1);
  const val = parsed * ratio;
  if (Math.abs(val - Math.round(val)) < 1e-6) return String(Math.round(val));
  return val.toFixed(2).replace(/\.?0+$/, "").replace(".", ",");
}

function estimateRecipeCost(ingredients = []) {
  return ingredients.reduce((sum, ing) => {
    const price = Number(ing.price || 0);
    if (price <= 0) return sum;
    const qty = parseFloat(String(ing.quantity || "").replace(",", "."));
    return sum + (!Number.isNaN(qty) && qty > 0 ? qty * price : price);
  }, 0);
}

const EMPTY_FORM = {
  title: "",
  description: "",
  servings: 2,
  prep_time: "",
  instructions: "",
  ingredients: [],
};

const EMPTY_ING = {
  name: "",
  quantity: "",
  unit: "szt",
  category: "other",
  price: "",
};

export default function RecipesPanel({
  api,
  headers,
  recipes,
  setRecipes,
  onShoppingItemsChange,
  onToast,
  enqueueRequest,
}) {
  const { t, language } = useLanguage();
  const [defaultArticles, setDefaultArticles] = useState([]);
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [ingDraft, setIngDraft] = useState(EMPTY_ING);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [shoppingModalRecipeId, setShoppingModalRecipeId] = useState(null);
  const [targetServings, setTargetServings] = useState(2);
  const [selectedIngIndices, setSelectedIngIndices] = useState(new Set());
  const [isSaving, setIsSaving] = useState(false);
  const suggestRef = useRef(null);

  const loadRecipes = async () => {
    try {
      const res = await axios.get(`${api}/recipes`, { headers });
      setRecipes(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd ładowania przepisów");
    }
  };

  const loadDefaultArticles = async () => {
    try {
      const res = await axios.get(`${api}/default-articles`, { headers });
      setDefaultArticles(Array.isArray(res.data) ? res.data : []);
    } catch {}
  };

  useEffect(() => {
    loadRecipes();
    loadDefaultArticles();
  }, []);

  useEffect(() => {
    const onOutside = (event) => {
      if (suggestRef.current && !suggestRef.current.contains(event.target)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const suggestions = useMemo(() => {
    const q = ingDraft.name.trim().toLowerCase();
    if (!q) return defaultArticles.slice(0, 8);
    return defaultArticles
      .filter((a) => (a.name || "").toLowerCase().includes(q))
      .slice(0, 10);
  }, [defaultArticles, ingDraft.name]);

  const filteredRecipes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return recipes;
    return recipes.filter((r) => {
      const inTitle = (r.title || "").toLowerCase().includes(q);
      const inDesc = (r.description || "").toLowerCase().includes(q);
      const inIng = (r.ingredients || []).some((ing) => (ing.name || "").toLowerCase().includes(q));
      return inTitle || inDesc || inIng;
    });
  }, [recipes, search]);

  const selectSuggestion = (article) => {
    setIngDraft((prev) => ({
      ...prev,
      name: article.name || prev.name,
      unit: article.unit || "szt",
      category: article.category || "other",
      price: article.default_price > 0 ? String(article.default_price) : "",
    }));
    setShowSuggestions(false);
  };

  const addIngredientDraft = () => {
    const cleanName = ingDraft.name.trim();
    if (!cleanName) {
      onToast("Podaj nazwę składnika");
      return;
    }
    const item = {
      name: cleanName,
      quantity: String(ingDraft.quantity || "").trim().replace(",", "."),
      unit: ingDraft.unit || "szt",
      category: ingDraft.category || "other",
      price: parseFloat(String(ingDraft.price || "").replace(",", ".")) || 0,
    };
    setForm((prev) => ({
      ...prev,
      ingredients: [...prev.ingredients, item],
    }));
    setIngDraft(EMPTY_ING);
    setShowSuggestions(false);
  };

  const removeIngredientAt = (idx) => {
    setForm((prev) => ({
      ...prev,
      ingredients: prev.ingredients.filter((_, i) => i !== idx),
    }));
  };

  const openNewForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setIngDraft(EMPTY_ING);
    setShowForm(true);
    loadDefaultArticles();
  };

  const openEditForm = (recipe) => {
    setEditingId(recipe.id);
    setForm({
      title: recipe.title || "",
      description: recipe.description || "",
      servings: recipe.servings || 1,
      prep_time: recipe.prep_time ?? "",
      instructions: recipe.instructions || "",
      ingredients: Array.isArray(recipe.ingredients)
        ? recipe.ingredients.map((i) => ({ ...i }))
        : [],
    });
    setIngDraft(EMPTY_ING);
    setShowForm(true);
    loadDefaultArticles();
  };

  const cancelForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
    setIngDraft(EMPTY_ING);
  };

  const saveRecipe = async () => {
    const cleanTitle = form.title.trim();
    if (!cleanTitle) {
      onToast("Podaj nazwę przepisu");
      return;
    }
    const payload = {
      title: cleanTitle,
      description: form.description.trim(),
      servings: Math.max(1, parseInt(form.servings, 10) || 1),
      prep_time: form.prep_time === "" ? null : Math.max(0, parseInt(form.prep_time, 10) || 0),
      instructions: form.instructions.trim(),
      ingredients: form.ingredients,
    };

    setIsSaving(true);
    try {
      if (editingId) {
        const res = await axios.patch(`${api}/recipes/${editingId}`, payload, { headers });
        setRecipes((prev) => prev.map((r) => (r.id === editingId ? res.data : r)));
        onToast(t("recipeUpdated"));
      } else {
        const res = await axios.post(`${api}/recipes`, payload, { headers });
        setRecipes((prev) => [res.data, ...prev]);
        setExpandedId(res.data.id);
        onToast(t("recipeAdded"));
      }
      cancelForm();
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd zapisu przepisu");
    } finally {
      setIsSaving(false);
    }
  };

  const deleteRecipe = async (recipe) => {
    if (!window.confirm(`Usunąć przepis „${recipe.title}"?`)) return;
    try {
      await axios.delete(`${api}/recipes/${recipe.id}`, { headers });
      setRecipes((prev) => prev.filter((r) => r.id !== recipe.id));
      if (expandedId === recipe.id) setExpandedId(null);
      if (shoppingModalRecipeId === recipe.id) setShoppingModalRecipeId(null);
      onToast(t("recipeDeleted"));
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd usuwania przepisu");
    }
  };

  const openShoppingSender = (recipe) => {
    if (shoppingModalRecipeId === recipe.id) {
      setShoppingModalRecipeId(null);
      return;
    }
    setExpandedId(recipe.id);
    setShoppingModalRecipeId(recipe.id);
    setTargetServings(recipe.servings || 1);
    setSelectedIngIndices(new Set((recipe.ingredients || []).map((_, idx) => idx)));
  };

  const toggleIngredientSelection = (idx) => {
    setSelectedIngIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const sendToShopping = async (recipe) => {
    const indices = Array.from(selectedIngIndices);
    if (indices.length === 0) {
      onToast("Wybierz przynajmniej jeden składnik");
      return;
    }
    const exec = async () => {
      try {
        const res = await axios.post(
          `${api}/recipes/${recipe.id}/to-shopping`,
          {
            servings: Math.max(0.5, Number(targetServings) || recipe.servings || 1),
            ingredient_indices: indices,
            merge: true,
          },
          { headers }
        );
        if (onShoppingItemsChange && Array.isArray(res.data?.items)) {
          onShoppingItemsChange(res.data.items);
        }
        const added = res.data?.added_count || 0;
        const updated = res.data?.updated_count || 0;
        onToast(t("shoppingFromRecipeAdded", { added, updated }));
        setShoppingModalRecipeId(null);
        loadDefaultArticles();
      } catch (err) {
        onToast(err.response?.data?.detail || "Błąd dodawania do listy zakupów");
      }
    };
    if (enqueueRequest) await enqueueRequest(exec);
    else await exec();
  };

  return (
    <div className="module-panel recipes-panel">
      {/* Pasek wyszukiwania i dodawania */}
      <div className="recipes-toolbar">
        <input
          className="search-input"
          type="search"
          placeholder={t("recipesSearchPlaceholder")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button
          type="button"
          className="add-task-btn recipes-new-btn"
          onClick={() => (showForm && !editingId ? cancelForm() : openNewForm())}
        >
          {showForm && !editingId ? t("cancel") : t("recipesNewBtn")}
        </button>
      </div>

      {/* Formularz dodawania / edycji przepisu */}
      {showForm && (
        <div className="add-task recipe-form">
          <h3>{editingId ? t("recipesEditTitle") : t("recipesNewTitle")}</h3>
          <input
            placeholder={t("recipesTitlePlaceholder")}
            value={form.title}
            onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
          />
          <input
            placeholder={t("recipesDescPlaceholder")}
            value={form.description}
            onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
          />

          <div className="form-row-inline">
            <div className="recipe-field-inline">
              <label htmlFor="recipe-servings">{t("recipesServings")}</label>
              <input
                id="recipe-servings"
                type="number"
                min="1"
                value={form.servings}
                onChange={(e) => setForm((prev) => ({ ...prev, servings: e.target.value }))}
              />
            </div>
            <div className="recipe-field-inline">
              <label htmlFor="recipe-prep">{t("recipesPrepTime")}</label>
              <input
                id="recipe-prep"
                type="number"
                min="0"
                placeholder="30"
                value={form.prep_time}
                onChange={(e) => setForm((prev) => ({ ...prev, prep_time: e.target.value }))}
              />
            </div>
          </div>

          {/* Sekcja składników z podpowiedziami z domyślnych artykułów */}
          <div className="recipe-ingredients-editor">
            <div className="recipe-editor-label">
              {t("recipesIngredients")} ({form.ingredients.length})
              <span className="recipe-editor-hint">{t("recipesAutocompleteHint")}</span>
            </div>

            <div className="form-row-inline recipe-ing-input-row">
              <div className="suggest-input-wrap" ref={suggestRef}>
                <input
                  placeholder={t("recipesIngPlaceholder")}
                  value={ingDraft.name}
                  onFocus={() => setShowSuggestions(true)}
                  onChange={(e) => {
                    setIngDraft((prev) => ({ ...prev, name: e.target.value }));
                    setShowSuggestions(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addIngredientDraft();
                    }
                  }}
                />
                {showSuggestions && suggestions.length > 0 && (
                  <div className="suggestions-dropdown">
                    {suggestions.map((article) => {
                      const cat = getCategory(article.category);
                      return (
                        <div
                          key={article.id}
                          className="suggestion-item"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectSuggestion(article);
                          }}
                        >
                          <span>{cat.emoji} {article.name} <span className="recipe-sugg-unit">({article.unit || "szt"})</span></span>
                          {article.default_price > 0 && (
                            <span className="suggestion-price">{formatMoney(article.default_price)}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <input
                className="input-small"
                placeholder={t("shoppingQty")}
                value={ingDraft.quantity}
                onChange={(e) => setIngDraft((prev) => ({ ...prev, quantity: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addIngredientDraft();
                  }
                }}
              />
              <select
                className="input-small unit-select"
                value={ingDraft.unit}
                onChange={(e) => setIngDraft((prev) => ({ ...prev, unit: e.target.value }))}
              >
                {RECIPE_UNITS.map((u) => (
                  <option key={u.value} value={u.value}>{u.label}</option>
                ))}
              </select>
              <select
                value={ingDraft.category}
                onChange={(e) => setIngDraft((prev) => ({ ...prev, category: e.target.value }))}
              >
                {SHOPPING_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>{c.emoji} {getShoppingCategoryLabel(c.value, language)}</option>
                ))}
              </select>
              <button type="button" className="export-btn recipe-add-ing-btn" onClick={addIngredientDraft}>
                + {t("add")}
              </button>
            </div>

            {form.ingredients.length > 0 && (
              <ul className="recipe-ing-draft-list">
                {form.ingredients.map((ing, idx) => {
                  const cat = getCategory(ing.category);
                  return (
                    <li key={`${ing.name}-${idx}`} className="recipe-ing-draft-item">
                      <span className="recipe-ing-name">
                        {cat.emoji} <strong>{ing.name}</strong>
                        {ing.quantity ? ` - ${formatQty(ing.quantity)} ${ing.unit}` : ` (${ing.unit})`}
                        {ing.price > 0 ? <span className="recipe-ing-price"> · {formatMoney(ing.price)}</span> : null}
                      </span>
                      <button
                        type="button"
                        className="icon-btn delete"
                        onClick={() => removeIngredientAt(idx)}
                        title={t("delete")}
                      >
                        <CloseIcon size={13} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <textarea
            placeholder={t("recipesInstructionsPlaceholder")}
            value={form.instructions}
            onChange={(e) => setForm((prev) => ({ ...prev, instructions: e.target.value }))}
            rows={4}
          />

          <div className="row">
            <button type="button" onClick={saveRecipe} disabled={isSaving}>
              {isSaving ? <><span className="spinner-xs" /> {t("saving")}</> : editingId ? t("saveChanges") : t("recipesSaveBtn")}
            </button>
            <button type="button" className="cancel-btn" onClick={cancelForm}>{t("cancel")}</button>
          </div>
        </div>
      )}

      {/* Lista zapisanych przepisów */}
      <div className="day-tasks-panel">
        <div className="tasks-header">
          <h3>{t("recipesSavedTitle")}</h3>
          <span className="stats-counter">{t("total")}: <strong>{recipes.length}</strong></span>
        </div>

        {filteredRecipes.length === 0 && (
          <div className="empty">
            {recipes.length
              ? t("recipesNoMatch")
              : t("recipesEmpty")}
          </div>
        )}

        <div className="recipes-list">
          {filteredRecipes.map((recipe) => {
            const isExpanded = expandedId === recipe.id;
            const isSending = shoppingModalRecipeId === recipe.id;
            const ingredients = recipe.ingredients || [];
            const estCost = estimateRecipeCost(ingredients);

            return (
              <div key={recipe.id} className={`recipe-card ${isExpanded ? "is-expanded" : ""}`}>
                <div className="recipe-card-header">
                  <button
                    type="button"
                    className="recipe-card-toggle"
                    onClick={() => setExpandedId(isExpanded ? null : recipe.id)}
                    aria-expanded={isExpanded}
                  >
                    <div className="recipe-card-title-row">
                      <span className="recipe-card-title">{recipe.title}</span>
                      <span className="recipe-card-chevron" aria-hidden="true">{isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</span>
                    </div>
                    {recipe.description && (
                      <p className="recipe-card-desc">{recipe.description}</p>
                    )}
                    <div className="task-meta">
                      <span className="badge category">🍽️ {recipe.servings || 1} {t("recipesServingsShort")}</span>
                      {recipe.prep_time != null && (
                        <span className="badge category">⏱️ {recipe.prep_time} min</span>
                      )}
                      <span className="badge category">🥕 {ingredients.length} {t("recipesIngredientsShort")}</span>
                      {estCost > 0 && (
                        <span className="badge exp">~{formatMoney(estCost)}</span>
                      )}
                    </div>
                  </button>

                  <div className="recipe-card-actions">
                    <button
                      type="button"
                      className={`export-btn ${isSending ? "is-active" : ""}`}
                      onClick={() => openShoppingSender(recipe)}
                      disabled={ingredients.length === 0}
                      title={t("recipesToShopping")}
                    >
                      {t("recipesToShopping")}
                    </button>
                    <button type="button" className="icon-btn" onClick={() => openEditForm(recipe)} title={t("edit")}><EditIcon size={14} /></button>
                    <button type="button" className="icon-btn delete" onClick={() => deleteRecipe(recipe)} title={t("delete")}><TrashIcon size={14} /></button>
                  </div>
                </div>

                {/* Wybór porcji i składników do listy zakupów */}
                {isSending && (
                  <div className="recipe-to-shopping-box">
                    <div className="recipe-to-shopping-top">
                      <label htmlFor={`servings-${recipe.id}`}>{t("recipesServingsCount")}</label>
                      <input
                        id={`servings-${recipe.id}`}
                        type="number"
                        min="1"
                        step="1"
                        value={targetServings}
                        onChange={(e) => setTargetServings(e.target.value)}
                      />
                      <button
                        type="button"
                        className="export-btn"
                        onClick={() =>
                          setSelectedIngIndices(
                            selectedIngIndices.size === ingredients.length
                              ? new Set()
                              : new Set(ingredients.map((_, idx) => idx))
                          )
                        }
                      >
                        {selectedIngIndices.size === ingredients.length ? t("recipesDeselectAll") : t("recipesSelectAll")}
                      </button>
                    </div>

                    <div className="recipe-check-list">
                      {ingredients.map((ing, idx) => {
                        const checked = selectedIngIndices.has(idx);
                        const scaled = scaleQtyDisplay(ing.quantity, recipe.servings, targetServings);
                        const cat = getCategory(ing.category);
                        return (
                          <label key={idx} className={`recipe-check-item ${checked ? "is-checked" : ""}`}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleIngredientSelection(idx)}
                            />
                            <span>
                              {cat.emoji} {ing.name}
                              {scaled ? ` - ${scaled} ${ing.unit}` : ""}
                            </span>
                          </label>
                        );
                      })}
                    </div>

                    <div className="row">
                      <button type="button" className="rate-save-btn" onClick={() => sendToShopping(recipe)}>
                        {t("recipesAddSelectedToShopping")} ({selectedIngIndices.size}) {t("recipesToShoppingSuffix")}
                      </button>
                      <button type="button" className="cancel-btn" onClick={() => setShoppingModalRecipeId(null)}>
                        {t("cancel")}
                      </button>
                    </div>
                  </div>
                )}

                {/* Rozwinięta treść przepisu */}
                {isExpanded && !isSending && (
                  <div className="recipe-card-body">
                    {ingredients.length > 0 && (
                      <div className="recipe-section">
                        <h4>{t("recipesIngredients")}</h4>
                        <ul className="recipe-ing-list">
                          {ingredients.map((ing, idx) => {
                            const cat = getCategory(ing.category);
                            return (
                              <li key={idx}>
                                <span>{cat.emoji} {ing.name}</span>
                                <span className="recipe-ing-qty">
                                  {ing.quantity ? `${formatQty(ing.quantity)} ${ing.unit}` : ing.unit}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {recipe.instructions && (
                      <div className="recipe-section">
                        <h4>{t("recipesInstructions")}</h4>
                        <p className="recipe-instructions">{recipe.instructions}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
