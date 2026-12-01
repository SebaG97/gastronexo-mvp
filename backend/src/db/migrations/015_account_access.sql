-- Mision 9.2: invitaciones, recuperacion de contrasena y cierre de sesiones.
-- De cada link se guarda solo el SHA-256 del token: con una copia de la base no se puede usar.

-- Va dentro del JWT. Al cambiar la contrasena sube y las sesiones anteriores dejan de valer.
ALTER TABLE users
  ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE organization_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role membership_role NOT NULL CHECK (role <> 'owner'),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  UNIQUE (organization_id, email)
);

-- organization_id e issued_by: solo en los links que genera un dueno o administrador.
CREATE TABLE password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  issued_by UUID REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  CHECK ((organization_id IS NULL) = (issued_by IS NULL))
);

CREATE INDEX password_reset_tokens_user_id_idx ON password_reset_tokens (user_id);
