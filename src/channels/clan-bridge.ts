/**
 * Clan bridge. FORK CUSTOMIZATION.
 *
 * Lets the separate clan-messenger container post to the clan's WhatsApp groups
 * and read who is in them, over a Unix socket in data/clan-bridge/ (no port).
 * Only groups listed in data/clan-bridge/groups.json can be used. Messages that
 * arrive from those groups never reach an agent: only the sender's display name
 * is kept, so people can be recognised when matching players to numbers.
 */
import fs from 'fs';
import http from 'http';
import path from 'path';
import type { GroupMetadata } from '@whiskeysockets/baileys';

import { log } from '../log.js';

export interface ClanGroup {
  id: string;
  name: string;
  jid: string;
}
export interface ClanMember {
  /** Stable id: phone JID when WhatsApp shows it, otherwise the hidden @lid id. */
  jid: string;
  /** The id this group uses for the person; tags must use it. */
  tagId: string;
  name: string;
}
export interface ClanBridgeDeps {
  dir: string;
  isConnected(): boolean;
  metadata(jid: string): Promise<GroupMetadata | undefined>;
  allGroups(): Promise<Array<{ jid: string; name: string }>>;
  toPhone(jid: string, phone?: string): Promise<string>;
  ownIds(): string[];
  send(jid: string, m: { text: string; mentions: string[]; image?: Buffer }): Promise<string | undefined>;
}

const MAX_BODY = 8 * 1024 * 1024;
const bare = (jid: string): string => jid.replace(/:\d+@/, '@');

export function createClanBridge(deps: ClanBridgeDeps) {
  const file = (name: string): string => path.join(deps.dir, name);
  const readJson = <T>(name: string, fallback: T): T => {
    try {
      return JSON.parse(fs.readFileSync(file(name), 'utf8')) as T;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
        log.warn('Clan bridge could not read a file', { name, err });
      return fallback;
    }
  };
  let names: Record<string, string> | undefined;
  const knownNames = (): Record<string, string> => (names ??= readJson<Record<string, string>>('names.json', {}));
  const groups = (): ClanGroup[] => readJson<ClanGroup[]>('groups.json', []);

  async function members(jid: string): Promise<ClanMember[]> {
    const metadata = await deps.metadata(jid);
    const own = new Set(deps.ownIds());
    const out: ClanMember[] = [];
    for (const p of metadata?.participants ?? []) {
      const tagId = bare(p.id);
      const stable = bare(await deps.toPhone(tagId, p.phoneNumber));
      if (own.has(tagId) || own.has(stable)) continue;
      out.push({ jid: stable, tagId, name: knownNames()[stable] || p.notify || p.name || '' });
    }
    return out;
  }

  async function handle(req: http.IncomingMessage): Promise<{ status: number; body: unknown }> {
    if (!deps.isConnected()) return { status: 503, body: { error: 'WhatsApp is not connected' } };
    if (req.method === 'GET' && req.url === '/joined') return { status: 200, body: await deps.allGroups() };
    if (req.method === 'GET' && req.url === '/groups') {
      const list = await Promise.all(groups().map(async (g) => ({ ...g, members: await members(g.jid) })));
      return { status: 200, body: list };
    }
    if (req.method === 'POST' && req.url === '/send') {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX_BODY) return { status: 413, body: { error: 'Too large' } };
        chunks.push(c as Buffer);
      }
      let m: { jid?: unknown; text?: unknown; mentions?: unknown; image?: unknown };
      try {
        m = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return { status: 400, body: { error: 'Not valid JSON' } };
      }
      const mentions = m.mentions ?? [];
      if (
        typeof m.jid !== 'string' ||
        typeof m.text !== 'string' ||
        !m.text ||
        !Array.isArray(mentions) ||
        !mentions.every((x) => typeof x === 'string') ||
        (m.image != null && typeof m.image !== 'string')
      ) {
        return { status: 400, body: { error: 'Missing or wrong fields' } };
      }
      if (!groups().some((g) => g.jid === m.jid)) return { status: 403, body: { error: 'Not an approved clan group' } };
      const image = m.image ? Buffer.from(m.image as string, 'base64') : undefined;
      const id = await deps.send(m.jid, { text: m.text, mentions, image });
      log.info('Clan post sent', { jid: m.jid, id, mentions: mentions.length, image: !!image });
      return { status: 200, body: { id } };
    }
    return { status: 404, body: { error: 'Not found' } };
  }

  const server = http.createServer((req, res) => {
    void handle(req)
      .catch((err) => {
        log.error('Clan bridge request failed', { url: req.url, err });
        return { status: 500, body: { error: 'Failed' } };
      })
      .then(({ status, body }) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      });
  });

  return {
    isClanGroup: (jid: string): boolean => jid.endsWith('@g.us') && groups().some((g) => g.jid === jid),
    noteName(jid: string, name: string | null | undefined): void {
      if (!name || knownNames()[bare(jid)] === name) return;
      knownNames()[bare(jid)] = name;
      try {
        fs.writeFileSync(file('names.json'), JSON.stringify(knownNames()), { mode: 0o600 });
      } catch (err) {
        log.warn('Clan bridge could not save a name', { err });
      }
    },
    /** A failure here must never stop WhatsApp itself, so it is logged and swallowed. */
    start(): void {
      try {
        fs.mkdirSync(deps.dir, { recursive: true, mode: 0o700 });
        const sock = file('clan.sock');
        fs.rmSync(sock, { force: true });
        server.on('error', (err) => log.error('Clan bridge error', { err }));
        server.listen(sock, () => {
          fs.chmodSync(sock, 0o600);
          log.info('Clan bridge ready', { groups: groups().length });
        });
      } catch (err) {
        log.error('Clan bridge could not start', { err });
      }
    },
    stop(): void {
      server.close();
      server.closeAllConnections();
    },
  };
}
