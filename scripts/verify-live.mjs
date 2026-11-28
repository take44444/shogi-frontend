#!/usr/bin/env node
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const origin = new URL(process.env.SHOGI_ORIGIN ?? 'http://localhost:5174')
  .origin;
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname))
  throw new Error('Live verification requires an isolated loopback backend.');
const directory = resolve(
  process.env.SHOGI_EVIDENCE_DIR ?? 'test-results/live',
);
await mkdir(directory, { recursive: true });
const actions = [],
  errors = [],
  incoming = [[], []],
  outgoing = [[], []],
  pages = [];
let recording = Promise.resolve();
const record = (action, value) => {
  actions.push({ action, value });
  recording = recording.then(() =>
    writeFile(
      `${directory}/live-actions.json`,
      JSON.stringify({ actions, errors }, null, 2),
    ),
  );
  return recording;
};
const until = async (predicate) => {
  const end = Date.now() + 20000;
  while (!predicate()) {
    if (Date.now() > end)
      throw new Error('Observed state did not arrive before deadline');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH }
    : {}),
  headless: true,
  args: [
    '--no-sandbox',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
  ],
});
try {
  const contexts = await Promise.all([
    browser.newContext(),
    browser.newContext(),
  ]);
  for (let i = 0; i < 2; i++) {
    let dropped = false;
    await contexts[i].routeWebSocket('**/ws/games/**', (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((raw) => {
        const packet = JSON.parse(String(raw));
        outgoing[i].push(packet);
        server.send(raw);
      });
      server.onMessage((raw) => {
        const packet = JSON.parse(String(raw));
        incoming[i].push(packet);
        if (packet.type === 'accepted' && !dropped) {
          dropped = true;
          void record('drop-first-accepted', {
            actor: i,
            seq: packet.seq,
            request_id: packet.request_id,
          });
          return;
        }
        socket.send(raw);
      });
    });
    const page = await contexts[i].newPage();
    page.setDefaultTimeout(20000);
    pages.push(page);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', async (response) => {
      if (response.url().includes('/api/matchmaking/')) {
        const body = await response.json().catch(() => null);
        await record('matchmaking-response', {
          actor: i,
          path: new URL(response.url()).pathname,
          status: response.status(),
          body,
        });
      }
    });
    await page.goto(origin);
    await page.getByTestId('login').click();
    await page
      .getByRole('button', { name: i === 0 ? 'Alice' : 'Bob', exact: true })
      .click();
    await page.waitForURL(origin + '/');
    const profile = await page.evaluate(async () =>
      (await fetch('/api/me')).json(),
    );
    await record('authenticated', {
      actor: i,
      profile: { id: profile.id, display_name: profile.display_name },
    });
    await page.getByTestId('join').waitFor();
  }
  for (let i = 0; i < 2; i++) {
    await pages[i].getByTestId('join').click();
    await record('join-click', { actor: i });
  }
  for (let i = 0; i < 2; i++) {
    await pages[i].getByTestId('ready').click();
    await record('ready-click', { actor: i });
  }
  await until(() =>
    incoming.every((messages) => messages.some((m) => m.type === 'snapshot')),
  );
  const tickets = await Promise.all(
    pages.map((page) =>
      page.evaluate(
        async () => (await (await fetch('/api/matchmaking/me')).json()).ticket,
      ),
    ),
  );
  const blackIndex = tickets[0].side === 'black' ? 0 : 1;
  const whiteIndex = 1 - blackIndex;
  await record('playing', {
    tickets,
    blackIndex,
    initial: incoming.map((messages) =>
      messages.find((m) => m.type === 'snapshot'),
    ),
  });
  const black = pages[blackIndex],
    white = pages[whiteIndex];
  await black.locator('[data-square="7g"]').click();
  await black
    .getByTestId('appearance')
    .selectOption('/assets/packs/jade-v1/manifest.json');
  await black.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="renderer"]')
        ?.getAttribute('data-pack') === 'jade@1',
  );
  await record('swap-during-selection', {
    pack: await black.getByTestId('renderer').getAttribute('data-pack'),
  });
  await black.locator('[data-square="7f"]').click();
  await until(
    () =>
      outgoing[blackIndex].filter((m) => m.type === 'move' && m.usi === '7g7f')
        .length >= 2,
  );
  await until(() =>
    incoming.every((messages) =>
      messages.some((m) => m.type === 'snapshot' && m.seq === '1'),
    ),
  );
  const replay = outgoing[blackIndex].filter((m) => m.type === 'move');
  assert.equal(
    new Set(replay.map((command) => JSON.stringify(command))).size,
    1,
  );
  assert.equal(replay[0].expected_seq, '0');
  await record('move-recovered', {
    replay,
    connections: incoming.map((messages) =>
      messages.filter((m) => m.type === 'snapshot').map((m) => m.seq),
    ),
  });
  await black.screenshot({
    path: `${directory}/live-black.png`,
    fullPage: true,
  });
  await white.screenshot({
    path: `${directory}/live-white.png`,
    fullPage: true,
  });
  await white.reload();
  await until(
    () =>
      incoming[whiteIndex].filter((m) => m.type === 'snapshot' && m.seq === '1')
        .length >= 2,
  );
  await record('reload-recovery', {
    actor: whiteIndex,
    connection: await white.getByTestId('connection').innerText(),
  });
  await white.getByTestId('resign').click();
  await white
    .getByRole('dialog')
    .getByRole('button', { name: /投了する/ })
    .click();
  await until(() =>
    incoming.every((messages) =>
      messages.some(
        (m) => m.type === 'snapshot' && m.result?.reason === 'resignation',
      ),
    ),
  );
  await until(
    () =>
      outgoing[whiteIndex].filter((command) => command.type === 'resign')
        .length >= 2,
  );
  const resignationReplay = outgoing[whiteIndex].filter(
    (command) => command.type === 'resign',
  );
  assert.equal(
    new Set(resignationReplay.map((command) => JSON.stringify(command))).size,
    1,
  );
  for (const messages of incoming) {
    const snapshot = messages
      .filter((message) => message.type === 'snapshot')
      .at(-1);
    assert.equal(snapshot.seq, '2');
    assert.deepEqual(snapshot.result, {
      winner: 'black',
      reason: 'resignation',
    });
  }
  await black.screenshot({
    path: `${directory}/live-result.png`,
    fullPage: true,
  });
  await record('finished', {
    final: incoming.map((messages) =>
      messages.filter((m) => m.type === 'snapshot').at(-1),
    ),
    errors,
  });
  assert.deepEqual(errors, []);
} catch (error) {
  for (let i = 0; i < pages.length; i++)
    await pages[i]
      .screenshot({
        path: `${directory}/failed-actor-${i}.png`,
        fullPage: true,
      })
      .catch(() => {});
  await record('failed', {
    message: String(error.message).replace(
      /(https?:\/\/[^\s?]+)\?[^\s]+/g,
      '$1?[redacted]',
    ),
  });
  throw error;
} finally {
  await browser.close();
  await recording;
}
