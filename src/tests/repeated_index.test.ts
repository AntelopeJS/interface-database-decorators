import { expect } from "chai";
import { RegisterTable } from "../schema";
import { RegisterSchema } from "../database";
import { BasicDataModel, GetModel } from "../model";
import { Field, Index, Table } from "../table";

describe("Integration - an index declared again in a subclass", () => {
  it("finds a row by the index", async () => {
    class Contact extends Table {
      @Index() @Field("string") declare email: string;
    }
    @RegisterTable("customers", "integration-repeated-index")
    class Customer extends Contact {
      @Index() @Field("string") declare email: string;
    }
    await RegisterSchema("integration-repeated-index");
    const customers = GetModel(BasicDataModel(Customer));
    const [id] = await customers.insert({ email: "a@example.com" });

    const found = await customers.getBy("email", "a@example.com");

    expect(found.map(({ _id }) => _id)).to.deep.equal([id]);
  });
});
