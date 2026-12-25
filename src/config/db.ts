
import { MongoClient } from "mongodb";
import "dotenv/config";

const username = process.env.DB_USER;
const password = process.env.DB_PASS;

if (!username || !password) {
  throw new Error("DB_USER or DB_PASS is missing.");
}

const uri =
  `mongodb+srv://${encodeURIComponent(username)}:${encodeURIComponent(password)}` +
  "@cluster0.oborgny.mongodb.net/?retryWrites=true&w=majority";

const client = new MongoClient(uri, {
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 10000,
});

let connectionPromise: Promise<MongoClient> | null = null;

export async function connectToMongoDB(): Promise<MongoClient> {
  if (!connectionPromise) {
    connectionPromise = client.connect().catch((error: unknown) => {
      connectionPromise = null;
      throw error;
    });
  }

  return connectionPromise;
}

export const db = client.db("marketPlaceDB");

export async function disconnectFromMongoDB(): Promise<void> {
  connectionPromise = null;
  await client.close();
}
