// Pick without repetition within a round, and never repeat the current puzzle.
// Rule-change mode excludes the current rule IDs even across board sizes.
export class WankoDeck {
  constructor(bank, random = Math.random) {
    if (bank?.format !== 'puzzle-box/wanko-bank-v1' || !Array.isArray(bank.groups) || bank.groups.length < 2)
      throw new Error('invalid wanko bank');
    this.groups = bank.groups;
    this.random = random;
    this.seen = new Set();
  }

  pick(current, same) {
    const ruleKey = item => item.request.rules.map(rule => rule.id).sort().join(',');
    const groups = same
      ? this.groups.filter(group => group.includes(current))
      : this.groups.filter(group => !current || ruleKey(group[0]) !== ruleKey(current));
    const choices = groups.filter(group => group.some(item => item !== current));
    if (!choices.length) throw new Error('empty wanko selection');
    let fresh = choices.filter(group => group.some(item => item !== current && !this.seen.has(item)));
    // With "same" only recycle this recipe; preserve other recipes' history.
    if (!fresh.length) {
      for (const group of choices) for (const item of group) this.seen.delete(item);
      fresh = choices;
    }
    const group = fresh[Math.floor(this.random() * fresh.length)];
    const puzzles = group.filter(item => item !== current && !this.seen.has(item));
    return puzzles[Math.floor(this.random() * puzzles.length)];
  }

  served(item) {
    this.seen.add(item);
  }
}
