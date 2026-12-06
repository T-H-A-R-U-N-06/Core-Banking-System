import { pool } from './config/database.js';
try{console.table((await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name")).rows);console.table((await pool.query('SELECT name,applied_at FROM schema_migrations ORDER BY name')).rows);}finally{await pool.end();}
