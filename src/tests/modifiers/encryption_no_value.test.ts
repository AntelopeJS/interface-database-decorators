import { expect } from "chai";
import { Field, Table } from "../../table";
import { Encrypted, EncryptionModifier } from "../../modifiers/encryption";
import { fromPlainData, toDatabase, toPlainData } from "../../modifiers/common";

describe("Modifiers - encryption of no value", () => {
  class Vault extends Table.with(EncryptionModifier) {
    @Encrypted({ secretKey: "12345678901234567890123456789012" })
    @Field("string")
    declare secret?: string;
  }

  it("stores nothing for undefined", () => {
    const vault = new Vault();
    vault.secret = "kept";
    vault.secret = undefined;

    expect(vault.secret).to.equal(undefined);
    expect(toDatabase(vault)._internal?.data.secret).to.equal(undefined);
  });

  it("reads back the plain form of a row with the field unset", () => {
    const copy = fromPlainData(toPlainData(new Vault()), Vault);

    expect(copy.secret).to.equal(undefined);
  });
});
