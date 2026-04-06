/**
 * A/B Testing Framework for Prompt Variants
 *
 * Supports weighted random selection of prompt variants.
 * Tracks which variant was used per call for performance analysis.
 *
 * Usage:
 *   Store variant ID in session, log to DB alongside pass/fail.
 *   Query: SELECT prompt_variant, COUNT(*), AVG(pass::int) FROM calls GROUP BY prompt_variant
 *
 * @fileoverview Prompt A/B testing
 */

/**
 * Prompt variant definitions.
 * Each variant has a weight (higher = more likely to be selected).
 * Set a variant's weight to 0 to disable it.
 */
const promptVariants = {
  // Default — current production prompt
  'v1-standard': {
    weight: 100,
    description: 'Standard Morgan persona, structured call flow',
    // No modifications — uses the default SYSTEM_PROMPT as-is
    modifications: {},
  },

  // Example variant — uncomment and adjust to test
  // 'v2-casual': {
  //   weight: 0, // Set >0 to enable
  //   description: 'More casual tone, less structured',
  //   modifications: {
  //     temperatureOverride: 0.7,
  //     promptSuffix: '\n\nADDITIONAL STYLE NOTE: Be extra conversational and casual. Use contractions freely. Sound like a friendly neighbor, not a corporate receptionist.',
  //   },
  // },

  // Example: shorter responses for faster calls
  // 'v3-ultra-brief': {
  //   weight: 0,
  //   description: 'Ultra-brief responses, faster call completion',
  //   modifications: {
  //     promptSuffix: '\n\nSTYLE OVERRIDE: Keep every response under 15 words. Be extremely concise.',
  //     maxTokensOverride: 200,
  //   },
  // },
};

/**
 * Select a prompt variant using weighted random selection
 * @returns {{ id: string, variant: Object }} Selected variant
 */
export function selectVariant() {
  const active = Object.entries(promptVariants).filter(([, v]) => v.weight > 0);
  if (active.length === 0) return { id: 'v1-standard', variant: promptVariants['v1-standard'] };
  if (active.length === 1) return { id: active[0][0], variant: active[0][1] };

  const totalWeight = active.reduce((sum, [, v]) => sum + v.weight, 0);
  let random = Math.random() * totalWeight;

  for (const [id, variant] of active) {
    random -= variant.weight;
    if (random <= 0) return { id, variant };
  }

  // Fallback
  return { id: active[0][0], variant: active[0][1] };
}

/**
 * Apply variant modifications to the prompt and config
 * @param {string} systemPrompt - Base system prompt
 * @param {Object} variant - Selected variant
 * @returns {{ prompt: string, temperature?: number, maxTokens?: number }}
 */
export function applyVariant(systemPrompt, variant) {
  const result = { prompt: systemPrompt };

  if (variant.modifications?.promptSuffix) {
    result.prompt += variant.modifications.promptSuffix;
  }
  if (variant.modifications?.promptPrefix) {
    result.prompt = variant.modifications.promptPrefix + result.prompt;
  }
  if (variant.modifications?.temperatureOverride) {
    result.temperature = variant.modifications.temperatureOverride;
  }
  if (variant.modifications?.maxTokensOverride) {
    result.maxTokens = variant.modifications.maxTokensOverride;
  }

  return result;
}

export { promptVariants };
