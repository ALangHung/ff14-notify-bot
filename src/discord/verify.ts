const encoder = new TextEncoder();
let cachedKey: { hex: string; key: CryptoKey } | null = null;

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) throw new Error('invalid hex');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function importKey(publicKeyHex: string): Promise<CryptoKey> {
  if (cachedKey?.hex === publicKeyHex) return cachedKey.key;
  const key = await crypto.subtle.importKey('raw', hexToBytes(publicKeyHex), { name: 'Ed25519' }, false, ['verify']);
  cachedKey = { hex: publicKeyHex, key };
  return key;
}

/** 驗證 Discord 互動請求的 Ed25519 簽章（X-Signature-Ed25519 / X-Signature-Timestamp） */
export async function verifyDiscordRequest(
  publicKeyHex: string,
  signatureHex: string | null,
  timestamp: string | null,
  body: string,
): Promise<boolean> {
  if (!signatureHex || !timestamp) return false;
  try {
    const key = await importKey(publicKeyHex);
    return await crypto.subtle.verify('Ed25519', key, hexToBytes(signatureHex), encoder.encode(timestamp + body));
  } catch {
    return false;
  }
}
