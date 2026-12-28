import { expect } from "chai";
import { DatumStaticMetadata, type DeepPartial, getMetadata } from "../common";

interface TestType {
  name: string;
  age: number;
  address: {
    street: string;
    city: string;
  };
  hobbies: string[];
}

const _partial: DeepPartial<TestType> = {
  name: "John",
  address: {
    street: "Main St",
  },
  hobbies: ["reading"],
};

describe("Common - metadata", () => {
  it("creates metadata with default values", async () => {
    const metadata = new DatumStaticMetadata();

    expect(metadata.indexes).to.deep.equal({});
    expect(metadata.generator).to.equal(undefined);
  });
  it("retrieves existing metadata", async () => {
    class TestClass {}
    const metadata1 = getMetadata(TestClass, DatumStaticMetadata);
    const metadata2 = getMetadata(TestClass, DatumStaticMetadata);

    expect(metadata1).to.equal(metadata2);
  });
});
