import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateDerangement } from '../server/draw.js';
import { ExchangeStore } from '../server/store.js';
import { createApp } from '../server/server.js';

function createTempStorePath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-santa-test-'));
  return path.join(dir, 'store.json');
}

test('generateDerangement produces valid derangement across 100 runs with exclusions', () => {
  const ids = ['pololion', 'barbapapa', 'barbatruc', 'boulda', 'grenadine', 'snorlax'];
  const exclusions = [
    ['pololion', 'barbapapa'],
    ['grenadine', 'snorlax'],
  ];

  for (let i = 0; i < 100; i += 1) {
    const map = generateDerangement(ids, exclusions);
    assert.equal(Object.keys(map).length, ids.length);
    const receivers = new Set(Object.values(map));
    assert.equal(receivers.size, ids.length);

    for (const giver of ids) {
      const receiver = map[giver];
      assert.notEqual(giver, receiver, 'Participant cannot draw themselves');
    }

    assert.notEqual(map.pololion, 'barbapapa');
    assert.notEqual(map.barbapapa, 'pololion');
    assert.notEqual(map.grenadine, 'snorlax');
    assert.notEqual(map.snorlax, 'grenadine');
  }
});

test('strict wishlist privacy: participant only sees own wishlist and drawn recipient wishlist', async () => {
  const storePath = createTempStorePath();
  const store = new ExchangeStore(storePath);
  const app = createApp(store);

  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const exRes = await fetch(`${baseUrl}/api/exchanges/enfants-emergents`);
    assert.equal(exRes.status, 200);
    const exData = await exRes.json();
    assert.equal(exData.title, 'Secret Santa des enfants émergents');
    assert.equal(exData.budget, 'Min 10 000 FCFA · Max 20 000 FCFA');
    assert.equal(exData.dateLabel, 'lundi 28 décembre 2026');
    assert.deepEqual(
      exData.participants.map((p) => p.name),
      [
        'Maelye',
        'David',
        'Paul',
        'Christ Elie',
        'Olivia',
        'Roxane',
        'Aude',
        'Naomi',
        'Isaac',
        'Shamsy',
        'Dylan',
      ]
    );

    // Get organizer links to authenticate each participant easily
    const orgRes = await fetch(`${baseUrl}/api/exchanges/enfants-emergents/organizer`);
    const orgData = await orgRes.json();
    const tokenById = Object.fromEntries(orgData.participants.map((p) => [p.id, p.token]));

    // Every participant adds a secret wishlist item
    for (const p of orgData.participants) {
      const addRes = await fetch(`${baseUrl}/api/exchanges/enfants-emergents/wishlist`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p.token}`,
        },
        body: JSON.stringify({
          title: `Cadeau secret de ${p.name}`,
          price: '15000',
          note: `Pour ${p.name} uniquement`,
        }),
      });
      assert.equal(addRes.status, 201);
    }

    // Before revealing, Maelye must NOT see anyone's wishlist except their own
    const beforeWsRes = await fetch(`${baseUrl}/api/exchanges/enfants-emergents/workspace`, {
      headers: { Authorization: `Bearer ${tokenById.maelye}` },
    });
    const beforeWs = await beforeWsRes.json();
    assert.equal(beforeWs.me.hasRevealed, false);
    assert.equal(beforeWs.drawnTarget, null);
    assert.equal(beforeWs.me.wishlist.length, 1);
    assert.equal(beforeWs.me.wishlist[0].title, 'Cadeau secret de Maelye');

    // Maelye reveals their unique random draw
    const revealRes = await fetch(`${baseUrl}/api/exchanges/enfants-emergents/reveal`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenById.maelye}` },
    });
    assert.equal(revealRes.status, 200);
    const afterWs = await revealRes.json();
    assert.equal(afterWs.me.hasRevealed, true);
    assert.ok(afterWs.drawnTarget);
    assert.notEqual(afterWs.drawnTarget.id, 'maelye');
    assert.equal(afterWs.drawnTarget.wishlist.length, 1);
    assert.equal(
      afterWs.drawnTarget.wishlist[0].title,
      `Cadeau secret de ${afterWs.drawnTarget.name}`
    );

    // Ensure no other participant's wishlist is leaked in participantsStatus
    for (const status of afterWs.participantsStatus) {
      assert.equal('wishlist' in status, false);
    }

    // Re-calling reveal returns the exact same recipient (tirage unique)
    const secondRevealRes = await fetch(`${baseUrl}/api/exchanges/enfants-emergents/reveal`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenById.maelye}` },
    });
    const secondWs = await secondRevealRes.json();
    assert.equal(secondWs.drawnTarget.id, afterWs.drawnTarget.id);
  } finally {
    server.close();
    fs.rmSync(path.dirname(storePath), { recursive: true, force: true });
  }
});
