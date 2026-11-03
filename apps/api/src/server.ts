import { buildApp } from "./app.ts";
import { SqliteStore } from "./db.ts";
import { buildModelClient } from "./models.ts";

const store = new SqliteStore(process.env.DATABASE_PATH ?? "./data/urgesales.db");
const app = buildApp(store, buildModelClient());
const port = Number(process.env.PORT ?? 8080);

app.listen({ port, host: "0.0.0.0" }).then(() => {
  app.log.info(`UrgeSales API on http://localhost:${port}  (models: ${buildModelClient().configuredSources().join(", ")})`);
});
