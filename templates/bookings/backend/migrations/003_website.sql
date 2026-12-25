-- The clock that someone's hours are on, such as Asia/Singapore. Without one, a website cannot offer their times.
ALTER TABLE team ADD COLUMN time_zone TEXT;
