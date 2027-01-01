// Supabase Edge Function entry point. Lobbies live in the sh_lobbies table (service role only).
import { handle } from "./handler.ts";
import type { Store } from "./handler.ts";
import type { Push } from "./notify.ts";
import webpush from "npm:web-push@3.6.7";

declare const Deno: any;

const table = Deno.env.get("SUPABASE_URL") + "/rest/v1/sh_lobbies";
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

async function rest(query: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(table + query, {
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

const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
let push: Push | undefined;
if (publicKey && privateKey) {
  webpush.setVapidDetails("https://github.com/DagaVedant/Secret-Hitler-Online", publicKey, privateKey);
  push = async (subscription, message) => {
    await webpush.sendNotification(subscription, JSON.stringify(message), { TTL: 600, timeout: 3000 });
  };
}

Deno.serve((req: Request) => handle(store, req, push));
