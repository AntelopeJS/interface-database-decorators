import { expect } from "chai";
import { Table } from "../../table";
import { fromDatabase, testValue, toDatabase } from "../../modifiers/common";
import { Encrypted, EncryptionModifier } from "../../modifiers/encryption";
import { Hashed, HashModifier } from "../../modifiers/hash";
import { LocalizationModifier, Localized } from "../../modifiers/localization";

const secretKey = "12345678901234567890123456789012";

describe("Modifiers - a hash stacked on another modifier", () => {
  for (const [name, stack] of [
    ["Encrypted", Encrypted({ secretKey })],
    ["Localized", Localized()],
  ] as const) {
    it(`verifies a hash stacked on @${name}()`, async () => {
      class Account extends Table.with(
        EncryptionModifier,
        HashModifier,
        LocalizationModifier,
      ) {
        declare pin: string;
      }
      stack(Account.prototype, "pin");
      Hashed({ algorithm: "sha256" })(Account.prototype, "pin");
      const written = new Account().localize("en");
      written.pin = "1234";
      const account = fromDatabase(toDatabase(written), Account).localize("en");

      expect(account.testHash("pin", "1234")).to.equal(true);
      expect(await account.testHashAsync("pin", "1234")).to.equal(true);
      expect(testValue(account, "pin", "1234")).to.equal(true);
      expect(account.testHash("pin", "4321")).to.equal(false);

      const hash = account.pin;
      account.pin = hash;
      expect(account.pin).to.equal(hash);
    });
  }
});
