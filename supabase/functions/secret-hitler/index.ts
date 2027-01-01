// Supabase Edge Function entry point. Lobbies live in the sh_lobbies table (service role only).
import { handle } from "./handler.ts";
import type { Notifier, Store } from "./handler.ts";
import webpush from "npm:web-push@3.6.7";

declare const Deno: any;

const api = Deno.env.get("SUPABASE_URL") + "/rest/v1/";
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

async function rest(query: string, init: RequestInit = {}, table = "sh_lobbies"): Promise<Response> {
  const res = await fetch(api + table + query, {
    ...init,
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "content-type": "application/json",
      Prefer: "return=representation",
    },
  });
  if (!res.ok && res.status !== 409) throw new Error("Database " + res.status + ": " + (await res.text()));
  return res;
}

const store: Store = {
  async get(code) {
    const rows = await (await rest(`?code=eq.${code}&select=data,version`)).json();
    return rows.length ? { lobby: rows[0].data, version: rows[0].version } : null;
  },
  async insert(code, lobby) {
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await rest(`?updated_at=lt.${dayAgo}`, { method: "DELETE" });
    const res = await rest("", { method: "POST", body: JSON.stringify({ code, data: lobby }) });
    return res.status !== 409;
  },
  async update(code, lobby, version) {
    const res = await rest(`?code=eq.${code}&version=eq.${version}`, {
      method: "PATCH",
      body: JSON.stringify({ data: lobby, version: version + 1, updated_at: new Date().toISOString() }),
    });
    return (await res.json()).length === 1;
  },
};

// The notification key pair is made on first use and kept in sh_keys, so there is no secret to set up.
async function notifier(): Promise<Notifier> {
  const read = async () => (await (await rest("?id=eq.vapid", {}, "sh_keys")).json())[0];
  let row = await read();
  if (!row) {
    const pair = webpush.generateVAPIDKeys();
    // A 409 means another instance got there first; its pair is the one to use.
    await rest("", {
      method: "POST",
      body: JSON.stringify({ id: "vapid", public_key: pair.publicKey, private_key: pair.privateKey }),
    }, "sh_keys");
    row = await read();
  }
  webpush.setVapidDetails("https://github.com/DagaVedant/Secret-Hitler-Online", row.public_key, row.private_key);
  return {
    publicKey: row.public_key,
    push: async (subscription, message) => {
      await webpush.sendNotification(subscription, JSON.stringify(message), { TTL: 600, timeout: 3000 });
    },
  };
}

let ready: Promise<Notifier | undefined> | undefined;

Deno.serve(async (req: Request) => {
  ready ??= notifier().catch((e) => {
    console.error("Notifications are off:", e);
    ready = undefined; // try again on the next request
    return undefined;
  });
  return handle(store, req, await ready);
});
