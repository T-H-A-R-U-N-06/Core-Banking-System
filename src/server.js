import "dotenv/config";
import { createApp } from "./app.js";
import { pool } from './config/database.js';

if(process.env.NODE_ENV==='production'&&!/^https:\/\//.test(process.env.APP_ORIGIN||'')){throw new Error('Production requires an HTTPS APP_ORIGIN.');}
const port = Number(process.env.PORT) || 3000;
const app = createApp();

const server = app.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(`Core Banking API is running on http://localhost:${port}`);
});

function shutdown(signal) {
  console.log(`${signal} received. Closing the server...`);

  const deadline=setTimeout(()=>process.exit(1),15000);deadline.unref();
  server.close(async () => {
    await pool.end();
    console.log("Server closed successfully.");
    process.exit(0);
  });
}

server.on('error', error => { console.error('Server could not start:', error.code); process.exitCode=1; });

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
