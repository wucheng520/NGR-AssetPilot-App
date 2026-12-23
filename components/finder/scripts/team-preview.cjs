const path = require("node:path");
const { createApp } = require("../server/app.cjs");
(async () => {
  const app = await createApp({
    dataDir: path.resolve(".local/team-preview"),
    setupToken: "local-test-setup-key",
  });
  await app.listen({ port: 5689, host: "127.0.0.1" });
  console.log("Preview http://127.0.0.1:5689");
  for (const s of ["SIGTERM", "SIGINT"])
    process.on(s, async () => {
      await app.close();
      process.exit(0);
    });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
