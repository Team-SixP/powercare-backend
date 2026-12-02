import { describe, it, expect } from '@jest/globals';
import { checkDanger } from '../../../src/modules/triage/keywordRules.js';

const check = (description, category = 'OTHER') => checkDanger({ description, category });

describe('keyword danger rules', () => {
  it.each([
    ['The socket in the kitchen is sparking', 'sparks'],
    ['Socket dey spark when I plug iron', 'sparks'],
    ['There is smoke coming from the meter', 'smoke'],
    ['I can perceive burning smell from the wall', 'burning smell'],
    ['The extension cable melted', 'burning smell'],
    ['My son got a shock from the switch', 'shock'],
    ['Current shock me for bathroom', 'shock'],
    ['There are exposed wires near the gate', 'exposed wires'],
    ['Wires hanging outside the staircase', 'exposed wires'],
    ['Rain water is entering the meter box', 'water near electricity'],
    ['The DB caught fire last night', 'fire'],
  ])('flags "%s" as %s', (description, flag) => {
    const result = check(description);
    expect(result.isPotentiallyDangerous).toBe(true);
    expect(result.keywordFlags).toContain(flag);
    expect(result.safetyAdvice.length).toBeGreaterThan(1);
  });

  it.each([
    'No light in the whole flat since 7pm',
    'Voltage is low, fan is turning slowly',
    'My bulb burnt in the parlour, please replace',
    'Tube light don burn for corridor',
    'Prepaid meter shows error code 05',
  ])('does not flag "%s"', (description) => {
    expect(check(description)).toEqual({
      isPotentiallyDangerous: false,
      keywordFlags: [],
      safetyAdvice: [],
    });
  });

  it('still flags a bulb that burnt with a smell', () => {
    expect(check('The bulb burnt and there is a burning smell').isPotentiallyDangerous).toBe(true);
  });

  it('treats the SPARKS_OR_SMOKE category as dangerous even without keywords', () => {
    const result = check('Please come and check the kitchen socket', 'SPARKS_OR_SMOKE');
    expect(result.isPotentiallyDangerous).toBe(true);
    expect(result.keywordFlags).toEqual([]);
    expect(result.safetyAdvice.length).toBeGreaterThan(0);
  });
});
