import "dotenv/config";
import app from "./app.js";
import { connectDB, closeDB } from "./config/db.js";
import { ensureIndexes } from "./config/indexes.js";

const PORT = Number(process.env.PORT) || 5000;
let server;

async function startServer() {
  try {
    await connectDB();
    await ensureIndexes();

    server = app.listen(PORT, "0.0.0.0", () => {
      console.log(`Bechedaw Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

async function shutdown() {
  console.log("Shutting down Bechedaw Server...");

  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }

  await closeDB();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

startServer();