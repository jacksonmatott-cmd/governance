ALTER TABLE users ADD COLUMN electoral_officer INTEGER NOT NULL DEFAULT 0 CHECK(electoral_officer IN (0,1));
UPDATE users SET electoral_officer=1 WHERE username='xKaelz' COLLATE NOCASE;
