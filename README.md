# AtmOS

```bash
npm install
npm run login
npm start
```

Im Browser http://127.0.0.1:8080/ öffnen. **KI fragen** steht neben **Mit Grok anmelden**. Die Anmeldung ist der offizielle xAI-Geräte-Login (`src/ki/grok-auth.mjs`). Danach nutzt **KI fragen** das Grok-Volumen. Ohne Anmeldung bleibt der Cursor-Aufruf in `src/ki/cursor-prompt.mjs`.
