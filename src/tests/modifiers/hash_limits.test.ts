import { scryptSync } from "node:crypto";
import { expect } from "chai";
import { PASSWORD, scryptSuite } from "../helpers/hash-rows";
import {
  Account,
  accountStoring,
  expectRefuses,
  newAccount,
  type StoredValue,
} from "../helpers/hash-account";

const SALT = "c2FsdHNhbHRzYWx0c2FsdA";
const KEY = "a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2U";

scryptSuite("Modifiers - hash, values that cannot verify", () => {
  const unusable: [string, StoredValue][] = [
    ["no value", undefined],
    ["a null value", null],
    ["a number", 42],
    ["a digest with no salt", "nPamXXaKC8N+8W7xqxTSo8r+pS9jXMkjJu2XMZtUR+A="],
    ["a bare prefix", "$scrypt$"],
    ["a key too short to compare", `$scrypt$ln=15,r=8,p=1$${SALT}$A`],
    ["an empty key", `$scrypt$ln=15,r=8,p=1$${SALT}$`],
    ["a salt too short", `$scrypt$ln=15,r=8,p=1$AAAA$${KEY}`],
    ["a cost over the memory limit", `$scrypt$ln=30,r=8,p=1$${SALT}$${KEY}`],
    ["a zero p", `$scrypt$ln=15,r=8,p=0$${SALT}$${KEY}`],
    ["a zero r", `$scrypt$ln=15,r=0,p=1$${SALT}$${KEY}`],
    ["a zero ln", `$scrypt$ln=0,r=8,p=1$${SALT}$${KEY}`],
    ["an N that r cannot hold", `$scrypt$ln=16,r=1,p=1$${SALT}$${KEY}`],
  ];
  for (const [name, stored] of unusable) {
    it(`refuses a row storing ${name} without throwing`, async () => {
      await expectRefuses(accountStoring(stored), PASSWORD);
    });
  }

  it("refuses an undefined candidate on a row with nothing stored", async () => {
    await expectRefuses(new Account(), new Account().email);
  });

  it("refuses an undefined candidate on a row with a hash", async () => {
    await expectRefuses(newAccount(), new Account().email);
  });
});

scryptSuite("Modifiers - hash, limits of a stored string", () => {
  function rowFor({ ln = 1, r = 1, p = 1, saltBytes = 16, keyBytes = 32 }) {
    const salt = Buffer.alloc(saltBytes, 7);
    const key = scryptSync(JSON.stringify(PASSWORD), salt, keyBytes, {
      N: 2 ** ln,
      r,
      p,
      maxmem: 2 ** 30,
    });
    const [encodedSalt, encodedKey] = [salt, key].map((part) =>
      part.toString("base64").replace(/=+$/, ""),
    );
    return `$scrypt$ln=${ln},r=${r},p=${p}$${encodedSalt}$${encodedKey}`;
  }

  const overLimit = [
    { name: "a p of 17", cost: { p: 17 } },
    { name: "an r of 100", cost: { r: 100 } },
    { name: "memory above 128 MiB", cost: { ln: 17, r: 9 } },
    { name: "a salt of 65 bytes", cost: { saltBytes: 65 } },
    { name: "a salt of 15 bytes", cost: { saltBytes: 15 } },
    { name: "a key of 65 bytes", cost: { keyBytes: 65 } },
    { name: "a key of 15 bytes", cost: { keyBytes: 15 } },
  ];
  for (const { name, cost } of overLimit) {
    it(`refuses the right password on a row asking for ${name}`, async () => {
      const account = accountStoring(rowFor(cost));
      await expectRefuses(account, PASSWORD);
      expect(account.isHashOutdated("password")).to.equal(true);
    });
  }

  const atLimit = [
    { name: "a p of 16", cost: { p: 16 } },
    { name: "128 MiB of memory", cost: { ln: 17, r: 8 } },
    { name: "64-byte salt and key", cost: { saltBytes: 64, keyBytes: 64 } },
  ];
  for (const { name, cost } of atLimit) {
    it(`verifies the right password on a row asking for ${name}`, () => {
      const account = accountStoring(rowFor(cost));
      expect(account.testHash("password", PASSWORD)).to.equal(true);
    });
  }
});
