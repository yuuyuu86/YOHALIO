import { DatabaseSync } from 'node:sqlite';
import initial from '../../schemas/001_initial.sql?raw';
import google from '../../schemas/002_google_workspace.sql?raw';

export function openDb(path = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  const has = db.prepare("SELECT name FROM sqlite_master WHERE name='tasks'").get();
  if (!has) {
    db.exec(initial);
    db.exec(google);
  }
  return db;
}
