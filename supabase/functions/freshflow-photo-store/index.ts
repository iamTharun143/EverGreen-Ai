import { timingSafeEqual } from "node:crypto";

const expectedHash = Deno.env.get("FRESHFLOW_PHOTO_KEY_SHA256") ?? "";
const supabase = Deno.env.get("SUPABASE_URL");
const storageKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const bucket = "freshflow-inspections";
const objectName = /^[a-f0-9-]{36}\.(jpeg|png|webp)$/;
const maxBytes = 8 * 1024 * 1024;

Deno.serve(async (request) => {
  const key = request.headers.get("X-FreshFlow-Photo-Key");
  if (!/^[a-f0-9]{64}$/.test(expectedHash) || !key || key.length !== 64) {
    return new Response(null, { status: 401 });
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const expected = Uint8Array.from(expectedHash.match(/../g)!, (pair) => parseInt(pair, 16));
  if (!timingSafeEqual(new Uint8Array(digest), expected)) return new Response(null, { status: 401 });
  const match = new URL(request.url).pathname.split("/").at(-1)?.match(objectName);
  const { method } = request;
  if (!match || !["GET", "HEAD", "POST"].includes(method)) return new Response(null, { status: 404 });
  if (!supabase || !storageKey) return new Response(null, { status: 503 });

  const upload = method === "POST";
  const type = `image/${match[1]}`;
  const headers = new Headers({ apikey: storageKey, Authorization: `Bearer ${storageKey}` });
  let body;
  if (upload) {
    if (request.headers.get("content-type") !== type) return new Response(null, { status: 415 });
    const size = Number(request.headers.get("content-length"));
    if (size > maxBytes) return new Response(null, { status: 413 });
    body = request.body;
    headers.set("content-type", type);
  }
  const endpoint = upload ? "object" : "object/authenticated";
  const result = await fetch(`${supabase}/storage/v1/${endpoint}/${bucket}/${match[0]}`, {
    method, headers, body, signal: AbortSignal.timeout(12000),
  });
  return new Response(method === "GET" && result.ok ? result.body : null, {
    status: result.status,
    headers: { "Cache-Control": "no-store", "Content-Type": type },
  });
});
