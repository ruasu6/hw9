import {validateNote} from '../site/validation.mjs';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const notes = JSON.parse(await readFile(new URL('../content/notes.json', import.meta.url), 'utf8'));
assert(Array.isArray(notes) && notes.length > 0, 'notes 必須是非空陣列');
const ids = [];
for (const note of notes) {
  const errors = validateNote(note, ids);
  assert(errors.length === 0, `${note.id}: ${errors.join('；')}`);
  ids.push(note.id);
}
JSON.parse(await readFile(new URL('../docs/NOTE_TEMPLATE.json', import.meta.url), 'utf8'));
console.log(`資料檢查通過：${notes.length} 題，${notes.filter(note => note.status === 'ready').length} 題完整解說，ID 不重複、答案與選項格式正確。`);

