export const schema = `
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS login_attempts (
      key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS admin_setup (
      token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS guests (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
      identity_key TEXT NOT NULL UNIQUE, max_companions INTEGER NOT NULL DEFAULT 0 CHECK(max_companions BETWEEN 0 AND 20),
      access_token TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS guests_phone ON guests(phone) WHERE phone <> '';
    CREATE TABLE IF NOT EXISTS rsvps (
      guest_id INTEGER PRIMARY KEY REFERENCES guests(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('confirmed','declined')),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
    CREATE TABLE IF NOT EXISTS companions (
      id INTEGER PRIMARY KEY, guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 2 AND 150)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS companion_limit BEFORE INSERT ON companions BEGIN
      SELECT CASE WHEN (SELECT count(*) FROM companions WHERE guest_id=NEW.guest_id) >=
        (SELECT max_companions FROM guests WHERE id=NEW.guest_id)
        OR coalesce((SELECT status FROM rsvps WHERE guest_id=NEW.guest_id),'') <> 'confirmed'
        THEN RAISE(ABORT,'Limite de acompanhantes ou resposta inválida') END;
    END;
    CREATE TRIGGER IF NOT EXISTS guest_limit BEFORE UPDATE OF max_companions ON guests BEGIN
      SELECT CASE WHEN NEW.max_companions < (SELECT count(*) FROM companions WHERE guest_id=NEW.id)
        THEN RAISE(ABORT,'Limite inferior aos acompanhantes confirmados') END;
    END;
    CREATE TABLE IF NOT EXISTS gifts (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '', price_cents INTEGER CHECK(price_cents IS NULL OR price_cents >= 0),
      external_url TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS reservations (
      id INTEGER PRIMARY KEY, guest_id INTEGER NOT NULL UNIQUE REFERENCES guests(id) ON DELETE CASCADE,
      gift_id INTEGER NOT NULL UNIQUE REFERENCES gifts(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS gift_available BEFORE INSERT ON reservations BEGIN
      SELECT CASE WHEN coalesce((SELECT active FROM gifts WHERE id=NEW.gift_id),0) <> 1
        THEN RAISE(ABORT,'Presente indisponível') END;
    END;
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK(id=1), couple_name TEXT NOT NULL, whatsapp TEXT NOT NULL DEFAULT ''
    ) STRICT;
    INSERT OR IGNORE INTO settings(id,couple_name) VALUES(1,'Maria Bianca e Enderson');
    PRAGMA user_version = 1;
`;

// A separação ocorre somente no início de comandos de topo; preserva os
// pontos-e-vírgulas internos dos triggers BEGIN ... END.
export const schemaStatements = schema.split(/(?=^ {4}(?:CREATE|INSERT|PRAGMA)\b)/m).map(sql => sql.trim()).filter(Boolean);
