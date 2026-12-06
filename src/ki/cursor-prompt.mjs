import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent, CursorAgentError } from "@cursor/sdk";

const MODEL_ID = "composer-2.5";

export async function askCursor(prompt) {
  const text = prompt.trim();
  if (!text) {
    throw new Error("Leere Frage");
  }
  const cwd = join(tmpdir(), "atmos-ki");
  await mkdir(cwd, { recursive: true });
  try {
    const result = await Agent.prompt(text, {
      name: "atmOS",
      model: { id: MODEL_ID },
      tools: [],
      local: { cwd, settingSources: [] },
    });
    if (result.status !== "finished" || !result.result?.trim()) {
      const detail = result.error?.message ?? result.status;
      throw new Error(`KI-Lauf fehlgeschlagen: ${detail}`);
    }
    return result.result.trim();
  } catch (err) {
    if (err instanceof CursorAgentError) {
      throw new Error(err.message);
    }
    throw err;
  }
}
