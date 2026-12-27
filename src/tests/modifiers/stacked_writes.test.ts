import { expect } from "chai";
import type { WriteValue } from "@antelopejs/interface-database/common";
import { Field, Table } from "../../table";
import {
  attachModifier,
  fromDatabase,
  toDatabase,
  TwoWayModifier,
} from "../../modifiers/common";
import { Encrypted, EncryptionModifier } from "../../modifiers/encryption";
import { LocalizationModifier, Localized } from "../../modifiers/localization";

const secretKey = "12345678901234567890123456789012";

describe("Modifiers - writes through stacked modifiers", () => {
  it("keeps the other locales of a record encrypted as a whole", () => {
    class Page extends Table.with(EncryptionModifier, LocalizationModifier) {
      @Encrypted({ secretKey })
      @Localized()
      @Field("string")
      declare title: string;
    }
    const page = new Page();
    page.localize("en").title = "Hello";
    page.localize("fr").title = "Salut";
    const stored = fromDatabase(toDatabase(page), Page);

    expect(stored.localize("en").title).to.equal("Hello");
    expect(stored.localize("fr").title).to.equal("Salut");
  });

  it("unlocks the previous value with the state of the row written", () => {
    class TagModifier extends TwoWayModifier<[tag: number, value: WriteValue]> {
      declare protected meta: { tag?: number };
      static tags = 0;
      readonly autolock = true;
      readonly autounlock = true;

      public override lock(
        _locked: [number, WriteValue] | undefined,
        value: WriteValue,
      ): [number, WriteValue] {
        this.meta.tag ??= ++TagModifier.tags;
        return [this.meta.tag, value];
      }

      public override unlock([tag, value]: [number, WriteValue]) {
        if (tag !== this.meta.tag) throw new Error("another row's tag");
        return value;
      }
    }
    class Page extends Table.with(LocalizationModifier) {
      @Localized() @Field("string") declare title: string;
    }
    class Tagged extends Page {}
    attachModifier(Tagged, TagModifier, "title", {});
    const first = new Tagged();
    first.localize("en").title = "Hello";
    new Tagged().localize("en").title = "Other row";
    first.localize("fr").title = "Salut";

    expect(first.localize("en").title).to.equal("Hello");
  });
});
