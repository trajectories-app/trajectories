/**
 * Human-readable model names for the identifiers agent stores record.
 *
 * "moonshotai/kimi-k2.6" reads as "Kimi K2.6" and "claude-opus-4-8" as
 * "Opus 4.8"; the exact identifier stays available in tooltips and the
 * Inspector, so nothing is lost — only the default surface changes.
 */

const ACRONYMS = new Set(["gpt", "glm", "llm", "moe", "ai"]);

const FAMILY_CAPITALS: Record<string, string> = {
  gpt: "GPT",
  glm: "GLM",
  deepseek: "DeepSeek",
  openai: "OpenAI",
  qwq: "QwQ",
};

function capitalizeToken(token: string): string {
  const lower = token.toLowerCase();
  if (FAMILY_CAPITALS[lower]) return FAMILY_CAPITALS[lower];
  if (ACRONYMS.has(lower)) return lower.toUpperCase();
  // Version-ish tokens ("4o", "k2.6", "v3") capitalize their letter parts.
  if (/^[a-z]\d/.test(lower)) {
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  }
  if (/^\d/.test(lower)) return lower;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** "claude-opus-4-8" → "Opus 4.8"; trailing -N-M becomes a dotted version. */
function cleanClaudeName(id: string): string | undefined {
  const body = id
    .replace(/^claude-/, "")
    .replace(/-(latest|\d{8})$/, "")
    .replace(/-(\d{4}-\d{2}-\d{2})$/, "");
  const dotted = body.replace(/-(\d+)-(\d+)$/, "-$1.$2");
  const tokens = dotted.split("-").filter(Boolean);
  if (!tokens.length) return undefined;
  // "3-5-sonnet" style puts the family last; move the version behind it.
  if (/^\d/.test(tokens[0]) && tokens.length > 1 && /^[a-z]/i.test(tokens.at(-1)!)) {
    const family = tokens.pop()!;
    return [capitalizeToken(family), tokens.join(".")].join(" ");
  }
  return tokens.map(capitalizeToken).join(" ");
}

export function cleanModelName(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const trimmed = id.trim();
  if (!trimmed) return undefined;
  // Drop a provider prefix ("moonshotai/…", "us.anthropic.…").
  const base = trimmed.split("/").filter(Boolean).at(-1) ?? trimmed;
  if (/^claude-/.test(base)) {
    return cleanClaudeName(base) ?? base;
  }
  // "gemma4:12b" → "gemma4 12b"; strip a date-stamp suffix.
  const tokens = base
    .replace(/-(latest|preview|\d{8}|\d{4}-\d{2}-\d{2})$/, "")
    .split(/[:\s_-]+/)
    .filter(Boolean);
  if (!tokens.length) return base;
  const cleaned = tokens
    .flatMap((token) => {
      // "gemma4" → ["gemma", "4"], but keep "k2.6" and "4o" together.
      const match = token.match(/^([a-z]{2,})(\d[\d.]*[a-z]?)$/i);
      return match ? [match[1], match[2]] : [token];
    })
    .map(capitalizeToken)
    .join(" ");
  return cleaned || base;
}
