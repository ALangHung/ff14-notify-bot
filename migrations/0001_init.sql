-- 綁定過的 Discord 使用者
CREATE TABLE users (
  user_id          TEXT PRIMARY KEY,
  dm_channel_id    TEXT,              -- 快取私訊頻道 ID，之後每則私訊只需 1 次請求
  last_dm_error    TEXT,              -- 最近一次私訊失敗原因（成功後清空）
  last_dm_error_at INTEGER,
  created_at       INTEGER NOT NULL
);

-- 理符提醒：次數 = min(base_count + 3 × 之後經過的發放次數, 100)
CREATE TABLE leve_subs (
  user_id        TEXT PRIMARY KEY,
  base_count     INTEGER NOT NULL,
  base_time      INTEGER NOT NULL,    -- 設定 base_count 的時間（unix 秒）
  threshold      INTEGER NOT NULL,
  threshold_sent INTEGER NOT NULL DEFAULT 0,
  cap90_sent     INTEGER NOT NULL DEFAULT 0,
  updated_at     INTEGER NOT NULL
);

-- 週期活動（萌寵大戰、房屋抽籤）的訂閱
CREATE TABLE cycle_subs (
  user_id    TEXT NOT NULL,
  event      TEXT NOT NULL,
  enabled    INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, event)
);

-- 每一屆的參加狀態：pending（未回覆）| joined | ignored | done
CREATE TABLE cycle_status (
  user_id    TEXT NOT NULL,
  event      TEXT NOT NULL,
  cycle_no   INTEGER NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, event, cycle_no)
);

-- 週期活動設定；anchor 為 NULL 代表尚未設定，不會發通知
CREATE TABLE event_config (
  event       TEXT PRIMARY KEY,
  anchor      INTEGER,
  period_sec  INTEGER NOT NULL,
  stages_json TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- 待發送的通知；dedupe_key 唯一，避免重複發送
CREATE TABLE outbox (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key      TEXT NOT NULL UNIQUE,
  user_id         TEXT NOT NULL,
  event           TEXT NOT NULL,      -- leve | verminion | lottery
  stage           TEXT NOT NULL,      -- leve: threshold | cap90；週期活動: 階段 ID
  ref             INTEGER NOT NULL,   -- leve: base_time；週期活動: cycle_no
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | sent | failed | cancelled | expired
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  last_error      TEXT,
  created_at      INTEGER NOT NULL,
  sent_at         INTEGER
);
CREATE INDEX idx_outbox_pending ON outbox (status, next_attempt_at);

-- 預設設定（時間單位：秒；1 天 = 86400）
-- 萌寵大戰：8 天一輪，開放 3 天；領獎期限暫定到下一屆開始
INSERT INTO event_config (event, anchor, period_sec, stages_json, updated_at) VALUES (
  'verminion', NULL, 691200,
  '[{"id":"open","at":0,"until":259200,"audience":"all","kind":"ask"},{"id":"open_remind","at":172800,"until":259200,"audience":"pending","kind":"ask","after":"open"},{"id":"claim","at":259200,"until":691200,"audience":"joined","kind":"claim"},{"id":"claim_remind","at":604800,"until":691200,"audience":"joined","kind":"claim","after":"claim"}]',
  0
);
-- 房屋抽籤：9 天一輪，5 天申請期 + 4 天結果公布期
INSERT INTO event_config (event, anchor, period_sec, stages_json, updated_at) VALUES (
  'lottery', NULL, 777600,
  '[{"id":"open","at":0,"until":432000,"audience":"all","kind":"ask"},{"id":"open_remind","at":345600,"until":432000,"audience":"pending","kind":"ask","after":"open"},{"id":"claim","at":432000,"until":777600,"audience":"joined","kind":"claim"},{"id":"claim_remind","at":691200,"until":777600,"audience":"joined","kind":"claim","after":"claim"}]',
  0
);
