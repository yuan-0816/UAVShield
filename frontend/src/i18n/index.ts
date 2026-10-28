import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import { zhTW } from "./zh-TW";

void i18n.use(initReactI18next).init({
  lng: "zh-TW",
  fallbackLng: "zh-TW",
  supportedLngs: ["zh-TW"],
  resources: { "zh-TW": zhTW },
  interpolation: { escapeValue: false },
});

export default i18n;
