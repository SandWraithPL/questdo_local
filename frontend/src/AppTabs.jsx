import { useLanguage } from "./i18n.jsx";

// Lista wszystkich dostępnych zakładek w aplikacji (pogrupowane tematycznie)
const TABS = [
  { id: "tasks", labelKey: "tabQuests", icon: "⚔️", group: "plan" },
  { id: "recurring", labelKey: "tabRecurring", icon: "🔄", group: "plan" },
  { id: "schedule", labelKey: "tabSchedule", icon: "📚", group: "plan" },
  { id: "shopping", labelKey: "tabShopping", icon: "🛒", group: "life" },
  { id: "recipes", labelKey: "tabRecipes", icon: "📖", group: "life" },
  { id: "notes", labelKey: "tabNotes", icon: "📌", group: "life" },
  { id: "earnings", labelKey: "tabEarnings", icon: "💰", group: "life" },
  { id: "settings", labelKey: "tabSettings", icon: "⚙️", group: "system" },
];

const GROUP_LABEL_KEYS = {
  plan: "navGroupPlan",
  life: "navGroupLife",
  system: "navGroupSystem",
};

const GROUPS_ORDER = ["plan", "life", "system"];

// Klucze do przechowywania stanu w localStorage
const TAB_STORAGE_KEY = "questdo-main-tab";
const SIDEBAR_COLLAPSED_KEY = "questdo-sidebar-collapsed";

// Odczytuje ostatnią aktywną zakładkę z localStorage
export function readMainTab() {
  try {
    const saved = localStorage.getItem(TAB_STORAGE_KEY);
    if (TABS.some((t) => t.id === saved)) return saved;
  } catch {}
  return "tasks";
}

// Odczytuje stan zwinięcia panelu bocznego z localStorage
export function readSidebarCollapsed() {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(collapsed) {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {}
}

// Minimalistyczna ikona zwijania/rozwijania panelu bocznego
function CollapseIcon({ collapsed }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {collapsed ? (
        <>
          <polyline points="13 17 18 12 13 7" />
          <polyline points="6 17 11 12 6 7" />
        </>
      ) : (
        <>
          <polyline points="11 17 6 12 11 7" />
          <polyline points="18 17 13 12 18 7" />
        </>
      )}
    </svg>
  );
}

// Komponent bocznej, zwijanej nawigacji (sidebar + mobilny drawer)
export default function AppTabs({
  activeTab,
  onTabChange,
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
  user,
  progress = 0,
}) {
  const { t } = useLanguage();

  const handleSelect = (tabId) => {
    onTabChange(tabId);
    try {
      localStorage.setItem(TAB_STORAGE_KEY, tabId);
    } catch {}
    if (onCloseMobile) onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar ${collapsed ? "is-collapsed" : ""} ${mobileOpen ? "is-mobile-open" : ""}`}
        aria-label="Nawigacja główna"
      >
        {/* Górna część: logo i przycisk zwijania */}
        <div className="sidebar-header">
          <div className="sidebar-brand" title="QuestDo Local">
            <span className="sidebar-brand-icon" aria-hidden="true">⚔️</span>
            {!collapsed && (
              <div className="sidebar-brand-text">
                <span className="sidebar-brand-name">QuestDo</span>
                <span className="sidebar-brand-badge">{t("offlineBadge")}</span>
              </div>
            )}
          </div>

          {onToggleCollapse && (
            <button
              type="button"
              className="sidebar-collapse-btn"
              onClick={onToggleCollapse}
              title={collapsed ? t("expandMenu") : t("collapseMenu")}
              aria-label={collapsed ? t("expandMenu") : t("collapseMenu")}
              aria-expanded={!collapsed}
            >
              <CollapseIcon collapsed={collapsed} />
            </button>
          )}
        </div>

        {/* Lista sekcji i zakładek */}
        <nav className="sidebar-nav" aria-label="Sekcje aplikacji">
          {GROUPS_ORDER.map((groupId) => {
            const groupTabs = TABS.filter((tab) => tab.group === groupId);
            const groupLabel = t(GROUP_LABEL_KEYS[groupId]);
            return (
              <div key={groupId} className="sidebar-group">
                {!collapsed ? (
                  <div className="sidebar-group-label">{groupLabel}</div>
                ) : (
                  <div className="sidebar-group-divider" aria-hidden="true" />
                )}

                {groupTabs.map((tab) => {
                  const isActive = activeTab === tab.id;
                  const label = t(tab.labelKey);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      className={`sidebar-item ${isActive ? "active" : ""}`}
                      onClick={() => handleSelect(tab.id)}
                      aria-current={isActive ? "page" : undefined}
                      title={collapsed ? label : undefined}
                    >
                      <span className="sidebar-item-icon" aria-hidden="true">{tab.icon}</span>
                      {!collapsed && <span className="sidebar-item-label">{label}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Stopka: kompaktowa karta gracza */}
        {user && (
          <div className="sidebar-footer">
            <div
              className="sidebar-player"
              title={`${user.username} • ${t("level")} ${user.level} (${user.title}) • ${user.exp} ${t("exp")} • 🔥 ${user.streak}`}
            >
              <div className="sidebar-player-avatar">
                {(user.username || "G")[0].toUpperCase()}
              </div>
              {!collapsed && (
                <div className="sidebar-player-info">
                  <div className="sidebar-player-top">
                    <span className="sidebar-player-level">
                      {t("level")} {user.level}
                    </span>
                    <span className="sidebar-player-streak" title={t("streakDays")}>
                      🔥 {user.streak}
                    </span>
                  </div>
                  <div className="sidebar-player-title">{user.title}</div>
                  <div className="sidebar-exp-track">
                    <div
                      className="sidebar-exp-fill"
                      style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
                    />
                  </div>
                  <div className="sidebar-exp-meta">
                    <span>{user.exp} {t("exp")}</span>
                    {user.next_level_exp ? (
                      <span>/ {user.next_level_exp}</span>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </aside>
    </>
  );
}

export { TABS };
