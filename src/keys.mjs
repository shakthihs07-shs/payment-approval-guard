import { createHash, createPublicKey, generateKeyPairSync, sign as nodeSign, verify as nodeVerify } from 'node:crypto';

const enc = 'ieee-p1363'; // the signature format browsers produce
export const newKey = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { priv: privateKey, pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
};
export const sign = (priv, text) => nodeSign('sha256', Buffer.from(text), { key: priv, dsaEncoding: enc }).toString('base64');

const parsed = new Map();
export function readKey(pub) {
  let key = parsed.get(pub);
  if (!key) {
    key = createPublicKey({ key: Buffer.from(pub, 'base64'), type: 'spki', format: 'der' });
    if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('key must be P-256');
    if (parsed.size > 50_000) parsed.clear();
    parsed.set(pub, key);
  }
  return key;
}
export function verify(pub, text, sig) {
  try {
    return nodeVerify('sha256', Buffer.from(text), { key: readKey(pub), dsaEncoding: enc }, Buffer.from(sig, 'base64'));
  } catch { return false; }
}
export const sha256 = s => createHash('sha256').update(s).digest('hex');
export const fingerprint = pub => sha256(pub).slice(0, 12).toUpperCase().match(/.{4}/g).join('-');
