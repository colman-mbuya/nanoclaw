import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClanBridge } from './clan-bridge.js';

const CLAN = '111@g.us';
let dir: string;
let connected: boolean;
let bridge: ReturnType<typeof createClanBridge>;
const send = vi.fn(async (..._args: unknown[]) => 'MSG1');

function call(method: string, url: string, body?: unknown): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: path.join(dir, 'clan.sock'), method, path: url }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(s) }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clan-'));
  fs.writeFileSync(path.join(dir, 'groups.json'), JSON.stringify([{ id: 'test', name: 'Test', jid: CLAN }]));
  connected = true;
  send.mockClear();
  bridge = createClanBridge({
    dir,
    isConnected: () => connected,
    metadata: async () =>
      ({
        participants: [
          { id: '9:3@lid', phoneNumber: '2782@s.whatsapp.net' },
          { id: '8@lid', notify: 'Hidden' },
          { id: '7@lid', phoneNumber: '2700@s.whatsapp.net' },
        ],
      }) as any,
    allGroups: async () => [{ jid: CLAN, name: 'Test' }],
    toPhone: async (jid, phone) => phone ?? jid,
    ownIds: () => ['2700@s.whatsapp.net'],
    send,
  });
  bridge.start();
  await vi.waitFor(() => expect(fs.existsSync(path.join(dir, 'clan.sock'))).toBe(true));
});
afterEach(() => {
  bridge.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('clan bridge', () => {
  it('posts to approved groups only', async () => {
    const image = Buffer.from('png').toString('base64');
    expect((await call('POST', '/send', { jid: CLAN, text: 'hi @9', mentions: ['9@lid'], image })).body).toEqual({
      id: 'MSG1',
    });
    expect(send).toHaveBeenCalledWith(CLAN, { text: 'hi @9', mentions: ['9@lid'], image: Buffer.from('png') });
    for (const jid of ['222@g.us', '2782@s.whatsapp.net']) {
      expect((await call('POST', '/send', { jid, text: 'x' })).status).toBe(403);
    }
    expect((await call('POST', '/send', { jid: CLAN, text: '' })).status).toBe(400);
    expect((await call('POST', '/send', 'junk')).status).toBe(400);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('lists members without the bot, with the id each group uses for tags', async () => {
    bridge.noteName('2782@s.whatsapp.net', 'Thabo');
    const { body } = await call('GET', '/groups');
    expect(body[0].members).toEqual([
      { jid: '2782@s.whatsapp.net', tagId: '9@lid', name: 'Thabo' },
      { jid: '8@lid', tagId: '8@lid', name: 'Hidden' },
    ]);
  });

  it('recognises clan groups, and reports failures instead of throwing', async () => {
    expect(bridge.isClanGroup(CLAN)).toBe(true);
    expect(bridge.isClanGroup('222@g.us')).toBe(false);
    send.mockRejectedValueOnce(new Error('lost'));
    expect((await call('POST', '/send', { jid: CLAN, text: 'x' })).status).toBe(500);
    connected = false;
    expect((await call('GET', '/groups')).status).toBe(503);
    fs.rmSync(path.join(dir, 'groups.json'));
    expect(bridge.isClanGroup(CLAN)).toBe(false);
  });
});
