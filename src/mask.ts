/**
 * Mask anything shaped like a secret before it is written to the change log.
 * Patterns follow the spirit of AI-DLC's own key and token masking.
 */
const PATTERNS: Array<[RegExp, string]> = [
  [/\bAKIA[0-9A-Z]{16}\b/g, "AKIA****"],
  [/\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/g, "gh_****"],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}\b/g, "sk-****"],
  [/\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{10,}\b/g, "$1_$2_****"],
  [/\bwhsec_[A-Za-z0-9]{10,}\b/g, "whsec_****"],
  [/\bnpm_[A-Za-z0-9]{30,}\b/g, "npm_****"],
  [/\b(bees|sess)_[0-9a-f]{32,}\b/g, "$1_****"],
  [/\bglpat-[A-Za-z0-9_-]{20,}\b/g, "glpat-****"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, "xox-****"],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, "AIza****"],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1****"],
  [/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----)/g, "$1****$2"],
  [
    /\b((?:api[_-]?key|secret|token|password|passwd|pwd|access[_-]?key|client[_-]?secret)\s*[:=]\s*)(["']?)[^\s"']{4,}\2/gi,
    "$1$2****$2",
  ],
  [/(\/\/[^:/\s]+:)[^@/\s]{3,}(@)/g, "$1****$2"],
];

export function mask(text: string): string {
  let out = text;
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
}
