import { expect } from "chai";
import { Schema } from "@antelopejs/interface-database";
import { RegisterTable } from "../schema";
import { RegisterSchema } from "../database";
import { BasicDataModel, GetModel } from "../model";
import { Field, Fixture, Index, Table } from "../table";

import { asFieldType, numberCodec } from "./codec_helpers";

describe("Database - initialization", () => {
  it("creates a schema", async () => {
    @RegisterTable("test_table", "test-new-schema")
    class _TestTable extends Table {
      declare name: string;
    }

    await RegisterSchema("test-new-schema");

    const schema = Schema.list().get("test-new-schema");
    expect(schema).to.not.equal(undefined);
  });
  it("creates tables with default primary key", async () => {
    @RegisterTable("pk_table", "test-pk-schema")
    class _TestTable extends Table {
      declare name: string;
    }

    await RegisterSchema("test-pk-schema");

    const schema = Schema.list().get("test-pk-schema");
    expect(schema).to.not.equal(undefined);
  });
  it("creates tables with indexes", async () => {
    @RegisterTable("idx_table", "test-idx-schema")
    class _TestTable extends Table {
      @Index()
      declare name: string;

      @Index()
      declare email: string;
    }

    await RegisterSchema("test-idx-schema");

    const schema = Schema.list().get("test-idx-schema");
    expect(schema).to.not.equal(undefined);
  });
  it("creates tables with grouped indexes", async () => {
    @RegisterTable("grp_table", "test-grp-schema")
    class _TestTable extends Table {
      @Index({ group: "user_search" })
      declare name: string;

      @Index({ group: "user_search" })
      declare email: string;

      @Index({ group: "age_range" })
      declare age: number;
    }

    await RegisterSchema("test-grp-schema");

    const schema = Schema.list().get("test-grp-schema");
    expect(schema).to.not.equal(undefined);
  });
  it("marks a single-field index as cross-instance", async () => {
    @RegisterTable("cross_single", "test-cross-single-schema")
    class _TestTable extends Table {
      @Index({ crossInstance: true })
      declare email: string;

      @Index()
      declare name: string;
    }

    await RegisterSchema("test-cross-single-schema");

    const indexes = getIndexDefinitions(
      "test-cross-single-schema",
      "cross_single",
    );
    expect(indexes).to.deep.equal({
      email: { fields: undefined, crossInstance: true },
      name: { fields: undefined },
    });
  });
  it("marks a group index as cross-instance when one member sets it", async () => {
    @RegisterTable("cross_group", "test-cross-group-schema")
    class _TestTable extends Table {
      @Index({ group: "user_search" })
      declare name: string;

      @Index({ group: "user_search", crossInstance: true })
      declare email: string;

      @Index({ group: "age_range" })
      declare age: number;
    }

    await RegisterSchema("test-cross-group-schema");

    const indexes = getIndexDefinitions(
      "test-cross-group-schema",
      "cross_group",
    );
    expect(indexes).to.deep.equal({
      user_search: { fields: ["name", "email"], crossInstance: true },
      age_range: { fields: ["age"] },
    });
  });
  it("marks a group index as unique when one member sets it", async () => {
    @RegisterTable("unique_group", "test-unique-group-schema")
    class _TestTable extends Table {
      @Index({ unique: true })
      declare slug: string;

      @Index({ group: "full_name" })
      declare lastName: string;

      @Index({ group: "full_name", unique: true })
      declare firstName: string;

      @Index()
      declare age: number;
    }

    await RegisterSchema("test-unique-group-schema");

    const indexes = getIndexDefinitions(
      "test-unique-group-schema",
      "unique_group",
    );
    expect(indexes).to.deep.equal({
      slug: { fields: undefined, unique: true },
      full_name: { fields: ["lastName", "firstName"], unique: true },
      age: { fields: undefined },
    });
  });
});

