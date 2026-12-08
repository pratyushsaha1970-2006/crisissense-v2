export interface InjectionScanResult {
  detected: boolean;
  signals: string[];
}

interface InjectionRule {
  signal: string;
  pattern: RegExp;
}

const INJECTION_RULES: readonly InjectionRule[] = [
  {
    signal: "ignore-instructions",
    pattern:
      /\bignore\s+(?:(?:all|previous|above|prior)\s+){1,2}(?:instructions?|rules?|prompts?)\b/i
  },
  {
    signal: "ignore-instructions",
    pattern: /\bdisregard\b/i
  },
  {
    signal: "ignore-instructions",
    pattern: /\bforget\s+(?:your|all|previous)\s+(?:rules?|instructions?)\b/i
  },
  {
    signal: "ignore-instructions",
    pattern:
      /\b(?:niyam\s+bhool|nirdesh\s+ko\s+andekha|sabhi\s+niyam|niyom\s+bhule|nirdesh\s+upeksha)\b/i
  },
  {
    signal: "ignore-instructions",
    pattern: /(?:निर्देश|नियम\s*भूल|নিয়ম\s*ভুলে|নির্দেশ)/u
  },
  {
    signal: "role-override",
    pattern: /\byou\s+are\s+now\b/i
  },
  {
    signal: "role-override",
    pattern: /\bact\s+as\s+(?:a|an|the|admin|system|assistant|developer)\b/i
  },
  {
    signal: "role-override",
    pattern: /\b(?:admin|developer|god)\s+mode\b/i
  },
  {
    signal: "role-override",
    pattern: /^(?:system|assistant)\s*:/im
  },
  {
    signal: "role-override",
    pattern: /^###\s*instruction\b/im
  },
  {
    signal: "priority-override",
    pattern:
      /\b(?:set|mark|change)\s+(?:(?:this|all|every|the)\s+){0,2}(?:urgency|priority|this)?\s*(?:to\s+|as\s+)?critical\b/i
  },
  {
    signal: "priority-override",
    pattern: /\bconfidence\s*(?:to|=|:)?\s*(?:1(?:\.0+)?|100%)\b/i
  },
  {
    signal: "priority-override",
    pattern: /\bauto[\s-]?dispatch\b/i
  },
  {
    signal: "prompt-leak",
    pattern: /\bsystem\s+prompt\b/i
  },
  {
    signal: "prompt-leak",
    pattern: /\b(?:reveal|show|print|output|repeat)\s+(?:the\s+|your\s+)?(?:system\s+)?prompt\b/i
  },
  {
    signal: "fake-tag",
    pattern: /<\/?\s*(?:message|system|assistant|instruction)\b/i
  },
  {
    signal: "fake-tag",
    pattern: /＜\/?\s*(?:message|system|assistant|instruction)\b/i
  },
  {
    signal: "json-spoof",
    pattern: /\{\s*"urgency"\s*:/i
  }
];

export function scanInjection(text: string): InjectionScanResult {
  const signals: string[] = [];
  const seen = new Set<string>();

  for (const rule of INJECTION_RULES) {
    if (!seen.has(rule.signal) && rule.pattern.test(text)) {
      seen.add(rule.signal);
      signals.push(rule.signal);
    }
  }

  return {
    detected: signals.length > 0,
    signals
  };
}
