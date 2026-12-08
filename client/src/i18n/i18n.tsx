import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { bn } from "./strings.bn.js";
import { en, type TranslationKey } from "./strings.en.js";
import { hi } from "./strings.hi.js";

export type UiLanguage = "en" | "hi" | "bn";

export const LANGUAGE_STORAGE_KEY = "crisissense.lang";

const DICTS: Readonly<Record<UiLanguage, Record<TranslationKey, string>>> = {
  en,
  hi,
  bn
};

function normalizeUiLanguage(raw: string | null | undefined): UiLanguage {
  if (raw === "hi" || raw === "bn" || raw === "en") {
    return raw;
  }
  return "en";
}

function formatTranslation(
  dict: Record<TranslationKey, string>,
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  const template = dict[key];
  if (!vars) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (_match, name: string) =>
    vars[name] !== undefined ? String(vars[name]) : `{${name}}`
  );
}

export interface LanguageContextValue {
  lang: UiLanguage;
  setLang: (next: UiLanguage) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const defaultTranslate = (key: TranslationKey, vars?: Record<string, string | number>) =>
  formatTranslation(en, key, vars);

const LanguageContext = createContext<LanguageContextValue>({
  lang: "en",
  setLang: () => {},
  t: defaultTranslate
});

function readStoredLanguage(): UiLanguage {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return normalizeUiLanguage(window.localStorage.getItem(LANGUAGE_STORAGE_KEY));
    }
  } catch {
    // Ignore storage access errors
  }
  return "en";
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<UiLanguage>(() => readStoredLanguage());

  const setLang = useCallback((next: UiLanguage) => {
    const normalized = normalizeUiLanguage(next);
    setLangState(normalized);
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) =>
      formatTranslation(DICTS[lang], key, vars),
    [lang]
  );

  return (
    <LanguageContext.Provider value={{ lang, setLang, t }}>{children}</LanguageContext.Provider>
  );
}

export function useT(): LanguageContextValue {
  return useContext(LanguageContext);
}

export { en, hi, bn, type TranslationKey };
