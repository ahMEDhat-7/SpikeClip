-- Invitation tokens are bearer credentials. Preserve existing links by hashing
-- their stored values in-place, then hash every lookup and new write in the app.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

UPDATE "OrganizationInvitation"
SET "token" = encode(digest("token", 'sha256'), 'hex')
WHERE length("token") <> 64 OR "token" !~ '^[0-9a-f]{64}$';
