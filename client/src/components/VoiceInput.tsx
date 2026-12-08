import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useT, type UiLanguage } from "../i18n/i18n.js";

type SpeechLocale = "en-IN" | "hi-IN" | "bn-IN";

interface SpeechAlternativeLike {
  transcript: string;
}

interface SpeechResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechAlternativeLike | undefined;
}

interface SpeechResultListLike {
  length: number;
  [index: number]: SpeechResultLike | undefined;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface WindowWithSpeechRecognition {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

const AUTO_STOP_MS = 60_000;

const VOICE_LANG_OPTIONS: readonly {
  value: SpeechLocale;
  labelKey: "voice.lang.enIn" | "voice.lang.hiIn" | "voice.lang.bnIn";
}[] = [
  { value: "en-IN", labelKey: "voice.lang.enIn" },
  { value: "hi-IN", labelKey: "voice.lang.hiIn" },
  { value: "bn-IN", labelKey: "voice.lang.bnIn" }
];

function uiLangToSpeechLocale(lang: UiLanguage): SpeechLocale {
  switch (lang) {
    case "hi":
      return "hi-IN";
    case "bn":
      return "bn-IN";
    case "en":
      return "en-IN";
  }
}

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as unknown as WindowWithSpeechRecognition;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export interface VoiceInputProps {
  onTranscript: (text: string) => void;
  disabled?: boolean;
}

export function VoiceInput({ onTranscript, disabled = false }: VoiceInputProps) {
  const { lang, t } = useT();
  const selectId = useId();

  const [manualSpeechLang, setManualSpeechLang] = useState<SpeechLocale | null>(null);
  const speechLang: SpeechLocale = manualSpeechLang ?? uiLangToSpeechLocale(lang);
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const gotResultRef = useRef<boolean>(false);
  const quickEmptyEndStreakRef = useRef<number>(0);
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  const stopListening = useCallback((resetStreak = true) => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (resetStreak) {
      quickEmptyEndStreakRef.current = 0;
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // Ignore errors if already stopped
      }
    }
    setIsListening(false);
    setInterimText("");
  }, []);

  // Stop on Escape while listening
  useEffect(() => {
    if (!isListening) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        stopListening();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isListening, stopListening]);

  // Stop on unmount
  useEffect(() => {
    return () => {
      stopListening();
    };
  }, [stopListening]);

  const SpeechRecognitionCtor = getSpeechRecognitionConstructor();

  if (!SpeechRecognitionCtor) {
    return (
      <p className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300">
        {t("voice.unsupported")}
      </p>
    );
  }

  function handleToggleListening() {
    if (isListening) {
      stopListening();
      return;
    }

    if (!SpeechRecognitionCtor) {
      return;
    }

    setErrorMsg(null);
    setInterimText("");
    startedAtRef.current = Date.now();
    gotResultRef.current = false;

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = speechLang;
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      const finals: string[] = [];
      let interim = "";

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (!res) continue;
        const transcript = res[0]?.transcript ?? "";
        if (res.isFinal) {
          const clean = transcript.trim();
          if (clean.length > 0) {
            finals.push(clean);
          }
        } else {
          interim += transcript;
        }
      }

      if (interim.trim().length > 0 || finals.length > 0) {
        gotResultRef.current = true;
        quickEmptyEndStreakRef.current = 0;
      }

      setInterimText(interim.trim());
      if (finals.length > 0) {
        onTranscriptRef.current(finals.join(" "));
        setInterimText("");
      }
    };

    recognition.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setErrorMsg(t("voice.error.notAllowed"));
      } else if (event.error === "no-speech") {
        setErrorMsg(t("voice.error.noSpeech"));
      } else if (event.error === "network") {
        setErrorMsg(t("voice.error.network"));
      } else {
        setErrorMsg(t("voice.error.generic"));
      }
      stopListening();
    };

    recognition.onend = () => {
      const elapsedMs = Date.now() - startedAtRef.current;
      if (!gotResultRef.current && elapsedMs <= 1000) {
        quickEmptyEndStreakRef.current += 1;
        if (quickEmptyEndStreakRef.current >= 2) {
          setErrorMsg(t("voice.error.network"));
          quickEmptyEndStreakRef.current = 0;
        }
      } else {
        quickEmptyEndStreakRef.current = 0;
      }
      stopListening(false);
    };

    recognitionRef.current = recognition;
    setIsListening(true);

    timeoutRef.current = window.setTimeout(() => {
      stopListening();
    }, AUTO_STOP_MS);

    try {
      recognition.start();
    } catch {
      setErrorMsg(t("voice.error.generic"));
      stopListening();
    }
  }

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
      <div className="flex flex-wrap items-end gap-2.5">
        <div className="min-w-[160px] flex-1">
          <label htmlFor={selectId} className="block text-xs font-medium text-slate-300 mb-1">
            {t("voice.langLabel")}
          </label>
          <select
            id={selectId}
            value={speechLang}
            disabled={isListening || disabled}
            onChange={(e) => {
              setManualSpeechLang(e.target.value as SpeechLocale);
            }}
            className="min-h-11 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs sm:text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            {VOICE_LANG_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey)}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          aria-pressed={isListening}
          disabled={disabled}
          onClick={handleToggleListening}
          className={`min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border px-4 py-2 text-xs sm:text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 motion-reduce:transition-none ${
            isListening
              ? "border-rose-400 bg-rose-700 text-white hover:bg-rose-600"
              : "border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700"
          }`}
        >
          {isListening ? t("voice.stopButton") : t("voice.startButton")}
        </button>
      </div>

      <p aria-live="polite" aria-atomic="true" className="text-xs text-sky-200 min-h-4">
        {interimText ? t("voice.interimPrefix", { text: interimText }) : ""}
      </p>

      {errorMsg && (
        <p
          role="alert"
          className="rounded-md border border-rose-500/60 bg-rose-950/70 px-3 py-2 text-xs text-rose-200"
        >
          {errorMsg}
        </p>
      )}

      <p className="text-xs text-slate-300">{t("voice.privacyNote")}</p>
    </div>
  );
}
