import { expect } from "chai";
import { getTablesForSchema, RegisterTable } from "../schema";
import { Index, Table } from "../table";
import { DatumStaticMetadata, getMetadata } from "../common";
import { ContainerModifier } from "../modifiers/common";
import { LocalizationModifier } from "../modifiers/localization";

describe("Lookups by name - names shared with Object.prototype members", () => {
  it("answers no tables for a schema nothing registered", async () => {
    expect(getTablesForSchema("hasOwnProperty")).to.equal(undefined);
  });

  it("answers nothing for hasOwnProperty in a container modifier", async () => {
    expect(
      new ContainerModifier().unlock({ en: "x" }, "hasOwnProperty"),
    ).to.equal(undefined);
  });

  it("answers the stored hasOwnProperty entry of a container modifier", async () => {
    expect(
      new ContainerModifier().unlock(
        Object.fromEntries([["hasOwnProperty", "stored"]]),
        "hasOwnProperty",
      ),
    ).to.equal("stored");
  });

  it("falls back when a localized field is read in the locale hasOwnProperty", async () => {
    const modifier = new LocalizationModifier();
    Object.assign(modifier, { options: { fallbackLocale: "en" } });

    expect(modifier.unlock({ en: "Hello" }, "hasOwnProperty")).to.equal(
      "Hello",
    );
  });

  it("groups an index named hasOwnProperty", async () => {
    class Row extends Table {}
    Index()(Row.prototype, "hasOwnProperty");
    Index({ group: "hasOwnProperty" })(Row.prototype, "other");

    expect(getMetadata(Row, DatumStaticMetadata).indexes).to.deep.equal(
      Object.fromEntries([["hasOwnProperty", ["hasOwnProperty", "other"]]]),
    );
  });

  it("registers the tables of a schema named hasOwnProperty", async () => {
    class Row extends Table {}
    RegisterTable("rows", "hasOwnProperty")(Row);

    expect(getTablesForSchema("hasOwnProperty")).to.deep.equal({ rows: Row });
    expect(getTablesForSchema("hasOwnProperty-never-registered")).to.equal(
      undefined,
    );
  });
});
