PRAGMA foreign_keys = ON;
CREATE TABLE users (
 id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
 password_hash TEXT NOT NULL, salt TEXT NOT NULL, recovery_hash TEXT NOT NULL,
 mc_name TEXT NOT NULL, mc_uuid TEXT UNIQUE, verification_code TEXT NOT NULL,
 citizen_status TEXT NOT NULL DEFAULT 'pending' CHECK(citizen_status IN ('pending','approved','rejected')),
 verified INTEGER NOT NULL DEFAULT 0, site_role TEXT NOT NULL DEFAULT 'resident'
 CHECK(site_role IN ('resident','clerk','moderator','admin')),
 suspended INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), csrf TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO settings VALUES ('site','{"name":"The Commonwealth","tagline":"Your voice. Our common future.","serverAddress":"","discordUrl":"","welcome":"A player-led democracy, built one block at a time.","announcement":"Welcome to your government. Register, verify your Minecraft identity, and help shape what comes next."}');
CREATE TABLE pages (slug TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, summary TEXT NOT NULL, body TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT);
CREATE TABLE page_versions (id TEXT PRIMARY KEY, slug TEXT NOT NULL REFERENCES pages(slug), title TEXT NOT NULL, summary TEXT NOT NULL, body TEXT NOT NULL, editor TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX page_versions_slug ON page_versions(slug,created_at);
CREATE TABLE requests (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), type TEXT NOT NULL, subject TEXT NOT NULL, answers TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'submitted', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX requests_user ON requests(user_id,created_at);
CREATE INDEX requests_status ON requests(status,created_at);
CREATE TABLE request_messages (id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id), user_id TEXT NOT NULL REFERENCES users(id), body TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE categories (slug TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL);
CREATE TABLE threads (id TEXT PRIMARY KEY, category TEXT NOT NULL REFERENCES categories(slug), author_id TEXT REFERENCES users(id), title TEXT NOT NULL, body TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX threads_category ON threads(category,hidden,updated_at);
CREATE TABLE posts (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES threads(id), author_id TEXT NOT NULL REFERENCES users(id), body TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE INDEX posts_thread ON posts(thread_id,created_at);
CREATE TABLE reports (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES threads(id), user_id TEXT NOT NULL REFERENCES users(id), reason TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE elections (id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('governor','assembly','referendum')), question TEXT NOT NULL, seats INTEGER NOT NULL DEFAULT 1, threshold TEXT NOT NULL DEFAULT 'majority', status TEXT NOT NULL DEFAULT 'nominations', nomination_ends TEXT NOT NULL, opens_at TEXT NOT NULL, closes_at TEXT NOT NULL, starts_at TEXT NOT NULL, created_at TEXT NOT NULL, results TEXT);
CREATE INDEX elections_created ON elections(created_at);
CREATE TABLE candidates (id TEXT PRIMARY KEY, election_id TEXT NOT NULL REFERENCES elections(id), user_id TEXT NOT NULL REFERENCES users(id), platform TEXT NOT NULL, approved INTEGER NOT NULL DEFAULT 0, UNIQUE(election_id,user_id));
CREATE TABLE electoral_roll (election_id TEXT NOT NULL REFERENCES elections(id), user_id TEXT NOT NULL REFERENCES users(id), PRIMARY KEY(election_id,user_id));
CREATE TABLE ballots (id TEXT PRIMARY KEY, election_id TEXT NOT NULL REFERENCES elections(id), voter_key TEXT NOT NULL, choices TEXT NOT NULL, receipt TEXT NOT NULL UNIQUE, UNIQUE(election_id,voter_key));
CREATE TABLE terms (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), office TEXT NOT NULL CHECK(office IN ('governor','assembly')), starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, source TEXT NOT NULL, election_id TEXT REFERENCES elections(id));
CREATE INDEX terms_active ON terms(office,starts_at,ends_at);
CREATE TABLE audit (id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX audit_created ON audit(created_at);
CREATE TABLE ledger (id TEXT PRIMARY KEY, label TEXT NOT NULL, amount INTEGER NOT NULL, category TEXT NOT NULL, reference TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE notifications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), body TEXT NOT NULL, link TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE INDEX notifications_user ON notifications(user_id,created_at);
