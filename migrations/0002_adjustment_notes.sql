-- Adjustments can carry a sentence of explanation that goes into the email body,
-- so a one-off line never arrives at the client's office without context.
ALTER TABLE adjustments ADD COLUMN note TEXT;
