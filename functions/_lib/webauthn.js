// 通行密鑰（WebAuthn / Passkey）驗證：零第三方、零費用。
// 只接受 attestation "none"（Apple/Google/Windows 的同步通行密鑰皆可），
// 簽章演算法 ES256（P-256）與 RS256。通行密鑰證明「跟綁鑰匙時同一人/裝置」，
// 不證明真實身分、也不能防量產假帳號（每帳號都能綁自己的鑰匙）。

export const b64url = buf => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const b64urlDecode = str => {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
};

// 最小 CBOR 解碼（WebAuthn attestationObject / COSE key 用到的型別）
export function cborDecode(bytes, offset = 0) {
  const first = bytes[offset];
  const major = first >> 5;
  let info = first & 0x1f, pos = offset + 1, len;
  if (info < 24) len = info;
  else if (info === 24) { len = bytes[pos]; pos += 1; }
  else if (info === 25) { len = (bytes[pos] << 8) | bytes[pos + 1]; pos += 2; }
  else if (info === 26) { len = bytes[pos] * 2 ** 24 + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3]; pos += 4; }
  else if (info === 27) { // 64-bit：只取低 53 bits 內的值（signCount 等用不到這麼大）
    len = 0; for (let i = 0; i < 8; i++) len = len * 256 + bytes[pos + i]; pos += 8;
  } else throw new Error('cbor: unsupported info ' + info);
  switch (major) {
    case 0: return [len, pos];
    case 1: return [-1 - len, pos];
    case 2: return [bytes.slice(pos, pos + len), pos + len];
    case 3: return [new TextDecoder().decode(bytes.slice(pos, pos + len)), pos + len];
    case 4: {
      const arr = [];
      for (let i = 0; i < len; i++) { const [v, p] = cborDecode(bytes, pos); arr.push(v); pos = p; }
      return [arr, pos];
    }
    case 5: {
      const map = new Map();
      for (let i = 0; i < len; i++) {
        const [k, p1] = cborDecode(bytes, pos);
        const [v, p2] = cborDecode(bytes, p1);
        map.set(k, v); pos = p2;
      }
      return [map, pos];
    }
    case 7:
      if (info === 20) return [false, pos];
      if (info === 21) return [true, pos];
      if (info === 22) return [null, pos];
      throw new Error('cbor: unsupported simple ' + info);
    default: throw new Error('cbor: unsupported major ' + major);
  }
}

// COSE 公鑰 → JWK（只存 JWK，驗簽時 importKey）
export function coseToJwk(cose) {
  const kty = cose.get(1), alg = cose.get(3);
  if (kty === 2 && alg === -7) { // EC2 P-256 ES256
    if (cose.get(-1) !== 1) throw new Error('unsupported curve');
    return { kty: 'EC', crv: 'P-256', x: b64url(cose.get(-2)), y: b64url(cose.get(-3)) };
  }
  if (kty === 3 && alg === -257) // RSA RS256
    return { kty: 'RSA', n: b64url(cose.get(-1)), e: b64url(cose.get(-2)) };
  throw new Error('unsupported COSE key kty=' + kty + ' alg=' + alg);
}

// 解析 authenticatorData：rpIdHash(32) flags(1) signCount(4) [attestedCredData]
export function parseAuthData(bytes) {
  if (bytes.length < 37) throw new Error('authData too short');
  const out = {
    rpIdHash: bytes.slice(0, 32),
    flags: bytes[32],
    signCount: (bytes[33] << 24) + (bytes[34] << 16) + (bytes[35] << 8) + bytes[36],
  };
  if (out.flags & 0x40) { // AT：有 attested credential data
    const credIdLen = (bytes[53] << 8) | bytes[54];
    out.credentialId = bytes.slice(55, 55 + credIdLen);
    const [cose] = cborDecode(bytes, 55 + credIdLen);
    out.publicKeyJwk = coseToJwk(cose);
  }
  return out;
}

const sha256Bytes = async data =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', data));

function derToRawEcdsa(der) {
  // SEQUENCE { INTEGER r, INTEGER s } → r||s 各 32 bytes
  let pos = 0;
  if (der[pos++] !== 0x30) throw new Error('bad DER');
  let seqLen = der[pos++];
  if (seqLen & 0x80) pos += seqLen & 0x7f;
  const readInt = () => {
    if (der[pos++] !== 0x02) throw new Error('bad DER int');
    const len = der[pos++];
    let v = der.slice(pos, pos + len); pos += len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = readInt(), s = readInt();
  const raw = new Uint8Array(64);
  raw.set(r, 0); raw.set(s, 32);
  return raw;
}

// 驗證登入簽章。jwk 為註冊時存的公鑰；signedData = authData || SHA256(clientDataJSON)
export async function verifyAssertion(jwk, authDataBytes, clientDataJSONBytes, signatureBytes) {
  const clientHash = await sha256Bytes(clientDataJSONBytes);
  const signed = new Uint8Array(authDataBytes.length + clientHash.length);
  signed.set(authDataBytes, 0); signed.set(clientHash, authDataBytes.length);
  if (jwk.kty === 'EC') {
    const key = await crypto.subtle.importKey('jwk', { ...jwk, key_ops: ['verify'] },
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key,
      derToRawEcdsa(signatureBytes), signed);
  }
  if (jwk.kty === 'RSA') {
    const key = await crypto.subtle.importKey('jwk', { ...jwk, key_ops: ['verify'] },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signatureBytes, signed);
  }
  return false;
}

// 共通檢查：clientData 類型/challenge/origin、rpIdHash、UP flag
export async function checkClientAndAuth({ clientDataJSONBytes, authDataBytes, type, challenge, rpId }) {
  const cd = JSON.parse(new TextDecoder().decode(clientDataJSONBytes));
  if (cd.type !== type) throw new Error('bad type');
  if (cd.challenge !== challenge) throw new Error('challenge mismatch');
  const originHost = new URL(cd.origin).hostname;
  if (originHost !== rpId && !originHost.endsWith('.' + rpId)) throw new Error('origin mismatch');
  const auth = parseAuthData(authDataBytes);
  const expectedHash = await sha256Bytes(new TextEncoder().encode(rpId));
  if (!auth.rpIdHash.every((b, i) => b === expectedHash[i])) throw new Error('rpIdHash mismatch');
  if (!(auth.flags & 0x01)) throw new Error('user presence missing');
  return auth;
}
