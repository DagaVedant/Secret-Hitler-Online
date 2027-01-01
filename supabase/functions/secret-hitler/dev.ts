// Local game server with in-memory lobbies, no Docker needed: node supabase/functions/secret-hitler/dev.ts
import { createServer } from "node:http";
import { handle } from "./handler.ts";
import type { Store } from "./handler.ts";

const rows = new Map<string, { data: string; version: number }>();

export const memoryStore: Store = {
  async get(code) {
    const row = rows.get(code);
    return row ? { lobby: JSON.parse(row.data), version: row.version } : null;
  },
  async insert(code, lobby) {
    if (rows.has(code)) return false;
    rows.set(code, { data: JSON.stringify(lobby), version: 0 });
    return true;
  },
  async update(code, lobby, version) {
    if (rows.get(code)?.version !== version) return false;
    rows.set(code, { data: JSON.stringify(lobby), version: version + 1 });
    return true;
  },
};

if (import.meta.main) {
  createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const out = await handle(memoryStore, new Request("http://localhost" + req.url, {
      method: req.method,
      body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
    }));
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(await out.text());
  }).listen(8788, () => console.log("Game server on http://localhost:8788"));
}
