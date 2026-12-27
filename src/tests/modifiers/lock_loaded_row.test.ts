import { expect } from "chai";
import { Field, Table } from "../../table";
import { fromDatabase, lock, toDatabase } from "../../modifiers/common";
import { LocalizationModifier, Localized } from "../../modifiers/localization";

describe("Modifiers - lock() on a row read from the database", () => {
  class Page extends Table.with(LocalizationModifier) {
    @Localized() @Field("string") declare title?: string;
  }

  it("keeps the stored text of the locale it selects", () => {
    const page = fromDatabase(
      {
        _id: "page-1",
        _internal: { meta: {}, data: { title: { en: "Hello", fr: "Salut" } } },
      },
      Page,
    );

    lock(page, LocalizationModifier, undefined, "en");

    expect(page.title).to.equal("Hello");
    expect(toDatabase(page)._internal?.data.title).to.deep.equal({
      en: "Hello",
      fr: "Salut",
    });
  });
});
