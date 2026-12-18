import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle } from '../clean-title.js';

const cases = [
  ['Panjabi MC - Mundian To Bach Ke (Official Video) | Sony Music', 'T-Series', 'Mundian To Bach Ke', 'Panjabi MC'],
  ['Don\'t You Worry Child', 'Swedish House Mafia - Topic', 'Don\'t You Worry Child', 'Swedish House Mafia'],
  ['Jazzy B - Naag [4K]', 'Jazzy B Official', 'Naag', 'Jazzy B'],
  ['Video Games', 'Lana Del Rey', 'Video Games', 'Lana Del Rey'],
  ['Lana Del Rey - Video Games', '', 'Video Games', 'Lana Del Rey'],
  ['Song - Zed Quartz - Topic', '', 'Song', 'Zed Quartz'],
  ['Levels (Avicii Remix)', 'Avicii', 'Levels', 'Avicii'],
  ['Zed Quartz - Song ft. Other (Lyrics)', '', 'Song', 'Zed Quartz'],
  ['Zed Quartz - Song - Radio Edit', '', 'Song', 'Zed Quartz'],
  ['Zed Quartz - Song - Remastered 2011', '', 'Song', 'Zed Quartz'],
  ['Zed Quartz - Song [Official Audio] (HD)', '', 'Song', 'Zed Quartz'],
  ['(I Can\'t Get No) Satisfaction', 'The Rolling Stones', '(I Can\'t Get No) Satisfaction', 'The Rolling Stones'],
  ['Song', 'Artist A feat. Artist B', 'Song', 'Artist A feat. Artist B'],
  ['Mundian To Bach Ke - Panjabi MC', 'Panjabi MC', 'Mundian To Bach Ke', 'Panjabi MC'],
  ['Song Official Video', 'Zed Quartz', 'Song', 'Zed Quartz'],
  ['Song (Zed Quartz Remix)', 'Someone Else', 'Song', 'Someone Else'],
  ['Song', 'ZedQuartzVEVO', 'Song', 'ZedQuartz'],
];

for (const [title, artist, wantTitle, wantArtist] of cases) {
  test(`cleans ${JSON.stringify(title)} by ${JSON.stringify(artist)}`, () => {
    assert.deepEqual(cleanTitle({ title, artist }), { title: wantTitle, artist: wantArtist });
  });
}

test('gives null when the artist cannot be told', () => {
  const nulls = [
    { title: 'Some random video', artist: '' },
    { title: 'Naag', artist: 'Sony Music India' },
    { title: 'Naag', artist: 'T-Series' },
    { title: 'Naag', artist: 'Unknown Artist' },
    { title: 'A - B - C', artist: '' },
    { title: '', artist: 'Zed Quartz' },
    { title: '(Official Video)', artist: 'Zed Quartz' },
    { title: 'x'.repeat(500), artist: 'Zed Quartz' },
    { title: 'Song', artist: 'y'.repeat(300) },
  ];
  for (const song of nulls) assert.equal(cleanTitle(song), null, JSON.stringify(song).slice(0, 60));
});

test('never throws on odd input', () => {
  for (const value of [undefined, null, 5, 'x', [], {}, { title: 5, artist: {} }, { title: {}, artist: 'a' }]) {
    assert.doesNotThrow(() => cleanTitle(value));
  }
});
