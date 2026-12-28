import { expect } from "chai";
import { Table } from "../../table";
import { Hashed, HashModifier } from "../../modifiers/hash";
import { LocalizationModifier, Localized } from "../../modifiers/localization";
import {
  attachModifier,
  getModifiedFields,
  OneWayModifier,
  triggerEvent,
} from "../../modifiers/common";

describe("Modifiers - names shared with Object.prototype members", () => {
  it("attaches a modifier to a field named hasOwnProperty", async () => {
    class Account extends Table.with(HashModifier) {}
    Hashed()(Account.prototype, "hasOwnProperty");

    expect(getModifiedFields(new Account(), HashModifier)).to.deep.equal([
      "hasOwnProperty",
    ]);
    expect(Object.getOwnPropertyDescriptor(Account.prototype, "hasOwnProperty"))
      .to.have.property("set")
      .that.is.a("function");
  });

  it("attaches a second modifier to a field named hasOwnProperty", async () => {
    class Content extends Table.with(HashModifier, LocalizationModifier) {}
    Localized()(Content.prototype, "hasOwnProperty");
    Hashed()(Content.prototype, "hasOwnProperty");

    expect(getModifiedFields(new Content(), HashModifier)).to.deep.equal([
      "hasOwnProperty",
    ]);
    expect(
      getModifiedFields(new Content(), LocalizationModifier),
    ).to.deep.equal(["hasOwnProperty"]);
  });

  it("refuses a modified field named constructor", async () => {
    class Account extends Table.with(HashModifier) {}

    expect(() => Hashed()(Account.prototype, "constructor")).to.throw(
      "Account.constructor",
    );
    expect(Account.prototype.constructor).to.equal(Account);
  });

  for (const [label, decorate] of Object.entries({ Hashed, Localized })) {
    it(`refuses a field named __proto__ with ${label}`, async () => {
      const Base = Table.with(HashModifier, LocalizationModifier);
      class Account extends Base {
        declare email: string;
      }
      Hashed()(Account.prototype, "email");

      expect(() => decorate()(Account.prototype, "__proto__")).to.throw(
        "Account.__proto__",
      );
      expect(() => decorate()(Account.prototype, "__proto__")).to.throw(
        "Account.__proto__",
      );
      expect(Object.getPrototypeOf(Account.prototype)).to.equal(Base.prototype);
      expect(getModifiedFields(new Account(), HashModifier)).to.deep.equal([
        "email",
      ]);
    });
  }

  it("keeps the fields of two tables apart", async () => {
    class Left extends Table.with(HashModifier) {}
    class Right extends Table.with(HashModifier) {}
    Hashed()(Left.prototype, "toString");
    Hashed()(Right.prototype, "valueOf");

    expect(getModifiedFields(new Left(), HashModifier)).to.deep.equal([
      "toString",
    ]);
    expect(getModifiedFields(new Right(), HashModifier)).to.deep.equal([
      "valueOf",
    ]);
  });

  it("registers a modifier method named hasOwnProperty as an event", async () => {
    const calls: string[] = [];

    class Account extends Table {
      declare nickname: string;
    }
    class Watcher extends OneWayModifier<string> {
      public override lock(_locked: string | undefined, value: string) {
        return value;
      }
    }
    Object.defineProperty(Watcher.prototype, "hasOwnProperty", {
      value: (_row: Account, field: PropertyKey) => {
        calls.push(String(field));
      },
      configurable: true,
    });
    attachModifier(Account, Watcher, "nickname", {});

    triggerEvent(new Account(), "hasOwnProperty");

    expect(calls).to.deep.equal(["nickname"]);
  });
});
