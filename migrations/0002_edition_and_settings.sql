-- 萌寵之王大賽的屆數：edition_ref（某個時間點）所在的那一屆是遊戲裡的第 edition_no 次。
-- 存時間點而不是存「第 0 屆」對應的次數，之後微調 anchor 時屆數不會跟著跑掉。
ALTER TABLE event_config ADD COLUMN edition_no INTEGER;
ALTER TABLE event_config ADD COLUMN edition_ref INTEGER;

-- 全域設定（key / value），例如 admin_tz：管理指令回覆用的時區
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
