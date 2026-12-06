import "dotenv/config";
import { pool } from "./config/database.js";

try {
  const result = await pool.query(`
    SELECT
      current_database() AS database_name,
      current_user AS database_user,
      version() AS version
  `);

  const database = result.rows[0];

  console.log("Database connection successful.");
  console.log("Database:", database.database_name);
  console.log("User:", database.database_user);
  console.log("Version:", database.version);
} catch (error) {
  console.error("Database connection failed.");
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}