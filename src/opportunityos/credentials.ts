import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { loadLocalEnvFile } from "../local-env.js";

const KEY_ENV = "OPENAPPLY_MASTER_KEY";

export class MasterKeyError extends Error {}

function masterKey(): Buffer {
  if (!process.env[KEY_ENV]) loadLocalEnvFile();
  const encoded = process.env[KEY_ENV];
  if (!encoded) throw new MasterKeyError(`${KEY_ENV} is not configured. Run npm run setup:security, then retry saving the credential.`);
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new MasterKeyError(`${KEY_ENV} must be a base64-encoded 32-byte key. Recreate it with npm run setup:security.`);
  }
  return key;
}

export function masterKeyAvailable(): boolean {
  try {
    masterKey();
    return true;
  } catch (error) {
    if (error instanceof MasterKeyError) return false;
    throw error;
  }
}

export function encryptCredential(plaintext: string, providerId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv);
  cipher.setAAD(Buffer.from(providerId, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString("base64")).join(".");
}

export function decryptCredential(value: string, providerId: string): string {
  const [encodedIv, encodedTag, encodedCiphertext, extra] = value.split(".");
  if (!encodedIv || !encodedTag || !encodedCiphertext || extra !== undefined) throw new Error("Stored provider credential is invalid.");
  const decipher = createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(encodedIv, "base64"));
  decipher.setAAD(Buffer.from(providerId, "utf8"));
  decipher.setAuthTag(Buffer.from(encodedTag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(encodedCiphertext, "base64")), decipher.final()]).toString("utf8");
}

export function maskCredential(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return "••••••••";
}
