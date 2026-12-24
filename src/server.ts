import "dotenv/config";

import app from "./app.js";
import { connectToMongoDB } from "./config/db.js";
import { assertPaymentConfigurationForStartup } from "./modules/payments/payments.service.js";

const port = Number(process.env.PORT) || 5000;

async function start() {
  try {
    assertPaymentConfigurationForStartup();
  } catch (error) {
    console.error("Payment configuration error:", error instanceof Error ? error.message : "Invalid payment configuration.");
    process.exit(1);
  }

  try {
    await connectToMongoDB();
  } catch (error) {
    console.error("MongoDB connection failed. The API will still start, but DB-backed routes may fail.", error);
  }

  app.listen(port, () => {
    console.log(`Bechedaw API listening on http://localhost:${port}`);
  });
}

void start();
