import "dotenv/config";

import app from "./src/app.js";
import { connectDB, closeDB } from "./src/config/db.js";

const PORT = Number(process.env.PORT) || 5000;

let server;

async function startServer() {
  try {
    await connectDB();

    server = app.listen(PORT, () => {
      console.log(
        `Bechedaw Server running on port ${PORT}`
      );
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

async function shutdown() {
  console.log("Shutting down Bechedaw Server...");

  if (server) {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }

  await closeDB();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

startServer();