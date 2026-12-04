import { config } from "dotenv";

// Next.js loads .env.local automatically; standalone scripts and the worker do not.
config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });
