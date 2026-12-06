import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { askCursor } from "./src/ki/cursor-prompt.mjs";

const port = Number(process.env.PORT || 8080);
const indexUrl = new URL("./public/index.html", import.meta.url);

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const path = req.url?.split("?")[0] ?? "/";
  if (req.method === "GET" && (path === "/" || path === "/index.html")) {
    const html = await readFile(indexUrl);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }
  if (req.method === "POST" && path === "/api/ki") {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 16_000) {
        sendJson(res, 413, { error: "Frage ist zu lang" });
        return;
      }
      chunks.push(chunk);
    }
    let prompt = "";
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      prompt = typeof parsed.prompt === "string" ? parsed.prompt : "";
    } catch {
      sendJson(res, 400, { error: "Ungültiges JSON" });
      return;
    }
    try {
      const text = await askCursor(prompt);
      sendJson(res, 200, { text });
    } catch (err) {
      const message = err instanceof Error ? err.message : "KI-Aufruf fehlgeschlagen";
      sendJson(res, 502, { error: message });
    }
    return;
  }
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("Nicht gefunden");
});

server.listen(port, "127.0.0.1", () => {
  process.stdout.write(`atmOS hört auf http://127.0.0.1:${port}\n`);
});
