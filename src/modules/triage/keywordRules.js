// Instant danger check, run inside the request before the response (no AI involved).
// Matches English and common Nigerian Pidgin phrasing in the description.

/** Each rule: the flag stored on the report, the patterns that trigger it, and advice for the resident. */
export const DANGER_RULES = [
  {
    flag: 'sparks',
    patterns: [
      /\bspark(s|ed|ing)?\b/,
      /\bdey spark\b/,
      /\barc(ing)?\b/,
      /\bflash(es|ing)?\b.*\b(socket|switch|wire|meter)\b/,
    ],
    advice: 'Do not touch the socket, switch or appliance that is sparking.',
  },
  {
    flag: 'smoke',
    patterns: [/\bsmok(e|ing|y)\b/, /\bdey smoke\b/],
    advice: 'If you see smoke, leave the area and keep others away.',
  },
  {
    flag: 'burning smell',
    patterns: [
      /\bburn(ing|t|ed)?\b/,
      /\bmelt(ed|ing)?\b/,
      /\bscorch(ed)?\b/,
      /\bdey hot\b/,
      /\boverheat(ing|ed)?\b/,
    ],
    // "My bulb burnt / tube don burn" means a blown bulb, not a fire (unless something smells or melts).
    unless: [
      /\b(bulbs?|lamps?|tubes?|fluorescents?)\b[^.]{0,25}\bburn|\bburn(t|ed)?\b[^.]{0,15}\b(bulbs?|lamps?|tubes?)\b/,
    ],
    unlessAlso: /\b(smell|melt|scorch|smok|hot)/,
    advice:
      'A burning smell can mean a hidden fire. Switch off the main breaker if it is safe to reach.',
  },
  {
    flag: 'fire',
    patterns: [/\bfire\b/, /\bflames?\b/, /\bcaught fire\b/],
    advice:
      'If there is fire, leave the building and call the fire service (112). Never use water on an electrical fire.',
  },
  {
    flag: 'shock',
    patterns: [
      /\bshock(ed|ing|s)?\b/,
      /\belectrocut(e|ed|ion)?\b/,
      /\bcurrent (shock|hold|catch|touch)\b/,
      /\bjolt(ed)?\b/,
    ],
    advice:
      'Do not touch anything that gave a shock. If someone is hurt, do not touch them while they are in contact with the source; switch off the power first.',
  },
  {
    flag: 'exposed wires',
    patterns: [
      /\b(exposed|naked|bare|open|hanging|loose|cut) (live )?wires?\b/,
      /\bwires? (dey )?(exposed|hanging|outside|open)\b/,
    ],
    advice: 'Keep children and pets away from exposed wires and do not try to cover them yourself.',
  },
  {
    flag: 'water near electricity',
    patterns: [
      /\b(water|rain|flood(ing|ed)?|leak(ing)?)\b.*\b(socket|meter|switch|wire|wiring|db|distribution board)\b/,
      /\b(socket|meter|switch|wire|wiring)\b.*\b(wet|water|rain|flood(ing|ed)?|leak(ing)?)\b/,
    ],
    advice:
      'Water and electricity are dangerous together. Stay out of wet areas near sockets or the meter.',
  },
];

const GENERAL_ADVICE =
  'A technician has been alerted. Keep away from the fault until it has been checked.';

/**
 * Checks a report for danger signs.
 * @param {{ description: string, category: string }} report
 * @returns {{ isPotentiallyDangerous: boolean, keywordFlags: string[], safetyAdvice: string[] }}
 */
export function checkDanger({ description, category }) {
  const text = description.toLowerCase();
  const matched = DANGER_RULES.filter((rule) => {
    if (!rule.patterns.some((pattern) => pattern.test(text))) return false;
    const excused =
      rule.unless?.some((pattern) => pattern.test(text)) && !rule.unlessAlso?.test(text);
    return !excused;
  });
  const keywordFlags = matched.map((rule) => rule.flag);
  const isPotentiallyDangerous = matched.length > 0 || category === 'SPARKS_OR_SMOKE';
  if (!isPotentiallyDangerous) return { isPotentiallyDangerous, keywordFlags, safetyAdvice: [] };

  const advice = matched.map((rule) => rule.advice);
  if (advice.length === 0) advice.push(DANGER_RULES[0].advice, DANGER_RULES[1].advice);
  return { isPotentiallyDangerous, keywordFlags, safetyAdvice: [...advice, GENERAL_ADVICE] };
}
