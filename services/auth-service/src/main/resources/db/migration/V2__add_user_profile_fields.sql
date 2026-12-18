ALTER TABLE users
    ADD COLUMN display_name VARCHAR(100),
    ADD COLUMN public_id VARCHAR(32),
    ADD COLUMN avatar_url TEXT;

UPDATE users
SET
    display_name = COALESCE(NULLIF(LEFT(SPLIT_PART(email, '@', 1), 100), ''), 'Читатель'),
    public_id = 'id-' || SUBSTRING(REPLACE(CAST(id AS VARCHAR), '-', ''), 1, 8);

ALTER TABLE users
    ALTER COLUMN display_name SET NOT NULL,
    ALTER COLUMN public_id SET NOT NULL;

CREATE UNIQUE INDEX ux_users_public_id ON users(public_id);
