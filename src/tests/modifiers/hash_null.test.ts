import { scryptSync } from "node:crypto";
import { expect } from "chai";
import { Field, Table } from "../../table";
import { fromDatabase, lock, toDatabase } from "../../modifiers/common";
import { Hashed, HashModifier } from "../../modifiers/hash";
import { PASSWORD, scryptSuite } from "../helpers/hash-rows";

class Credential extends Table.with(HashModifier) {
  @Hashed()
  @Field("string")
  declare password: string | null;

  @Hashed({ algorithm: "sha256" })
  @Field("string")
  declare token: string | null;
}

type CredentialField = "password" | "token";

function credentialStoring(field: CredentialField, stored: string | null) {
  return fromDatabase(
    {
      _internal: {
        meta: { HashModifier: { salt: "a-salt" } },
        data: { [field]: stored },
      },
    },
    Credential,
  );
}

/** The scrypt string a write of `null` stored up to 0.6.0. */
function storedHashOfNull() {
  const salt = Buffer.alloc(16, 7);
  const key = scryptSync(JSON.stringify(null), salt, 32, { N: 2, r: 8, p: 1 });
  const [encodedSalt, encodedKey] = [salt, key].map((part) =>
    part.toString("base64").replace(/=+$/, ""),
  );
  return `$scrypt$ln=1,r=8,p=1$${encodedSalt}$${encodedKey}`;
}

scryptSuite("Modifiers - hash, a field with no secret", () => {
  const writes = {
    assignment: async (row: Credential, field: CredentialField) => {
      row[field] = null;
    },
    setHashAsync: (row: Credential, field: CredentialField) =>
      row.setHashAsync(field, null),
  };

  for (const field of ["password", "token"] as const) {
    for (const [name, write] of Object.entries(writes)) {
      it(`${name} stores null over the hash of ${field}`, async () => {
        const row = new Credential();
        row[field] = PASSWORD;
        await write(row, field);
        expect(toDatabase(row)._internal?.data[field]).to.equal(null);
      });
    }

    it(`a ${field} stored as null refuses every candidate`, async () => {
      const row = credentialStoring(field, null);
      for (const candidate of [null, "", "null", PASSWORD]) {
        expect(row.testHash(field, candidate)).to.equal(false);
        expect(await row.testHashAsync(field, candidate)).to.equal(false);
      }
      expect(row.isHashOutdated(field)).to.equal(false);
      lock(row, HashModifier, undefined);
      expect(row[field]).to.equal(null);
    });
  }

  it("the modifier itself takes a stored null", async () => {
    const modifier = new HashModifier();
    modifier.options = {};
    expect(modifier.isOutdated(null)).to.equal(false);
  });

  it("still accepts null on a row that holds the hash of null", async () => {
    const row = credentialStoring("password", storedHashOfNull());
    expect(row.testHash("password", null)).to.equal(true);
    expect(await row.testHashAsync("password", null)).to.equal(true);
  });
});
