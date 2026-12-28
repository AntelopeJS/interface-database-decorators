import { expect } from "chai";
import { Field, Table } from "../../table";
import {
  attachModifier,
  fromPlainData,
  toDatabase,
  triggerEvent,
} from "../../modifiers/common";
import {
  AutoDateModifier,
  CreationTime,
  UpdateTime,
} from "../../modifiers/autodate";

describe("Modifiers - autodate", () => {
  it("handles decorators through events", async () => {
    class TestTable extends Table {
      @CreationTime()
      @Field("date")
      declare createdAt: Date;

      @UpdateTime()
      @Field("date")
      declare updatedAt: Date;
    }

    const instance = new TestTable();
    triggerEvent(instance, "insert");

    expect(instance.createdAt).to.be.an.instanceOf(Date);
    expect(instance.updatedAt).to.be.an.instanceOf(Date);

    const insertedUpdateDate = instance.updatedAt;
    triggerEvent(instance, "update");

    expect(instance.createdAt).to.equal(undefined);
    expect(instance.updatedAt).to.be.an.instanceOf(Date);
    expect(instance.updatedAt).to.not.equal(insertedUpdateDate);
  });
  it("omits creation date from update database payloads", async () => {
    class TestTable extends Table {
      @CreationTime()
      @Field("date")
      declare createdAt: Date;

      @UpdateTime()
      @Field("date")
      declare updatedAt: Date;
    }

    const inserted = fromPlainData({}, TestTable);
    triggerEvent(inserted, "insert");
    const insertPayload = toDatabase(inserted);

    expect(insertPayload.createdAt).to.be.an.instanceOf(Date);
    expect(insertPayload.updatedAt).to.be.an.instanceOf(Date);

    const updated = fromPlainData({ createdAt: new Date(0) }, TestTable);
    triggerEvent(updated, "update");
    const updatePayload = toDatabase(updated);

    expect(updatePayload).to.not.have.property("createdAt");
    expect(updatePayload.updatedAt).to.be.an.instanceOf(Date);
  });
});

describe("Modifiers - events of a modifier subclass", () => {
  it("runs the event methods it inherits", () => {
    class AuditDateModifier extends AutoDateModifier {}
    class Row extends Table {
      declare createdAt?: Date;
    }
    attachModifier(Row, AuditDateModifier, "createdAt", { type: "created" });
    const row = new Row();

    triggerEvent(row, "insert");

    expect(row.createdAt).to.be.an.instanceOf(Date);
  });

  it("runs only its own method for an event it overrides", () => {
    class EpochModifier extends AutoDateModifier {
      public override insert<F extends string>(
        object: Partial<Record<F, Date>>,
        field: F,
      ) {
        object[field] = new Date(0);
      }
    }
    class Row extends Table {
      declare createdAt?: Date;
    }
    attachModifier(Row, EpochModifier, "createdAt", { type: "created" });
    const row = new Row();

    triggerEvent(row, "insert");

    expect(row.createdAt?.getTime()).to.equal(0);
  });
});
