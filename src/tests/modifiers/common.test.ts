import { expect } from "chai";
import { Field, Table } from "../../table";
import {
  attachModifier,
  ContainerModifier,
  getModifiedFields,
  OneWayModifier,
  TwoWayModifier,
} from "../../modifiers/common";

describe("Modifiers - common", () => {
  it("creates container modifier", async () => {
    class TestContainer extends ContainerModifier {}

    const mod = new TestContainer();

    const data1 = mod.lock(undefined, "val", "key1");
    expect(data1).to.deep.equal({ key1: "val" });

    const data2 = mod.lock(data1, "val2", "key2");
    expect(data2).to.deep.equal({ key1: "val", key2: "val2" });

    const result = mod.unlock(data2, "key1");
    expect(result).to.equal("val");
  });
  it("stores nothing and finds nothing under no key", async () => {
    const mod = new ContainerModifier();

    expect(mod.lock(undefined, "v", undefined)).to.deep.equal({});
    expect(mod.lock({ en: "x" }, "v", undefined)).to.deep.equal({ en: "x" });
    expect(mod.unlock({ undefined: "v" }, undefined)).to.equal(undefined);
  });
  it("passes options to modifier via attachModifier()", async () => {
    interface Opts {
      suffix: string;
    }

    class SuffixModifier extends OneWayModifier<string> {
      declare public options: Opts;
      public readonly autolock = true;
      lock(_: string | undefined, value: string): string {
        return `${String(value)}${this.options.suffix}`;
      }
    }
    class TestTable extends Table {
      @Field("string")
      declare name: string;
    }

    attachModifier(TestTable, SuffixModifier, "name", { suffix: "_suffix" });
    const row = new TestTable();
    row.name = "hello";
    expect(row.name).to.equal("hello_suffix");
  });
});

describe("Modifiers - common", () => {
  it("attaches multiple modifiers on same field", async () => {
    class Prefix extends OneWayModifier<string> {
      declare public options: { prefix: string };
      lock(_: string | undefined, value: string): string {
        return `${this.options.prefix}${String(value)}`;
      }
    }

    class Suffix extends TwoWayModifier<string> {
      declare public options: { suffix: string };
      lock(_: string | undefined, value: string): string {
        return `${String(value)}${this.options.suffix}`;
      }

      unlock(lockedValue: string): string {
        return lockedValue.replace(this.options.suffix, "");
      }
    }

    class TestTable extends Table {
      @Field("string")
      name!: string;
    }

    attachModifier(TestTable, Prefix, "name", { prefix: "pre_" });
    expect(() => {
      attachModifier(TestTable, Suffix, "name", { suffix: "_suffix" });
    }).to.throw(/please review your ordering/);
  });
  it("throws if adding OneWayModifier after another OneWayModifier", async () => {
    class Mod1 extends OneWayModifier<string, []> {
      lock(_: string | undefined, val: string): string {
        return `#${String(val)}`;
      }
    }

    class Mod2 extends OneWayModifier<string, []> {
      lock(_: string | undefined, val: string): string {
        return `@${String(val)}`;
      }
    }

    class TestTable extends Table {
      @Field("string")
      name!: string;
    }

    attachModifier(TestTable, Mod1, "name", {});
    expect(() => {
      attachModifier(TestTable, Mod2, "name", {});
    }).to.throw(/already has a One-Way Modifier/);
  });
  it("gets modified fields", async () => {
    class TestMod extends OneWayModifier<string, []> {
      lock(_: string | undefined, v: string): string {
        return `mod_${String(v)}`;
      }
    }

    class TestTable extends Table {
      @Field("string")
      name!: string;
      @Field("number")
      age!: number;
    }

    attachModifier(TestTable, TestMod, "name", { prefix: "mod" });
    const row = new TestTable();
    const fields = getModifiedFields(row, TestMod);
    expect(fields).to.deep.equal(["name"]);
  });
});
