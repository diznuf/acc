import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
dotenv.config();

const dbFile = process.env.DATABASE_FILE ?? "./data/app.db";
const abs = path.resolve(dbFile);

// ensure parent folder exists
fs.mkdirSync(path.dirname(abs), { recursive: true });

export const db = new Database(abs);
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");

// bootstrap schema
const schema = fs.readFileSync(path.join(process.cwd(), "src", "schema.sql"), "utf8");
db.exec(schema);

// optional: seed users if empty
const countUsers = db.prepare("SELECT COUNT(*) as n FROM users").get() as { n: number };
if (countUsers.n === 0) {
  const insert = db.prepare(
    "INSERT INTO users (id, name, email, role, password) VALUES (@id, @name, @email, @role, @password)"
  );
  insert.run({ id: "u_primary", name: "Admin", email: "admin@accessories.com", role: "primary", password: "admin123" });
  insert.run({ id: "u_secondary", name: "Service", email: "service@accessories.com", role: "secondary", password: "service123" });
  console.log("Seeded demo users (admin@accessories.com / admin123, service@accessories.com / service123)");
}
