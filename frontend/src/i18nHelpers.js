// Wspólne narzędzia i18n dla formatowania dat i nazw świąt

export function getLocale(language) {
  if (language === "en") return "en-US";
  if (language === "es") return "es-ES";
  return "pl-PL";
}

const HOLIDAY_TRANSLATIONS = {
  "Nowy Rok": { en: "New Year's Day", es: "Año Nuevo" },
  "Trzech Króli": { en: "Epiphany", es: "Epifanía" },
  "Wielkanoc (Niedziela)": { en: "Easter Sunday", es: "Domingo de Pascua" },
  "Poniedziałek Wielkanocny": { en: "Easter Monday", es: "Lunes de Pascua" },
  "Święto Pracy": { en: "Labour Day", es: "Día del Trabajador" },
  "Konstytucja 3 Maja": { en: "Constitution Day (May 3)", es: "Día de la Constitución (3 de mayo)" },
  "Zielone Świątki": { en: "Whit Sunday (Pentecost)", es: "Pentecostés" },
  "Boże Ciało": { en: "Corpus Christi", es: "Corpus Christi" },
  "Wniebowzięcie NMP": { en: "Assumption of Mary", es: "Asunción de María" },
  "Wszystkich Świętych": { en: "All Saints' Day", es: "Día de Todos los Santos" },
  "Święto Niepodległości": { en: "Independence Day", es: "Día de la Independencia" },
  "Wigilia Bożego Narodzenia": { en: "Christmas Eve", es: "Nochebuena" },
  "Boże Narodzenie (1. dzień)": { en: "Christmas Day", es: "Navidad" },
  "Boże Narodzenie (2. dzień)": { en: "Second Day of Christmas", es: "San Esteban" },
};

export function translateHolidayName(name, language) {
  if (!name) return null;
  if (language === "pl") return name;
  const entry = HOLIDAY_TRANSLATIONS[name];
  if (!entry) return name;
  return entry[language] || name;
}
