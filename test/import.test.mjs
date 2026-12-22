import assert from 'node:assert/strict';
import { test } from 'node:test';

import {importBookFile} from '../web/lib/fileimport.js';
const txt = data => importBookFile(new File([data], 'Книга.txt'));

test('recognizes Russian front matter, standalone Roman numerals, starred part titles and epilogue', async () => {
  const book = await txt('Автор\n\nКНИГА\nРоман\n  *ЧАСТЬ ПЕРВАЯ* \nI\nТекст.\nII\nПродолжение.\n' +
    'ЧАСТЬ ВТОРАЯ\nIV\nПродолжение.\nЧАСТЬ ТРЕТЬЯ\nI\nВечер.\nЭПИЛОГ\nI\nПеред финалом.\nII\nФинал.');
  assert.deepEqual(book.chapters.map(c => c.title), [
    'Титульная страница', 'ЧАСТЬ ПЕРВАЯ · I', 'ЧАСТЬ ПЕРВАЯ · II', 'ЧАСТЬ ВТОРАЯ · IV',
    'ЧАСТЬ ТРЕТЬЯ · I', 'ЭПИЛОГ · I', 'ЭПИЛОГ · II'
  ]);
  assert.deepEqual(book.chapters[0].paragraphs, ['Автор', 'КНИГА', 'Роман']);
  assert.deepEqual(book.chapters.at(-1).paragraphs, ['Финал.']);
});

test('preserves epigraphs, ordinary numbered chapters and non-heading lines', async () => {
  const { chapters } = await txt('Часть первая\r\nЭпиграф.\r\nI\r\nУтро.\n* * *\nДень.\nXXXIV.\nВечер.');
  assert.deepEqual(chapters.map(c => c.title), ['Часть первая', 'Часть первая · I', 'Часть первая · XXXIV.']);
  assert.deepEqual(chapters[0].paragraphs, ['Эпиграф.']);
  assert.deepEqual(chapters[1].paragraphs, ['Утро.', '* * *', 'День.']);
  assert.equal((await txt('Глава 1\nОбычный текст.')).chapters[0].title, 'Глава 1');
  assert.equal((await txt('Моя книга')).chapters[0].title, 'Книга');
});

test('bounds chapter size by paragraphs and characters, without breaking surrogate pairs', async () => {
  const long = 'а'.repeat(79999) + '🌒' + 'Текст. '.repeat(200000) + 'Конец.';
  const { chapters } = await txt('Глава первая\n' + long);
  assert.ok(chapters.length > 10);
  assert.equal(chapters[0].title, 'Глава первая');
  assert.equal(chapters[1].title, 'Глава первая · 2');
  for (const c of chapters) {
    const text = c.paragraphs.join('\n');
    assert.ok(text.length <= 80000);
    assert.ok(text.isWellFormed());
  }
  assert.equal(chapters.flatMap(c => c.paragraphs).join(''), long);
  const lines = Array.from({ length: 5000 }, (_, i) => 'Строка номер ' + i);
  const many = await txt(lines.join('\n'));
  assert.ok(many.chapters.every(c => c.paragraphs.length <= 2000));
  assert.deepEqual(many.chapters.flatMap(c => c.paragraphs), lines);
});

test('UTF-16 and Windows-1251 text, corrupted and oversized inputs', async () => {
  assert.deepEqual((await txt(Buffer.from('\ufeffПривет!', 'utf16le'))).chapters[0].paragraphs, ['Привет!']);
  assert.deepEqual((await txt(Buffer.from([207, 240, 232, 226, 229, 242]))).chapters[0].paragraphs, ['Привет']);
  await assert.rejects(txt('x'.repeat(4000001)), /Слишком большая книга/);
  await assert.rejects(txt('binary\x00data'), /текстовый файл/);
  await assert.rejects(txt(''), /Файл пуст/);
  await assert.rejects(importBookFile(new File(['bad'], 'file.epub')), /не удалось прочитать EPUB/i);
  await assert.rejects(importBookFile(new File(['bad'], 'file.pdf')), /Неизвестный формат/);
});
