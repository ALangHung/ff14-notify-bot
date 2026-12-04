/** 斜線指令定義（scripts/register-commands.ts 會把它註冊到 Discord） */

const SUB_COMMAND = 1;
const STRING = 3;
const INTEGER = 4;

/** 0 = 伺服器、1 = 和機器人的私訊 */
const ANYWHERE = { contexts: [0, 1], integration_types: [0] };

const currentOpt = {
  type: INTEGER,
  name: 'current',
  description: '目前的理符配給次數（0–100）',
  required: true,
  min_value: 0,
  max_value: 100,
};

const onOff = (label: string) => [
  { type: SUB_COMMAND, name: 'on', description: `訂閱${label}通知` },
  { type: SUB_COMMAND, name: 'off', description: `取消${label}通知` },
];

export const COMMANDS = [
  {
    name: 'leve',
    description: '理符配給次數提醒',
    ...ANYWHERE,
    options: [
      {
        type: SUB_COMMAND,
        name: 'setup',
        description: '設定目前次數與通知門檻',
        options: [
          currentOpt,
          {
            type: INTEGER,
            name: 'threshold',
            description: '達到幾次時通知（1–100）',
            required: true,
            min_value: 1,
            max_value: 100,
          },
        ],
      },
      { type: SUB_COMMAND, name: 'set', description: '修正目前次數（門檻不變）', options: [currentOpt] },
      { type: SUB_COMMAND, name: 'status', description: '查看目前推算的次數' },
      { type: SUB_COMMAND, name: 'off', description: '取消理符提醒' },
    ],
  },
  { name: 'verminion', description: '萌寵之王大賽通知', ...ANYWHERE, options: onOff('萌寵之王大賽') },
  { name: 'lottery', description: '房屋抽籤通知', ...ANYWHERE, options: onOff('房屋抽籤') },
  { name: 'status', description: '查看我的所有訂閱', ...ANYWHERE },
  {
    name: 'admin',
    description: '機器人管理',
    ...ANYWHERE,
    // 只控制伺服器裡「誰看得到」：預設只有「管理伺服器」權限的人看得到（私訊裡不適用，所有人都看得到）。
    // 實際能不能執行由 ADMIN_USER_IDS 決定（commands.ts 的 handleAdmin）。
    default_member_permissions: '32',
    options: [
      {
        type: SUB_COMMAND,
        name: 'anchor',
        description: '設定活動的起算時間',
        options: [
          {
            type: STRING,
            name: 'event',
            description: '活動',
            required: true,
            choices: [
              { name: '萌寵之王大賽', value: 'verminion' },
              { name: '房屋抽籤', value: 'lottery' },
            ],
          },
          {
            type: STRING,
            name: 'start',
            description: '任一屆的開始時間，例如 2026/12/7 00:00（時區用 timezone 指定）',
            required: true,
          },
          {
            type: STRING,
            name: 'timezone',
            description: 'start 的時區，沒填時為台灣時間（Asia/Taipei）；可輸入城市或「東京」搜尋',
            required: false,
            autocomplete: true,
          },
        ],
      },
      {
        type: SUB_COMMAND,
        name: 'edition',
        description: '設定本屆是第幾次萌寵之王大賽（之後每屆自動加 1）',
        options: [
          {
            type: INTEGER,
            name: 'number',
            description: '本屆（目前這一輪，包含比賽結束後的領獎期間）是第幾次',
            required: true,
            min_value: 1,
          },
        ],
      },
      {
        type: SUB_COMMAND,
        name: 'timezone',
        description: '設定管理指令回覆的時區（不影響使用者的通知）',
        options: [
          {
            type: STRING,
            name: 'tz',
            description: 'IANA 時區名稱，例如 Asia/Tokyo、Asia/Taipei、UTC；可輸入城市或「東京」搜尋',
            required: true,
            autocomplete: true,
          },
        ],
      },
      { type: SUB_COMMAND, name: 'show', description: '查看活動設定與本屆時間' },
      { type: SUB_COMMAND, name: 'test-dm', description: '私訊自己一則測試訊息' },
    ],
  },
];
