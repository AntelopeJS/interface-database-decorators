import { expect } from "chai";
import { Schema } from "@antelopejs/interface-database";
import type { PlainData } from "../../common";
import { RegisterSchema } from "../../database";
import { BasicDataModel } from "../../model";
import { RegisterTable } from "../../schema";
import { Field, Table } from "../../table";
import { CreationTime } from "../../modifiers/autodate";
import {
  fromPlainData,
  toDatabase,
  triggerEvent,
} from "../../modifiers/common";
import { Encrypted, EncryptionModifier } from "../../modifiers/encryption";
import { Hashed, HashModifier } from "../../modifiers/hash";

const SCHEMA_ID = "plain-data-keys-schema";

@RegisterTable("plain_data_keys_accounts", SCHEMA_ID)
class Account extends Table.with(EncryptionModifier, HashModifier) {
  @Field("string")
  declare name: string;

  @Hashed({ algorithm: "sha256" })
  @Field("string")
  declare password: string;

  @Encrypted({ secretKey: "12345678901234567890123456789012" })
  @Field("string")
  declare secret: string;

  @CreationTime()
  @Field("date")
  declare createdAt: Date;
}

const AccountModel = BasicDataModel(Account, "plain_data_keys_accounts");

async function accounts() {
  await RegisterSchema(SCHEMA_ID);
  const instance = Schema.get(SCHEMA_ID)?.instance();
  if (!instance) throw new Error("Plain data keys schema not found");
  return new AccountModel(instance);
}

/** `fields` with an own `key` as `JSON.parse` builds it, before or after them. */
function plainDataWith<Fields extends object>(
  key: string,
  position: "first" | "last",
  fields: Fields,
): Fields {
  const own = { value: {}, enumerable: true };
  return position === "first"
    ? Object.assign(Object.defineProperty({}, key, own), fields)
    : Object.defineProperty({ ...fields }, key, own);
}

/** A stored form that holds `data` in clear, as a caller could send it. */
function storedForm(data: PlainData<Account>) {
  return { _internal: { meta: {}, data } };
}

function inserted(data: PlainData<Account>) {
  const account = fromPlainData(data, Account);
  triggerEvent(account, "insert");
  return { account, row: toDatabase(account) };
}

describe("Plain data - keys that would replace the table class", () => {
  for (const key of ["__proto__", "constructor"]) {
    for (const position of ["first", "last"] as const) {
      it(`converts an object whose ${position} key is ${key} as one without it`, () => {
        const { account, row } = inserted(
          plainDataWith(key, position, {
            password: "pw",
            secret: "s",
            createdAt: new Date(0),
          }),
        );

        expect(account).to.be.instanceOf(Account);
        expect(account.testHash("password", "pw")).to.equal(true);
        expect(account.secret).to.equal("s");
        expect(account.createdAt.getTime()).to.be.greaterThan(0);
        expect(row).to.not.have.any.keys("password", "secret", key);
      });
    }

    it(`stores no field in clear on an update with a ${key} key`, async () => {
      const model = await accounts();
      const [id] = await model.table.insert({ name: "Ann" }).run();

      await model.update(id, plainDataWith(key, "first", { password: "pw" }));

      expect(await model.table.get(id).run()).to.not.have.property("password");
      expect((await model.get(id))?.testHash("password", "pw")).to.equal(true);
    });
  }

  it("keeps the table readable after an insert with a constructor key", async () => {
    const model = await accounts();
    const [id] = await model.insert(
      plainDataWith("constructor", "last", { secret: "s" }),
    );

    const rows = await model.getAll();

    expect(rows.find(({ _id }) => _id === id)?.secret).to.equal("s");
  });
});

describe("Plain data - the stored form of the modified fields", () => {
  it("is left out of an insert", async () => {
    const model = await accounts();
    const [id] = await model.insert(
      Object.assign({ password: "pw" }, storedForm({ secret: "plain" })),
    );

    const row = await model.table.get(id).run();

    expect(JSON.stringify(row)).to.not.include("plain");
    expect((await model.get(id))?.testHash("password", "pw")).to.equal(true);
  });

  it("is left out of an update", async () => {
    const model = await accounts();
    const [id] = await model.insert({ password: "pw", secret: "s" });

    await model.update(
      id,
      Object.assign({ name: "Ann" }, storedForm({ password: "chosen" })),
    );

    const account = await model.get(id);
    expect(account?.name).to.equal("Ann");
    expect(account?.testHash("password", "pw")).to.equal(true);
    expect(account?.secret).to.equal("s");
  });

  it("does not stop an update from locking onto the one the row stores", async () => {
    const model = await accounts();
    const [id] = await model.insert({ password: "pw", secret: "s" });

    await model.update(id, Object.assign({ secret: "t" }, storedForm({})));

    const account = await model.get(id);
    expect(account?.secret).to.equal("t");
    expect(account?.testHash("password", "pw")).to.equal(true);
  });

  it("is not added to a row built from a table instance without one", () => {
    const account = fromPlainData({ name: "Ann" }, Account);

    expect(toDatabase(fromPlainData(account, Account))).to.not.have.property(
      "_internal",
    );
    expect(account).to.not.have.property("_internal");
  });

  it("is kept from a table instance", () => {
    const account = new Account();
    account.password = "pw";

    expect(fromPlainData(account, Account).testHash("password", "pw")).to.equal(
      true,
    );
  });
});