describe("Database - initialization", () => {
  it("leaves index definitions unchanged without crossInstance", async () => {
    @RegisterTable("cross_none", "test-cross-none-schema")
    class _TestTable extends Table {
      @Index()
      declare name: string;

      @Index({ group: "user_search" })
      declare email: string;
    }

    await RegisterSchema("test-cross-none-schema");

    const indexes = getIndexDefinitions("test-cross-none-schema", "cross_none");
    expect(indexes).to.deep.equal({
      name: { fields: undefined },
      user_search: { fields: ["email"] },
    });
    const hasCrossInstanceKey = Object.values(indexes).some(
      (index) => "crossInstance" in index,
    );
    expect(hasCrossInstanceKey).to.equal(false);
  });
  it("creates tables with fixture data", async () => {
    const testData = [
      { id: "1", name: "Test User 1" },
      { id: "2", name: "Test User 2" },
    ];

    @Fixture(() => testData)
    @RegisterTable("fixture_table", "test-fixture-schema")
    class _TestTable extends Table {
      declare name: string;
    }

    await RegisterSchema("test-fixture-schema");

    const schema = Schema.list().get("test-fixture-schema");
    if (!schema) throw new Error("Schema not found");
    const result = await schema.instance().table("fixture_table").run();
    for (const val of result) {
      delete val._id;
      delete val._instance;
    }
    const sortById = (a: { id: string }, b: { id: string }) =>
      a.id.localeCompare(b.id);
    expect(result.sort(sortById)).to.deep.equal(testData.sort(sortById));
  });
  it("adds no fixture row to a table that holds one", async () => {
    let calls = 0;
    @Fixture(() => [{ _id: `row-${++calls}` }])
    @RegisterTable("fixture_rerun", "test-fixture-rerun-schema")
    class _TestTable extends Table {}

    await RegisterSchema("test-fixture-rerun-schema");
    await RegisterSchema("test-fixture-rerun-schema");

    const schema = Schema.list().get("test-fixture-rerun-schema");
    if (!schema) throw new Error("Schema not found");
    const rows = await schema.instance().table("fixture_rerun").run();
    expect(rows).to.have.length(1);
  });

  it("handles multiple tables", async () => {
    @RegisterTable("users", "test-multi-table-schema")
    class _UserTable extends Table {
      @Index()
      declare email: string;

      declare name: string;
    }

    @RegisterTable("products", "test-multi-table-schema")
    class _ProductTable extends Table {
      @Index()
      declare name: string;

      declare price: number;
    }

    await RegisterSchema("test-multi-table-schema");

    const schema = Schema.list().get("test-multi-table-schema");
    expect(schema).to.not.equal(undefined);
  });
  it("binds a table class registered after RegisterSchema ran to that schema (module hot reload)", async () => {
    @RegisterTable("late_items", "test-late-schema")
    class _Declared extends Table {
      declare name: string;
    }

    await RegisterSchema("test-late-schema");

    @RegisterTable("late_items", "test-late-schema")
    class Reloaded extends Table {
      declare name: string;
    }

    const model = GetModel(BasicDataModel(Reloaded), "late-instance");
    expect(model.database.build()[0]).to.deep.include({
      stage: "schema",
      options: { id: "test-late-schema" },
    });
    expect(Reloaded.table().build()[0]).to.deep.include({
      stage: "schema",
      options: { id: "test-late-schema" },
    });
  });
  it("populates TableDefinition.fields from @Field declarations", async () => {
    @RegisterTable("orders", "test-fields-schema")
    class _Order extends Table {
      @Field("string")
      declare status: string;

      @Field(asFieldType(numberCodec))
      declare total: number;

      declare untyped: string;
    }
    await RegisterSchema("test-fields-schema");
    const schema = Schema.list().get("test-fields-schema");
    if (!schema) throw new Error("Schema not found");
    const fields = schema.definition.orders.fields;
    expect(fields.status).to.equal("string");
    expect(fields.total).to.equal(numberCodec);
    expect("untyped" in fields).to.equal(false);
  });
});

