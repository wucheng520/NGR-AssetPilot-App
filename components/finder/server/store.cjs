const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const scrypt = promisify(crypto.scrypt);
async function passwordHash(password) {
  if (
    typeof password !== "string" ||
    password.length < 10 ||
    password.length > 200
  )
    throw Object.assign(Error("密码需为 10–200 个字符"), { statusCode: 400 });
  const salt = crypto.randomBytes(16).toString("hex"),
    digest = await scrypt(password, salt, 64);
  return salt + ":" + digest.toString("hex");
}
async function passwordCheck(password, stored) {
  if (typeof password !== "string" || password.length > 200 || !stored)
    return false;
  const [salt, hex] = stored.split(":");
  const expected = Buffer.from(hex, "hex"),
    actual = await scrypt(password, salt, 64);
  return (
    expected.length === actual.length &&
    crypto.timingSafeEqual(expected, actual)
  );
}
class Store {
  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true });
    this.dir = dir;
    this.db = new DatabaseSync(path.join(dir, "team.sqlite"));
    this.db.exec(`PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT UNIQUE COLLATE NOCASE,name TEXT,password TEXT,admin INTEGER DEFAULT 0,disabled INTEGER DEFAULT 0,epoch INTEGER DEFAULT 0,created TEXT);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT,public INTEGER DEFAULT 0,settings TEXT DEFAULT '{}',deleted INTEGER DEFAULT 0,created TEXT);
      CREATE TABLE IF NOT EXISTS members(project TEXT,user TEXT,role TEXT,PRIMARY KEY(project,user),FOREIGN KEY(project) REFERENCES projects(id),FOREIGN KEY(user) REFERENCES users(id));
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,body TEXT,expires INTEGER);
      CREATE TABLE IF NOT EXISTS shares(id TEXT PRIMARY KEY,project TEXT,name TEXT,body TEXT,password TEXT,revision INTEGER DEFAULT 1,revoked INTEGER DEFAULT 0,created TEXT,creator TEXT);
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT,actor TEXT,kind TEXT,body TEXT,created TEXT);
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,project TEXT,kind TEXT,body TEXT,state TEXT,progress REAL DEFAULT 0,error TEXT,created TEXT);
      CREATE INDEX IF NOT EXISTS event_project ON events(project,id);`);
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS uploaded_images(project TEXT,file TEXT,PRIMARY KEY(project,file))",
    );
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS imports(id TEXT PRIMARY KEY,project TEXT,actor TEXT,file TEXT,created TEXT)",
    );
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY,value TEXT)",
    );
    const columns = this.db.prepare('PRAGMA table_info(projects)').all().map(r=>r.name);
    if (!columns.includes('storage')) this.db.exec("ALTER TABLE projects ADD COLUMN storage TEXT NOT NULL DEFAULT 'team'");
    if (!columns.includes('localPath')) this.db.exec("ALTER TABLE projects ADD COLUMN localPath TEXT");
    this.sessionStore = {
      get: (id, cb) => {
        try {
          const r = this.db
            .prepare("SELECT body FROM sessions WHERE id=? AND expires>?")
            .get(id, Date.now());
          cb(null, r ? JSON.parse(r.body) : null);
        } catch (e) {
          cb(e);
        }
      },
      set: (id, session, cb) => {
        try {
          this.db
            .prepare("INSERT OR REPLACE INTO sessions VALUES(?,?,?)")
            .run(id, JSON.stringify(session), Date.now() + 12 * 3600 * 1000);
          cb();
        } catch (e) {
          cb(e);
        }
      },
      destroy: (id, cb) => {
        try {
          this.db.prepare("DELETE FROM sessions WHERE id=?").run(id);
          cb();
        } catch (e) {
          cb(e);
        }
      },
    };
  }
  user(id) {
    return this.db
      .prepare(
        "SELECT id,username,name,admin,disabled,epoch FROM users WHERE id=?",
      )
      .get(id);
  }
  event(project, actor, kind, body = {}) {
    this.db
      .prepare(
        "INSERT INTO events(project,actor,kind,body,created) VALUES(?,?,?,?,?)",
      )
      .run(
        project || "",
        actor || "",
        kind,
        JSON.stringify(body),
        new Date().toISOString(),
      );
  }
  async createUser({ username, name, password, admin = false }) {
    if (
      !/^[a-zA-Z0-9_.@-]{2,80}$/.test(username || "") ||
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 100
    )
      throw Object.assign(Error("账号或显示名称无效"), { statusCode: 400 });
    const pass = await passwordHash(password),
      id = crypto.randomUUID();
    this.db
      .prepare(
        "INSERT INTO users(id,username,name,password,admin,created) VALUES(?,?,?,?,?,?)",
      )
      .run(id, username, name, pass, admin ? 1 : 0, new Date().toISOString());
    return this.user(id);
  }
  close() {
    this.db.close();
  }
}
module.exports = { Store, passwordHash, passwordCheck };
