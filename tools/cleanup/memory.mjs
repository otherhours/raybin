import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const choices = new Set(['keep', 'trash', 'unsure']);
const keyFor = item => `${item.hash}:${item.duplicateOf ? 'copy' : 'original'}`;
const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

// Human choices are examples for later reviews, never automatic decisions.
export class FeedbackMemory {
  constructor(directory) {
    this.path = join(directory, 'feedback.json');
    this.enabled = true; this.records = [];
    try {
      const saved = JSON.parse(readFileSync(this.path, 'utf8'));
      this.enabled = saved.enabled !== false;
      if (!Array.isArray(saved.records)) throw new Error('Invalid feedback history.');
      this.records = saved.records.filter(row => /^[a-f0-9]{64}:(copy|original)$/.test(row.key) && choices.has(row.decision)).slice(-500);
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error(`Could not read saved feedback: ${error.message}`);
    }
  }

  save() {
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify({ version: 1, enabled: this.enabled, records: this.records }, null, 2), { mode: 0o600 });
    renameSync(temporary, this.path);
  }

  remember(item, decision, { source = 'manual', note } = {}) {
    const key = keyFor(item), previous = this.records.find(row => row.key === key);
    this.records = this.records.filter(row => row.key !== key);
    if (decision && source === 'manual' && this.enabled) {
      this.records.push({
        key, decision, duplicate: Boolean(item.duplicateOf), category: text(item.category, 80),
        observations: (item.observations || []).map(value => text(value, 240)).filter(Boolean).slice(0, 4),
        previousSuggestion: item.suggestion || null, previousAIReason: text(item.reason, 600),
        note: note === undefined ? previous?.note || '' : text(note, 500), at: new Date().toISOString(),
      });
      this.records = this.records.slice(-500);
    }
  }

  summary() {
    return {
      enabled: this.enabled, count: this.records.length,
      corrections: this.records.filter(row => row.previousSuggestion && row.previousSuggestion !== row.decision).length,
      examples: this.records.slice(-12).reverse().map(({ key, ...row }) => row),
    };
  }

  context(images) {
    if (!this.enabled) return [];
    const keys = new Set(images.map(keyFor));
    return this.records.filter(row => keys.has(row.key) || row.observations.length || row.note)
      .map((row, index) => ({ row, score: (keys.has(row.key) ? 10000 : 0) + (row.previousSuggestion && row.previousSuggestion !== row.decision ? 1000 : 0) + index }))
      .sort((a, b) => b.score - a.score).slice(0, 24)
      .map(({ row }) => {
        const { key, at, ...example } = row;
        return { ...example, matchingImageIds: images.filter(item => keyFor(item) === key).map(item => item.id) };
      });
  }

  configure({ enabled, forget = false }) {
    if (enabled !== undefined && typeof enabled !== 'boolean') throw new Error('Choose whether to learn from your choices.');
    if (enabled !== undefined) this.enabled = enabled;
    if (forget) this.records = [];
    this.save();
  }
}
