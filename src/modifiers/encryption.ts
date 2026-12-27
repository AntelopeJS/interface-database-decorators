import type * as DatabaseDev from "@antelopejs/interface-database";
import type { WriteValue } from "@antelopejs/interface-database/common";
import { MakePropertyDecorator } from "@antelopejs/interface-core/decorators";
import {
  type Cipher,
  type CipherGCM,
  createCipheriv,
  createDecipheriv,
  type Decipher,
  type DecipherGCM,
  randomBytes,
} from "node:crypto";

import { attachModifier, MixinSymbol, TwoWayModifier } from "./common";
import {
  isBoolean,
  isCallable,
  isNumber,
  isRecord,
  isString,
} from "./internal/kinds";

type Options = {
  /** Encryption algorithm (for supported algorithms refer to {@link createCipheriv}) */
  algorithm?: string;
  /** Encryption key. */
  secretKey: string;
  /** Initialization Vector size. */
  ivSize?: number;
};
type LockedType = [ciphertext: string, iv: string, authTag?: string];

function date_encoder(this: unknown, key: string) {
  const held: unknown =
    isRecord(this) && Object.hasOwn(this, key) ? this[key] : undefined;
  return held instanceof Date
    ? {
        value: held.toUTCString(),
        type: "Date",
      }
    : held;
}

type StoredValue =
  | null
  | boolean
  | number
  | string
  | Date
  | StoredValue[]
  | { [key: string]: StoredValue };

/**
 * The Date a stored marker `{ type: "Date", value }` stands for, when `value`
 * is a text `toUTCString` produces, as `date_encoder` writes it. Any other
 * object was stored by the caller.
 */
function dateOfMarker(candidate: StoredValue): Date | undefined {
  if (
    !isRecord(candidate) ||
    Object.keys(candidate).length !== 2 ||
    candidate.type !== "Date" ||
    !isString(candidate.value)
  ) {
    return undefined;
  }
  const date = parseUTCString(candidate.value);
  return date.toUTCString() === candidate.value ? date : undefined;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const UTC_STRING =
  /^\w{3}, (\d{2}) (\w{3}) (-?\d{4,6}) (\d{2}):(\d{2}):(\d{2}) GMT$/;

/**
 * The instant a `toUTCString` text names, for every year it writes. `Date.parse`
 * reads a year from 0 to 99 as 19xx or 20xx and rejects a negative year.
 */
function parseUTCString(text: string): Date {
  const date = new Date(Number.NaN);
  const fields = UTC_STRING.exec(text);
  if (fields === null) {
    return date;
  }
  const [, day, month, year, hours, minutes, seconds] = fields;
  date.setTime(0);
  date.setUTCFullYear(Number(year), MONTHS.indexOf(month), Number(day));
  date.setUTCHours(Number(hours), Number(minutes), Number(seconds));
  return date;
}

/** Whether a decrypted value is one `JSON.parse` gives with `date_decoder`: a JSON value whose markers became dates. */
function isStoredValue(value: unknown): value is StoredValue {
  if (value === null || value instanceof Date || isString(value)) return true;
  if (Array.isArray(value)) return value.every(isStoredValue);
  if (isRecord(value)) return Object.values(value).every(isStoredValue);
  return isNumber(value) || isBoolean(value);
}

function date_decoder(_key: string, value: StoredValue) {
  return dateOfMarker(value) ?? value;
}

function hasAuthTag(
  cipher: Cipher,
): cipher is Cipher & Pick<CipherGCM, "getAuthTag"> {
  return "getAuthTag" in cipher && isCallable(cipher.getAuthTag);
}

function acceptsAuthTag(
  decipher: Decipher,
): decipher is Decipher & Pick<DecipherGCM, "setAuthTag"> {
  return "setAuthTag" in decipher && isCallable(decipher.setAuthTag);
}

/**
 * Encryption modifier. enables the use of {@link Encrypted} on table fields.
 *
 * These fields are stored encrypted in the database.
 */
export class EncryptionModifier extends TwoWayModifier<LockedType | undefined> {
  declare public options: Options;
  readonly autolock = true;

  /** Encrypts a new value. `undefined` is no value: the field stores nothing. */
  public override lock(
    _locked_value: LockedType | undefined,
    value: WriteValue,
  ): LockedType | undefined {
    if (value === undefined) return undefined;
    const iv = randomBytes(this.options.ivSize || 16);
    const cipher = createCipheriv(
      this.options.algorithm || "aes-256-gcm",
      this.options.secretKey,
      iv,
    );
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(value, date_encoder)),
      cipher.final(),
    ]).toString("base64");

    let authTag: string | undefined;
    try {
      authTag = hasAuthTag(cipher)
        ? cipher.getAuthTag().toString("base64")
        : undefined;
    } catch {}

    return [encrypted, iv.toString("base64"), authTag];
  }

  readonly autounlock = true;

  public override unlock([
    locked_value,
    iv_str,
    authTag,
  ]: LockedType): WriteValue {
    const decipher = createDecipheriv(
      this.options.algorithm || "aes-256-gcm",
      this.options.secretKey,
      Buffer.from(iv_str, "base64"),
    );

    if (acceptsAuthTag(decipher) && authTag) {
      decipher.setAuthTag(Buffer.from(authTag, "base64"));
    }

    const decoded: unknown = JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(locked_value, "base64")),
        decipher.final(),
      ]).toString("utf8"),
      date_decoder,
    );
    if (!isStoredValue(decoded)) {
      throw new TypeError("A decrypted field holds no stored value");
    }
    return decoded;
  }

  public override unlockrequest(
    data: DatabaseDev.ValueProxy<LockedType | undefined>,
  ): DatabaseDev.ValueProxy<WriteValue> {
    return data.cast<WriteValue>();
  }

  [MixinSymbol] = class {};
}

/**
 * Mark a Database Table class field as being encrypted.
 *
 * @note The Table class MUST incorporate the {@link EncryptionModifier} mixin.
 *
 * @param options Encryption options.
 */
export const Encrypted = MakePropertyDecorator(
  (target, propertyKey, options: Options) => {
    attachModifier(
      target.constructor,
      EncryptionModifier,
      propertyKey,
      options,
    );
  },
);
