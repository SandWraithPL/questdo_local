// Komponent do zarządzania dniami wolnymi (święta, dni dziekańskie, rektorskie)
import { useState } from "react";
import axios from "axios";
import { useLanguage } from "./i18n.jsx";
import { translateHolidayName } from "./i18nHelpers";
import { CloseIcon, TrashIcon } from "./Icons";

// Lokalna konwersja daty na YYYY-MM-DD (bez przesunięcia strefy czasowej)
function toDateStr(d) {
  if (d instanceof Date) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
  return String(d).slice(0, 10);
}

export default function FreeDayManager({ freeDays, setFreeDays, selectedDate, api, headers, onToast, enqueueRequest }) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [freeDayType, setFreeDayType] = useState("holiday");
  const [freeDayName, setFreeDayName] = useState("");
  const selectedStr = toDateStr(selectedDate);
  const existing = freeDays.find((fd) => fd.date === selectedStr);

  const dayTypeLabel = (type) => {
    if (type === "holiday") return t("holidayLabel");
    if (type === "deans_day") return t("deansDayLabel");
    if (type === "rector_day") return t("rectorDayLabel");
    return type;
  };

  const run = (fn) => (enqueueRequest ? enqueueRequest(fn) : fn());

  const handleCreate = () => run(async () => {
    try {
      const res = await axios.post(`${api}/free-days`, { date: selectedStr, day_type: freeDayType, notes: freeDayName }, { headers });
      setFreeDays?.((prev) => [...prev, res.data]);
      setFreeDayName("");
      setOpen(false);
      onToast(t("freeDayMarkedToast"));
    } catch (err) {
      onToast(err.response?.data?.detail || t("freeDayMarkError"));
    }
  });

  const handleDelete = () => {
    if (!existing) return;
    run(async () => {
      try {
        await axios.delete(`${api}/free-days/${existing.id}`, { headers });
        setFreeDays?.((prev) => prev.filter((fd) => fd.id !== existing.id));
        setOpen(false);
        onToast(t("freeDayRemovedToast"));
      } catch (err) {
        onToast(err.response?.data?.detail || t("freeDayRemoveError"));
      }
    });
  };

  return (
    <div className="free-day-wrap">
      <button
        type="button"
        className={`calendar-free-btn ${open ? "is-active" : ""}`}
        onClick={() => setOpen(!open)}
        title={t("manageFreeDays")}
        aria-label={t("manageFreeDays")}
      >
        🎓
      </button>
      {open && (
        <div className="free-day-popover" role="dialog" aria-label={t("manageFreeDays")}>
          <div className="free-day-popover-header">
            <h4>🎓 {t("manageFreeDays")}</h4>
            <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label={t("close")}><CloseIcon size={14} /></button>
          </div>
          {existing ? (
            <div className="free-day-popover-body">
              <p className="panel-hint">
                {t("dayMarkedAs")}{" "}
                <strong>{dayTypeLabel(existing.day_type)}</strong>
                {existing.notes ? ` - ${translateHolidayName(existing.notes, language)}` : ""}
              </p>
              <div className="row">
                <button type="button" className="danger-btn" onClick={handleDelete}><TrashIcon size={14} /> {t("removeMark")}</button>
                <button type="button" className="cancel-btn" onClick={() => setOpen(false)}>{t("cancel")}</button>
              </div>
            </div>
          ) : (
            <div className="free-day-popover-body">
              <select value={freeDayType} onChange={(e) => setFreeDayType(e.target.value)}>
                <option value="holiday">🎉 {t("holidayLabel")}</option>
                <option value="deans_day">🎓 {t("deansDayLabel")}</option>
                <option value="rector_day">🏛️ {t("rectorDayLabel")}</option>
              </select>
              <input
                placeholder={t("holidayNameOptional")}
                value={freeDayName}
                onChange={(e) => setFreeDayName(e.target.value)}
              />
              <div className="row">
                <button type="button" className="rate-save-btn" onClick={handleCreate}>{t("markDay")}</button>
                <button type="button" className="cancel-btn" onClick={() => setOpen(false)}>{t("cancel")}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
