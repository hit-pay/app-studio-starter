-- Ingredients the business keeps. One list for every location; stock is per location.
CREATE TABLE IF NOT EXISTS ingredients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- The unit stock, recipes and counts use: g, kg, ml, l, pcs, …
  unit TEXT NOT NULL,
  -- A location is low on this ingredient once its stock is at or below this.
  min_quantity REAL NOT NULL DEFAULT 0,
  -- Days stock keeps after it arrives, to suggest an expiry date. Null: it does not expire.
  shelf_life_days INTEGER,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ingredients_active ON ingredients(archived_at, name);

-- What a location has of an ingredient. It can go below zero when sales use more than was received.
CREATE TABLE IF NOT EXISTS stock_levels (
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  location_id TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (ingredient_id, location_id)
);

-- Stock received in one delivery, with its own expiry date. Sales, waste and counts take from the batch that
-- expires first.
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  location_id TEXT NOT NULL,
  quantity REAL NOT NULL,
  remaining REAL NOT NULL,
  received_at TEXT NOT NULL,
  -- YYYY-MM-DD. Null: it does not expire.
  expires_on TEXT,
  note TEXT,
  received_by_name TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_batches_open ON batches(ingredient_id, location_id, remaining);
CREATE INDEX IF NOT EXISTS idx_batches_expiry ON batches(location_id, expires_on);

-- How much of an ingredient one unit of a HitPay product uses. A line with a variation_id is for that variation
-- only; a line without one is for every variation that has no lines of its own.
CREATE TABLE IF NOT EXISTS recipe_lines (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  variation_id TEXT,
  product_name TEXT NOT NULL,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  quantity REAL NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recipe_lines_product ON recipe_lines(product_id);
CREATE INDEX IF NOT EXISTS idx_recipe_lines_variation ON recipe_lines(variation_id);
CREATE INDEX IF NOT EXISTS idx_recipe_lines_ingredient ON recipe_lines(ingredient_id);

-- Every change to stock. quantity is signed: received and found stock add, sales, waste and missing stock take.
CREATE TABLE IF NOT EXISTS movements (
  id TEXT PRIMARY KEY,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  location_id TEXT NOT NULL,
  quantity REAL NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('sale', 'sale_reversed', 'received', 'waste', 'count')),
  -- The batch it came from or went to. Null: stock no batch covered.
  batch_id TEXT,
  -- The HitPay order of a sale, or the count of a correction.
  ref_id TEXT,
  note TEXT,
  by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_movements_location ON movements(location_id, created_at);
CREATE INDEX IF NOT EXISTS idx_movements_ref ON movements(ref_id);

-- HitPay orders the app has read, so a sync never takes the same order twice. lines is the order's products as
-- JSON, kept so an order waiting for a location can be applied later.
CREATE TABLE IF NOT EXISTS synced_orders (
  order_id TEXT PRIMARY KEY,
  order_number TEXT,
  location_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('applied', 'waiting_location', 'reversed')),
  lines TEXT NOT NULL,
  ordered_at TEXT NOT NULL,
  synced_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_synced_orders_status ON synced_orders(status, ordered_at);

-- A stock count at one location: what staff found against what the app expected.
CREATE TABLE IF NOT EXISTS counts (
  id TEXT PRIMARY KEY,
  location_id TEXT NOT NULL,
  note TEXT,
  counted_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_counts_location ON counts(location_id, created_at);

CREATE TABLE IF NOT EXISTS count_lines (
  count_id TEXT NOT NULL REFERENCES counts(id),
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  expected REAL NOT NULL,
  counted REAL NOT NULL,
  PRIMARY KEY (count_id, ingredient_id)
);

-- The app's settings, one row per key.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
