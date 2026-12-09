// Wanko-soba mode: small, already verified puzzles served one after another.
// The bank is built offline (examples/generate_wanko_bank.py), so switching to
// the next puzzle never waits for the solver.
export const BANK_FORMAT = 'puzzle-box/wanko-bank-v2';

const groupKey = item => [item.request.family, item.request.rows, ...item.request.rules.map(rule => rule.id).sort()].join('|');
const ruleKey = item => [item.request.family, ...item.request.rules.map(rule => rule.id).sort()].join('|');

export class WankoDeck {
  constructor(bank, random = Math.random) {
    if (bank?.format !== BANK_FORMAT || !Array.isArray(bank.groups) || bank.groups.length < 2
      || bank.groups.some(group => !Array.isArray(group) || group.length < 2))
      throw new Error('invalid wanko bank');
    this.groups = bank.groups;
    this.random = random;
    this.seen = new Set();
  }

  // "next" changes the rules (any size); "same" keeps the rules and the size.
  // Within a round nothing repeats, and the current puzzle never comes twice
  // in a row. Exhausting a selection starts a new round for that selection only.
  pick(current, same = false) {
    const groups = same
      ? this.groups.filter(group => current && groupKey(group[0]) === groupKey(current))
      : this.groups.filter(group => !current || ruleKey(group[0]) !== ruleKey(current));
    const choices = groups.filter(group => group.some(item => item !== current));
    if (!choices.length) throw new Error('empty wanko selection');
    let fresh = choices.filter(group => group.some(item => item !== current && !this.seen.has(item)));
    if (!fresh.length) {
      for (const group of choices) for (const item of group) this.seen.delete(item);
      fresh = choices;
    }
    const group = fresh[Math.floor(this.random() * fresh.length)];
    const puzzles = group.filter(item => item !== current && !this.seen.has(item));
    const item = puzzles[Math.floor(this.random() * puzzles.length)];
    this.seen.add(item);
    return item;
  }
}
