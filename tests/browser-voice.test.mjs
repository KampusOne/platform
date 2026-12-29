import test from 'node:test';
import assert from 'node:assert/strict';
import { bestVoice, breaths, browserSpeaks } from '../mobile/src/lib/browser-speech.ts';

test('the nearest and most natural voice is chosen', () => {
  const voices = [{ lang: 'en-US', name: 'Samantha' }, { lang: 'fr-FR', name: 'Thomas' }, { lang: 'en-GB', name: 'Google UK English Male' }, { lang: 'en-GB', name: 'Google UK English Female' }, { lang: 'en_NG', name: 'Microsoft Abeo Online (Natural)' }, { lang: 'en-NG', name: 'Microsoft Ezinne Online (Natural)' }];
  assert.equal(bestVoice(voices, true).name, 'Microsoft Abeo Online (Natural)');
  assert.equal(bestVoice(voices, false).name, 'Microsoft Ezinne Online (Natural)');
  assert.equal(bestVoice(voices.slice(0, 4), true).name, 'Google UK English Male');
  assert.equal(bestVoice(voices.slice(0, 2), true).name, 'Samantha');
  assert.equal(bestVoice([{ lang: 'fr-FR', name: 'Thomas' }], false), undefined);
});
test('a long lesson is read in short breaths and nothing is lost', () => {
  const lesson = 'Ohm’s law is short. ' + 'The voltage across a conductor grows with the current that flows through it, as long as the temperature stays the same, '.repeat(5) + 'and that is all. V = 3 A × 2 Ω = 6 V. Is 6.5 V more? Yes!';
  const parts = breaths(lesson);
  assert.ok(parts.length > 3);
  assert.ok(parts.every((part) => part.length <= 200 && part.trim() === part && part), JSON.stringify(parts.map((part) => part.length)));
  assert.equal(parts.join(' ').replace(/\s+/g, ' '), lesson.replace(/\s+/g, ' ').trim());
  assert.deepEqual(breaths('   '), []);
  assert.deepEqual(breaths('Short. Very short.'), ['Short. Very short.']);
  assert.ok(breaths('a'.repeat(450)).every((part) => part.length <= 200));
});
test('without a browser nothing is promised', () => { assert.equal(browserSpeaks(), false); });
