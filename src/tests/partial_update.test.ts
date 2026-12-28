import { expect } from "chai";
import { Schema } from "@antelopejs/interface-database";
import { RegisterSchema } from "../database";
import { BasicDataModel } from "../model";
import { UpdateTime } from "../modifiers/autodate";
import { Encrypted, EncryptionModifier } from "../modifiers/encryption";
import { Hashed, HashModifier } from "../modifiers/hash";
import { getInternal } from "../modifiers/internal/records";
import { LocalizationModifier, Localized } from "../modifiers/localization";
import { RegisterTable } from "../schema";
import { Field, Table } from "../table";

const SCHEMA_ID = "partial-update-schema";
const SECRET_KEY = "0123456789abcdef0123456789abcdef";
const OVERLAP_ROUNDS = 20;

@RegisterTable("partial_update_notes", SCHEMA_ID)
class Note extends Table.with(EncryptionModifier) {
  @Field("string")
  declare title: string;

  @UpdateTime()
  @Field("date")
  declare updatedAt: Date;

  @Encrypted({ secretKey: SECRET_KEY })
  @Field("string")
  declare secret: string;

  @Encrypted({ secretKey: SECRET_KEY })
  @Field("string")
  declare other: string;
}

@RegisterTable("partial_update_accounts", SCHEMA_ID)
class Account extends Table.with(HashModifier) {
  declare _id: string;

  @Field("string")
  declare name: string;

  @Hashed({ algorithm: "sha256" })
  @Field("string")
  declare pin: string;

  @Hashed({ algorithm: "sha256" })
  @Field("string")
  declare token: string;
}

@RegisterTable("partial_update_pages", SCHEMA_ID)
class Page extends Table.with(EncryptionModifier, LocalizationModifier) {
  @Localized()
  @Field("string")
  declare title: string | Record<string, string>;

  @Encrypted({ secretKey: SECRET_KEY })
  @Field("string")
  declare secret: string;
}

@RegisterTable("partial_update_logs", SCHEMA_ID)
class Log extends Table.with(EncryptionModifier) {
  @Field("string")
  declare name: string;

  @UpdateTime()
  @Encrypted({ secretKey: SECRET_KEY })
  @Field("date")
  declare updatedAt: Date;

  @Encrypted({ secretKey: SECRET_KEY })
  @Field("string")
  declare secret: string;
}

const PageModel = BasicDataModel(Page, "partial_update_pages");
const LogModel = BasicDataModel(Log, "partial_update_logs");
const NoteModel = BasicDataModel(Note, "partial_update_notes");
const AccountModel = BasicDataModel(Account, "partial_update_accounts");

async function schemaInstance() {
  await RegisterSchema(SCHEMA_ID);
  const instance = Schema.get(SCHEMA_ID)?.instance();
  if (!instance) throw new Error("Partial update schema not found");
  return instance;
}

describe("Integration - partial update", () => {
  it("keeps modifier data on an update of another field", async () => {
    const model = new NoteModel(await schemaInstance());
    const [id] = await model.insert({ title: "First", secret: "kept" });

    await model.update(id, { title: "Second" });

    const note = await model.get(id);
    expect(note?.title).to.equal("Second");
    expect(note?.secret).to.equal("kept");
  });

  it("keeps the other encrypted field on an update of one", async () => {
    const model = new NoteModel(await schemaInstance());
    const [id] = await model.insert({ secret: "a", other: "kept" });

    await model.update(id, { secret: "b" });

    const note = await model.get(id);
    expect(note?.secret).to.equal("b");
    expect(note?.other).to.equal("kept");
  });

  it("keeps the other hashed field and the salt on an update by id", async () => {
    const model = new AccountModel(await schemaInstance());
    const [id] = await model.insert({ name: "Ann", pin: "1234", token: "abc" });
    const before = await model.get(id);
    if (!before) throw new Error("Inserted account not found");

    await model.update(id, { pin: "9999" });

    const account = await model.get(id);
    if (!account) throw new Error("Updated account not found");
    expect(account.testHash("pin", "9999")).to.equal(true);
    expect(account.testHash("token", "abc")).to.equal(true);
    expect(getInternal(account).meta).to.deep.equal(getInternal(before).meta);
  });

  it("keeps the other hashed field and the salt on an update by row", async () => {
    const model = new AccountModel(await schemaInstance());
    const [id] = await model.insert({ name: "Ann", pin: "1234", token: "abc" });
    const before = await model.get(id);
    if (!before) throw new Error("Inserted account not found");

    await model.update({ _id: id, pin: "9999" });

    const account = await model.get(id);
    if (!account) throw new Error("Updated account not found");
    expect(account.testHash("pin", "9999")).to.equal(true);
    expect(account.testHash("token", "abc")).to.equal(true);
    expect(getInternal(account).meta).to.deep.equal(getInternal(before).meta);
  });

  it("keeps the encrypted field on an update of every locale of another", async () => {
    const model = new PageModel(await schemaInstance());
    const page = PageModel.fromPlainData({ secret: "kept" });
    page.localize("en").title = "Hello";
    const [id] = await model.insert(page);

    await model.update(id, { title: { en: "Hi", fr: "Salut" } });

    const read = await model.get(id);
    expect(read?.secret).to.equal("kept");
    expect(read?.localize("fr").title).to.equal("Salut");
  });

  it("keeps the encrypted field when the update event writes another", async () => {
    const model = new LogModel(await schemaInstance());
    const [id] = await model.insert({ name: "First", secret: "kept" });

    await model.update(id, { name: "Second" });

    const log = await model.get(id);
    expect(log?.name).to.equal("Second");
    expect(log?.secret).to.equal("kept");
  });

  it("keeps both values of two overlapping updates", async () => {
    const instance = await schemaInstance();
    const notes = new NoteModel(instance);
    const accounts = new AccountModel(instance);

    for (let round = 0; round < OVERLAP_ROUNDS; round++) {
      const [noteId] = await notes.insert({ secret: "a", other: "a" });
      const [accountId] = await accounts.insert({ name: "Ann" });

      await Promise.all([
        notes.update(noteId, { secret: "b" }),
        notes.update(noteId, { other: "c" }),
        accounts.update(accountId, { pin: "1234" }),
        accounts.update(accountId, { token: "abc" }),
      ]);

      const note = await notes.get(noteId);
      const account = await accounts.get(accountId);
      if (!account) throw new Error("Updated account not found");
      expect([note?.secret, note?.other]).to.deep.equal(["b", "c"]);
      expect(account.testHash("pin", "1234")).to.equal(true);
      expect(account.testHash("token", "abc")).to.equal(true);
    }
  });

  it("updates no row for an id the table does not hold", async () => {
    const model = new AccountModel(await schemaInstance());

    const count = await model.update("missing-account", { pin: "9999" });

    expect(count).to.equal(0);
    expect(await model.get("missing-account")).to.equal(undefined);
  });
});
