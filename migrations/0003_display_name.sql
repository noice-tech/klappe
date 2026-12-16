-- The owner is not always a studio: the name shown to people with a link is now a display name.
ALTER TABLE settings RENAME COLUMN studio_name TO display_name;
