-- What people can book.
CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  -- As written, in the money of the business. Only to show.
  price TEXT,
  color TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

-- Who takes bookings. They need not be able to open the app.
CREATE TABLE IF NOT EXISTS team (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- Days of the week, where Sunday is 0: '1,2,3,4,5'.
  days TEXT NOT NULL,
  opens TEXT NOT NULL,
  closes TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES services (id),
  member_id TEXT NOT NULL REFERENCES team (id),
  -- The customer in HitPay, when it is one.
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  contact TEXT,
  note TEXT,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  -- booked, done, missed or cancelled
  status TEXT NOT NULL DEFAULT 'booked',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS bookings_by_time ON bookings (starts_at);
CREATE INDEX IF NOT EXISTS bookings_by_member ON bookings (member_id, starts_at);
