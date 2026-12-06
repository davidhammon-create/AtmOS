import { Cursor } from "@cursor/sdk";

await Cursor.auth.login({
  openBrowser: false,
  apiKeyName: "atmOS",
  onLoginUrl: (url) => {
    process.stdout.write(`${url}\n`);
  },
});
process.stdout.write("Angemeldet.\n");
