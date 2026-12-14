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
  // .env-style assignments whose name says secret: STRIPE_SECRET_KEY=..., export DB_PASSWORD="..."
  [
    /\b([A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PWD|CREDENTIALS?|PRIVATE|AUTH)[A-Z0-9_]*\s*=\s*)(["']?)[^\s"']{4,}\2/g,
    "$1$2****$2",
  ],
  [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "jwt.****"],
  [/\bya29\.[A-Za-z0-9_-]{20,}/g, "ya29.****"],
  [/\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, "SG.****"],
  [/\bhf_[A-Za-z0-9]{30,}\b/g, "hf_****"],
  [/\b(?:ASIA|AROA|AIDA)[0-9A-Z]{16}\b/g, "AWS****"],
  [/(aws_secret_access_key\s*[:=]\s*)(["']?)[A-Za-z0-9/+=]{30,}\2/gi, "$1$2****$2"],
  [/\bdckr_pat_[A-Za-z0-9_-]{20,}/g, "dckr_pat_****"],
  [/\b(?:pypi|cfat|cfut)-[A-Za-z0-9_-]{30,}/g, "token-****"],
  [/\bAC[0-9a-f]{32}\b|\bSK[0-9a-f]{32}\b/g, "twilio-****"],
];

/** Files whose contents are secrets: kept out of change records' file lists (their names stay in summaries). */
const SECRET_FILES = /(^|\/)(\.env(\.[^/]*)?|\.envrc|\.netrc|\.npmrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|credentials(\.[^/]*)?|secrets?\.(json|ya?ml|toml)|[^/]*\.(pem|key|p12|pfx|jks|keystore))$/i;

export function isSecretFile(path: string): boolean {
  return SECRET_FILES.test(path.replace(/\\/g, "/")) && !/\.(example|sample|template)$/i.test(path);
}

/** How many values were masked in `text` (each masked value carries ****). */
export function maskedCount(text: string): number {
  return (text.match(/\*\*\*\*/g) ?? []).length;
}

export function mask(text: string): string {
  let out = text;
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
}
