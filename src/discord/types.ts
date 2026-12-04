/** 只定義這個機器人用得到的 Discord 型別 */

export const InteractionType = {
  PING: 1,
  APPLICATION_COMMAND: 2,
  MESSAGE_COMPONENT: 3,
  APPLICATION_COMMAND_AUTOCOMPLETE: 4,
} as const;

export const ResponseType = {
  PONG: 1,
  CHANNEL_MESSAGE: 4,
  UPDATE_MESSAGE: 7,
  AUTOCOMPLETE_RESULT: 8,
} as const;

export const MessageFlags = {
  EPHEMERAL: 64,
  /** 使用 Components V2（Container 等）；帶這個旗標時不能用 content、embeds，而且之後不能拿掉 */
  IS_COMPONENTS_V2: 1 << 15,
} as const;

export const ButtonStyle = {
  PRIMARY: 1,
  SECONDARY: 2,
  SUCCESS: 3,
  DANGER: 4,
} as const;

export interface DiscordUser {
  id: string;
  username?: string;
}

export interface EmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface Embed {
  title?: string;
  description?: string;
  color?: number;
  fields?: EmbedField[];
  footer?: { text: string };
  timestamp?: string;
}

export interface Button {
  type: 2;
  style: number;
  label: string;
  custom_id: string;
  disabled?: boolean;
}

export interface ActionRow {
  type: 1;
  components: Button[];
}

/** Components V2：一段 Markdown 文字 */
export interface TextDisplay {
  type: 10;
  content: string;
}

/** Components V2：帶色條的外框，裡面可以放文字和按鈕 */
export interface Container {
  type: 17;
  accent_color?: number | null;
  components: (TextDisplay | ActionRow)[];
}

export type TopComponent = ActionRow | Container | TextDisplay;

export interface MessageBody {
  content?: string;
  embeds?: Embed[];
  components?: TopComponent[];
  flags?: number;
  allowed_mentions?: { parse: string[] };
}

export interface CommandOption {
  name: string;
  type: number;
  value?: string | number | boolean;
  options?: CommandOption[];
  /** 自動完成時，使用者正在輸入的那個選項 */
  focused?: boolean;
}

export interface Interaction {
  id: string;
  type: number;
  token: string;
  guild_id?: string;
  member?: { user: DiscordUser; permissions?: string };
  user?: DiscordUser;
  data?: {
    name?: string;
    options?: CommandOption[];
    custom_id?: string;
    component_type?: number;
  };
  message?: {
    id: string;
    embeds?: Embed[];
    /** 舊版面板是頂層 Action Row；新版（Components V2）是 Container */
    components?: TopComponent[];
    flags?: number;
  };
}

export interface AutocompleteChoice {
  name: string;
  value: string | number;
}

export interface InteractionResponse {
  type: number;
  /** 自動完成的回應只有 choices */
  data?: MessageBody & { choices?: AutocompleteChoice[] };
}

export function interactionUserId(i: Interaction): string | null {
  return i.member?.user.id ?? i.user?.id ?? null;
}
