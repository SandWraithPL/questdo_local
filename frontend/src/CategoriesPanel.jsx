import { restoreBackup } from "./local/backup";
// Panel ustawien - profil lokalny, kopia bazy i domyslne artykuly zakupow
import { useState, useEffect } from "react";
import axios from "axios";
import { SHOPPING_CATEGORIES, getShoppingCategoryLabel } from "./ShoppingPanel";
import { useLanguage } from "./i18n.jsx";
import { EditIcon, TrashIcon, CheckIcon, CloseIcon } from "./Icons";

// Formatuje kwotę na polski format (np. 10,50 zł)
function formatMoney(value) {
  const num = Number(value || 0);
  const formatted = num.toFixed(2).replace(".", ",");
  return `${formatted} zł`;
}

// Konwertuje wejście stawki (przecinki) na punkt dla API
function parseRateInput(value) {
  if (!value) return "";
  return value.replace(",", ".");
}

// Znajduje kategorię produktu lub zwraca domyślną (ostatnią)
function getCategory(cat) {
  return SHOPPING_CATEGORIES.find((c) => c.value === cat) || SHOPPING_CATEGORIES[SHOPPING_CATEGORIES.length - 1];
}

export default function CategoriesPanel({
  api,
  headers,
  onToast,
  user,
  onRenameProfile,
  onDownloadBackup,
  onResetProgress,
  notificationsEnabled = false,
  notificationsUnsupported = false,
  onToggleNotifications,
}) {
  const { t, language } = useLanguage();
  // Lokalna nazwa profilu
  const [profileName, setProfileName] = useState(user?.username || "Gracz");
  // Lista domyślnych artykułów
  const [articles, setArticles] = useState([]);
  // Pola formularza dodania artykułu
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("szt");
  const [category, setCategory] = useState("other");
  const [price, setPrice] = useState("");
  // Edycja artykułu
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState("");
  const [editUnit, setEditUnit] = useState("szt");
  const [editCat, setEditCat] = useState("other");
  const [editPrice, setEditPrice] = useState("");

  useEffect(() => {
    if (user?.username) setProfileName(user.username);
  }, [user?.username]);

  // Ładuje domyślne artykuły z API
  const loadArticles = async () => {
    try {
      const res = await axios.get(`${api}/default-articles`, { headers });
      setArticles(res.data);
    } catch (err) {
      onToast(err.response?.data?.detail || t("loadArticlesError"));
    }
  };

  useEffect(() => {
    loadArticles();
  }, []);

  const submitProfileName = async () => {
    if (!onRenameProfile) return;
    const clean = profileName.trim();
    if (!clean) {
      onToast(t("profileNameEmpty"));
      return;
    }
    await onRenameProfile(clean);
  };

  // Dodaje nowy domyślny artykuł
  const addArticle = async () => {
    if (!name.trim()) {
      onToast(t("articleNameRequired"));
      return;
    }
    try {
      await axios.post(`${api}/default-articles`, {
        name,
        unit,
        category,
        default_price: parseFloat(parseRateInput(price)) || 0,
      }, { headers });
      setName("");
      setUnit("szt");
      setCategory("other");
      setPrice("");
      onToast(t("articleAdded"));
      loadArticles();
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd dodawania");
    }
  };

  // Rozpoczyna edycję artykułu
  const startEdit = (article) => {
    setEditingId(article.id);
    setEditName(article.name);
    setEditUnit(article.unit || "szt");
    setEditCat(article.category || "other");
    setEditPrice(article.default_price ? article.default_price.toFixed(2).replace(".", ",") : "");
  };

  // Zapisuje edytowany artykuł
  const saveEdit = async () => {
    if (!editName.trim()) return;
    try {
      await axios.patch(`${api}/default-articles/${editingId}`, {
        name: editName,
        unit: editUnit,
        category: editCat,
        default_price: parseFloat(parseRateInput(editPrice)) || 0
      }, { headers });
      setEditingId(null);
      setEditName("");
      setEditUnit("szt");
      setEditCat("other");
      setEditPrice("");
      onToast(t("articleUpdated"));
      loadArticles();
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd aktualizacji");
    }
  };

  // Usuwa artykuł
  const deleteArticle = async (id) => {
    try {
      await axios.delete(`${api}/default-articles/${id}`, { headers });
      onToast(t("articleDeleted"));
      loadArticles();
    } catch (err) {
      onToast(err.response?.data?.detail || "Błąd usuwania");
    }
  };

  return (
    <div className="module-panel settings-panel">
      {/* Sekcja profilu i danych lokalnych */}
      {user && (
        <div className="day-tasks-panel settings-local-card">
          <div className="tasks-header">
            <h3>{t("profileAndLocalData")}</h3>
            <span className="badge category">SQLite {t("offlineBadge")}</span>
          </div>

          <div className="settings-grid">
            <div className="settings-block">
              <label className="settings-label" htmlFor="local-profile-name">{t("profileNameLabel")}</label>
              <div className="form-row-inline settings-inline-row">
                <input
                  id="local-profile-name"
                  value={profileName}
                  maxLength={40}
                  onChange={(e) => setProfileName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && submitProfileName()}
                  placeholder={t("profileNamePlaceholder")}
                />
                <button type="button" className="rate-save-btn" onClick={submitProfileName}>
                  {t("save")}
                </button>
              </div>
            </div>

            <div className="settings-block">
              <span className="settings-label">{t("notificationsAndBackup")}</span>
              <div className="settings-actions-row">
                {onToggleNotifications && (
                  <button
                    type="button"
                    className={`export-btn ${notificationsEnabled ? "is-active" : ""}`}
                    onClick={onToggleNotifications}
                    disabled={notificationsUnsupported}
                    title={notificationsUnsupported ? t("notificationsUnsupported") : undefined}
                  >
                    {notificationsEnabled ? t("disableNotifBtn") : t("enableNotifBtn")}
                  </button>
                )}
                {onDownloadBackup && (
                  <button type="button" className="export-btn" onClick={onDownloadBackup}>
                    {t("backupShort")}
                  </button>
                )}
                {onDownloadBackup && (
                  <button type="button" className="export-btn" onClick={restoreBackup}>
                    Przywróć kopię
                  </button>
                )}
                {onResetProgress && (
                  <button type="button" className="danger-btn danger-btn--inline" onClick={onResetProgress}>
                    {t("resetProgressShort")}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Formularz dodawania artykułu */}
      <div className="add-task">
        <h3>{t("addDefaultArticleTitle")}</h3>
        <div className="form-row-inline">
          <input
            placeholder={t("nameRequired")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addArticle()}
          />
          <select className="input-small unit-select" value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="szt">szt</option>
            <option value="kg">kg</option>
            <option value="l">l</option>
          </select>
          <input className="input-small" placeholder={t("priceLabel")} value={price} onChange={(e) => setPrice(e.target.value)} />
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {SHOPPING_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>{c.emoji} {getShoppingCategoryLabel(c.value, language)}</option>
            ))}
          </select>
        </div>
        <button type="button" className="add-task-btn" onClick={addArticle}>{t("addArticleBtn")}</button>
      </div>

      {/* Lista artykułów */}
      <div className="day-tasks-panel">
        <div className="tasks-header">
          <h3>{t("defaultArticlesTitle")}</h3>
          <span className="stats-counter">{t("total")}: <strong>{articles.length}</strong></span>
        </div>
        {articles.length === 0 && (
          <p className="empty">{t("defaultArticlesEmpty")}</p>
        )}
        {articles.map((article) => {
          const cat = getCategory(article.category);
          const editing = editingId === article.id;
          return (
            <div key={article.id} className="task-card shopping-card easy">
              {editing ? (
                <div className="edit-mode">
                  <input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder={t("nameRequired")} />
                  <select className="input-small unit-select" value={editUnit} onChange={(e) => setEditUnit(e.target.value)}>
                    <option value="szt">szt</option>
                    <option value="kg">kg</option>
                    <option value="l">l</option>
                  </select>
                  <input className="input-small" value={editPrice} onChange={(e) => setEditPrice(e.target.value)} placeholder={t("priceLabel")} />
                  <select value={editCat} onChange={(e) => setEditCat(e.target.value)}>
                    {SHOPPING_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>{c.emoji} {getShoppingCategoryLabel(c.value, language)}</option>
                    ))}
                  </select>
                  <button type="button" className="save-mini" onClick={saveEdit}><CheckIcon size={13} /></button>
                  <button type="button" className="cancel-mini" onClick={() => {
                    setEditingId(null);
                    setEditName("");
                    setEditUnit("szt");
                    setEditCat("other");
                    setEditPrice("");
                  }}><CloseIcon size={13} /></button>
                </div>
              ) : (
                <>
                  <div className="task-info">
                    <h4>{article.name}</h4>
                    <div className="task-meta">
                      <span className="badge category">{article.unit || "szt"}</span>
                      <span className="badge category">{cat.emoji} {getShoppingCategoryLabel(cat.value, language)}</span>
                      {article.default_price > 0 && <span className="badge category">💰 {formatMoney(article.default_price)}</span>}
                    </div>
                  </div>
                  <div className="task-actions">
                    <button type="button" className="icon-btn" onClick={() => startEdit(article)} title={t("edit")}><EditIcon size={14} /></button>
                    <button type="button" className="icon-btn delete" onClick={() => deleteArticle(article.id)} title={t("delete")}><TrashIcon size={14} /></button>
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