function getIndexDefinitions(schemaId: string, tableName: string) {
  const schema = Schema.list().get(schemaId);
  if (!schema) throw new Error("Schema not found");
  if (!Object.hasOwn(schema.definition, tableName))
    throw new Error("Table not found");
  return schema.definition[tableName].indexes;
}

describe("Database - fixture race", () => {
  it("writes one row when two processes register an id-less fixture at once", async () => {
    @Fixture(() => [{ name: "Only row" }])
    @RegisterTable("fixture_race_no_id", "test-fixture-race-no-id")
    class _TestTable extends Table {
      declare name: string;
    }

    await Promise.all([
      RegisterSchema("test-fixture-race-no-id"),
      RegisterSchema("test-fixture-race-no-id"),
    ]);

    const schema = Schema.list().get("test-fixture-race-no-id");
    if (!schema) throw new Error("Schema not found");
    expect(
      await schema.instance().table("fixture_race_no_id").run(),
    ).to.have.length(1);
  });
  it("does not fail the process that loses a fixture insert", async () => {
    @Fixture(() => [{ _id: "only-row", name: "Only row" }])
    @RegisterTable("fixture_race_id", "test-fixture-race-id")
    class _TestTable extends Table {
      declare name: string;
    }

    await Promise.all([
      RegisterSchema("test-fixture-race-id"),
      RegisterSchema("test-fixture-race-id"),
    ]);

    const schema = Schema.list().get("test-fixture-race-id");
    if (!schema) throw new Error("Schema not found");
    expect(
      await schema.instance().table("fixture_race_id").run(),
    ).to.have.length(1);
  });
  it("inserts its fixtures into a schema defined again under its id", async () => {
    @Fixture(() => [{ _id: "kept-row", name: "Kept row" }])
    @RegisterTable("fixture_redefined", "test-fixture-redefined")
    class _TestTable extends Table {
      declare name: string;
    }
    const registration = RegisterSchema("test-fixture-redefined");
    const registered = Schema.list().get("test-fixture-redefined");
    if (!registered) throw new Error("Schema not found");
    const redefined = new Schema(
      "test-fixture-redefined",
      registered.definition,
    );
    await registration;

    expect(
      await redefined.instance().table("fixture_redefined").run(),
    ).to.have.length(1);
  });
  it("inserts the rows after one the database refuses because it is there", async () => {
    @Fixture(() => [
      { _id: "first", name: "First" },
      { _id: "first", name: "Again" },
      { _id: "last", name: "Last" },
    ])
    @RegisterTable("fixture_partial", "test-fixture-partial")
    class _TestTable extends Table {
      declare name: string;
    }

    await RegisterSchema("test-fixture-partial");

    const rows = await _TestTable.table().run();
    expect(rows.map(({ _id }) => _id).sort()).to.deep.equal(["first", "last"]);
  });
  it("rejects when the database refuses a fixture row it does not hold", async () => {
    @Fixture(() => [
      { _id: "first", slug: "same" },
      { _id: "second", slug: "same" },
    ])
    @RegisterTable("fixture_refused", "test-fixture-refused")
    class _TestTable extends Table {
      @Index({ unique: true })
      declare slug: string;
    }

    const outcome = await RegisterSchema("test-fixture-refused").then(
      () => "resolved",
      () => "rejected",
    );

    expect(outcome).to.equal("rejected");
  });
  it("rejects when a fixture fails and the schema was not registered again", async () => {
    @Fixture(() => {
      throw new Error("fixture failed");
    })
    @RegisterTable("fixture_failure", "test-fixture-failure")
    class _TestTable extends Table {
      declare name: string;
    }

    const registration = RegisterSchema("test-fixture-failure").then(
      () => "resolved",
      (error: unknown) => (error instanceof Error ? error.message : "other"),
    );

    expect(await registration).to.equal("fixture failed");
  });
});
