// Small admin utility used by setup.sh and for recovery:
//   node dist/cli.js create-admin <username> <password>
//   node dist/cli.js reset-password <username> <password>
//   node dist/cli.js has-admin            (exit code 0 if an admin account exists)
import './umask.js'; // must stay first: files created by the app and the CLI are private to the service user
import { createUser, hashPassword, validatePassword, validateUsername } from './auth.js';
import { db } from './db.js';


const [cmd, username, password] = process.argv.slice(2);

if (cmd === 'has-admin') {
  const row = db.prepare(`SELECT 1 FROM users WHERE role='admin' AND disabled=0 LIMIT 1`).get();
  process.exit(row ? 0 : 1);
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

if (!cmd || !username || !password) fail('usage: cli.js <create-admin|reset-password> <username> <password>');
const uErr = validateUsername(username);
if (uErr) fail(uErr);
const pErr = validatePassword(password);
if (pErr) fail(pErr);

if (cmd === 'create-admin') {
  const existing = db.prepare('SELECT id, role FROM users WHERE username=?').get(username) as { id: number; role: string } | undefined;
  if (existing) {
    db.prepare(`UPDATE users SET password_hash=?, role='admin', disabled=0 WHERE id=?`).run(hashPassword(password), existing.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(existing.id);
    console.log(`Updated existing user "${username}" and made them admin.`);
  } else {
    createUser(username, password, 'admin');
    console.log(`Created admin "${username}".`);
  }
} else if (cmd === 'reset-password') {
  const r = db.prepare('UPDATE users SET password_hash=?, disabled=0 WHERE username=?').run(hashPassword(password), username);
  if (!r.changes) fail(`No such user: ${username}`);
  db.prepare('DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE username=?)').run(username);
  console.log(`Password reset for "${username}".`);
} else {
  fail(`Unknown command: ${cmd}`);
}
