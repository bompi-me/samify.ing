-- Switch initial staff-only gate to subscribers-only for launch without overwriting an explicitly opened public gate.
INSERT INTO site_settings (key, value, updated_at)
  VALUES ('access_mode', 'subscribers', '2026-11-11T00:00:00.000Z')
  ON CONFLICT(key) DO UPDATE SET
    value = 'subscribers',
    updated_at = excluded.updated_at
  WHERE site_settings.value = 'staff';
