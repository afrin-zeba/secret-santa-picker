// Local preview: node dev-server.mjs  ->  http://localhost:8888
// Serves public/ and runs the same /api function with a file-based store instead of Netlify Blobs.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, writeFileSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { localStore } from "./local-store.mjs";

const dir = fileURLToPath(new URL(".", import.meta.url));
const dbFile = join(dir, ".local-store.json");
const mem = existsSync(dbFile) ? JSON.parse(await readFile(dbFile, "utf8")) : {};
globalThis.__localStore = localStore(mem, () => writeFileSync(dbFile, JSON.stringify(mem)));
const { default: handler } = await import("./netlify/functions/api.mjs");

const types = { ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".webp": "image/webp" };
const port = Number(process.env.PORT || 8888);

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === "/api") {
    let body = "";
    for await (const c of req) body += c;
    const r = await handler(new Request(url, { method: req.method, headers: req.headers, body: req.method === "POST" ? body : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(await r.text());
  }
  const p = join(dir, "public", url.pathname === "/" ? "index.html" : url.pathname);
  try { const f = await readFile(p); res.writeHead(200, { "content-type": types[extname(p)] || "application/octet-stream" }); res.end(f); }
  catch { res.writeHead(404); res.end("Not found"); }
}).listen(port, () => console.log(`Secret Santa running at http://localhost:${port}`));
