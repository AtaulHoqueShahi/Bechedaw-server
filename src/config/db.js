import "dotenv/config";
import { MongoClient } from "mongodb";

let client;
let database;
let connectionPromise;

const DB_NAME = process.env.DB_NAME || "bechedaw";

export function getMongoClient() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is missing");
  }

  if (!client) {
    client = new MongoClient(process.env.MONGODB_URI, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 10000,
    });
  }

  return client;
}

// Returns a database handle even before connectDB completes.
export function getDB() {
  if (!database) {
    database = getMongoClient().db(DB_NAME);
  }

  return database;
}

export async function connectDB() {
  if (!connectionPromise) {
    const mongoClient = getMongoClient();

    connectionPromise = mongoClient
      .connect()
      .then(() => {
        database = mongoClient.db(DB_NAME);

        console.log("MongoDB connected successfully");

        return database;
      })
      .catch(async (error) => {
        await mongoClient.close().catch(() => {});

        client = undefined;
        database = undefined;
        connectionPromise = undefined;

        throw error;
      });
  }

  return connectionPromise;
}

export async function closeDB() {
  if (client) {
    await client.close();
  }

  client = undefined;
  database = undefined;
  connectionPromise = undefined;
}