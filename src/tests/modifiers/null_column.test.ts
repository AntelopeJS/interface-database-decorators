import { expect } from "chai";
import { Field, Table } from "../../table";
import { fromDatabase, toDatabase, unlock } from "../../modifiers/common";
import { EncryptionModifier, Encrypted } from "../../modifiers/encryption";
import { HashModifier, Hashed } from "../../modifiers/hash";
import { LocalizationModifier, Localized } from "../../modifiers/localization";

describe("Modifiers - a column stored as null", () => {
  it("keeps a localized write when the row stores the field as null", async () => {
    class Product extends Table.with(LocalizationModifier) {
      @Localized() @Field("string") declare description?: string;
    }

    const product = fromDatabase({ _id: "p", description: null }, Product);
    Object.assign(product.localize("*", ["description"]), {
      description: { en: "Hello", fr: "Bonjour" },
    });

    expect(toDatabase(product)._internal?.data.description).to.deep.equal({
      en: "Hello",
      fr: "Bonjour",
    });
  });
  it("keeps an encrypted write when the row stores the field as null", async () => {
    class Account extends Table.with(EncryptionModifier) {
      @Encrypted({ secretKey: "12345678901234567890123456789012" })
      @Field("string")
      declare secret?: string;
    }

    const account = fromDatabase({ _id: "a", secret: null }, Account);
    unlock(account, EncryptionModifier, undefined);
    account.secret = "plain";

    const stored = toDatabase(account)._internal?.data.secret;
    expect(stored).to.not.equal(undefined);
    expect(stored).to.not.equal("plain");
    expect(account.secret).to.equal("plain");
  });
  it("keeps a hashed write when the row stores the field as null", async () => {
    class Account extends Table.with(HashModifier) {
      @Hashed() @Field("string") declare password?: string;
    }

    const account = fromDatabase({ _id: "a", password: null }, Account);
    account.password = "hunter2";

    const stored = toDatabase(account)._internal?.data.password;
    expect(stored).to.be.a("string").that.is.not.equal("hunter2");
  });
});
