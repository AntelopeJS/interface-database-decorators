import { expect } from "chai";
import { Field, Table } from "../../table";
import { fromDatabase } from "../../modifiers/common";
import { Encrypted, EncryptionModifier } from "../../modifiers/encryption";
import { LocalizationModifier, Localized } from "../../modifiers/localization";

describe("Modifiers - rows after a field is read on the class prototype", () => {
  it("keeps the values of rows apart", () => {
    class Vault extends Table.with(EncryptionModifier) {
      @Encrypted({ secretKey: "12345678901234567890123456789012" })
      @Field("string")
      declare secret?: string;
    }
    expect(Vault.prototype.secret).to.equal(undefined);
    const first = new Vault();
    first.secret = "first";

    expect(new Vault().secret).to.equal(undefined);
    expect(first.secret).to.equal("first");
  });

  it("keeps the selected locale of rows apart", () => {
    class Page extends Table.with(LocalizationModifier) {
      @Localized() @Field("string") declare title?: string;
    }
    expect(Page.prototype.title).to.equal(undefined);
    const stored = {
      _id: "page-1",
      _internal: { meta: {}, data: { title: { en: "Hello" } } },
    };
    fromDatabase(stored, Page).localize("en");

    expect(fromDatabase(stored, Page).title).to.equal(undefined);
  });
});
