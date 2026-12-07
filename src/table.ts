import assert from "node:assert";
import type {
  InstanceId,
  Table as QueryTable,
  SchemaInstance,
} from "@antelopejs/interface-database";
import type { FieldType } from "@antelopejs/interface-database/schema";
import {
  type Class,
  type ClassDecorator,
  MakePropertyDecorator,
} from "@antelopejs/interface-core/decorators";

import { MixinSymbol, type MixinType } from "./modifiers/common";
import { isSameOrSubclass, isString } from "./modifiers/internal/kinds";
import { fieldTypesByKey } from "./modifiers/internal/records";
import { type Constructible, DatumStaticMetadata, getMetadata } from "./common";
import { boundSchema, tableOf } from "./internal/bound-schema";

type UnionToIntersection<U> = (U extends any ? (k: U) => void : never) extends (
  k: infer I,
) => void
  ? I
  : never;

export const TableMetaSymbol = Symbol();
export const TableRefSymbol = Symbol();
export type ExtractTableMeta<T> = T extends { [TableMetaSymbol]: infer Meta }
  ? Meta extends object
    ? Meta
    : never
  : object;

export interface TableClass<
  Base = object,
  Args extends any[] = [],
  Meta extends object | undefined = undefined,
> {
  new (
    ...args: Args
  ): { _id: string } & Base &
    (Meta extends object ? { [TableMetaSymbol]: Meta } : object);

  with<
    This extends TableClass,
    T extends Constructible<{ [MixinSymbol]: Constructible }>[] = [],
  >(
    this: This,
    ...other: T
  ): TableClass<
    InstanceType<This> &
      UnionToIntersection<InstanceType<MixinType<InstanceType<T[number]>>>>,
    ConstructorParameters<This>,
    | ExtractTableMeta<InstanceType<This>>
    | ExtractTableMeta<InstanceType<T[number]>>
  >;

  table<This extends TableClass>(
    this: This,
    target?: TableTarget,
  ): QueryTable<InstanceType<This>>;
}

/**
 * Where {@link Table.table} opens the table: an instance id of the schema
 * the class is bound to, or a schema instance to take the table from.
 */
export type TableTarget = InstanceId | SchemaInstance<any>;

function isSchemaInstance(
  target: TableTarget | undefined,
): target is SchemaInstance<any> {
  return typeof target === "object" && target !== null;
}

function extendTable(Base: Class<Table>) {
  return class _internal_table extends Base {};
}

/**
 * Database Table superclass
 */
export class Table {
  declare _id: string;

  /**
   * Gets the AQL table this class describes.
   *
   * The class must be decorated with `@RegisterTable` and bound to its schema
   * by `RegisterSchema`, which the declaring module calls.
   *
   * @param target Instance id of the bound schema (default instance when
   * omitted), or a schema instance to take the table from
   * @returns AQL Table
   */
  public static table<This extends typeof Table>(
    this: This,
    target?: TableTarget,
  ): QueryTable<InstanceType<This>> {
    const metadata = getMetadata(this, DatumStaticMetadata);
    const tableName = metadata.tableName;
    assert(
      tableName,
      `${this.name} has no table name: decorate it with @RegisterTable`,
    );
    if (isSchemaInstance(target)) {
      return tableOf(target, tableName);
    }
    const schema = boundSchema(metadata);
    assert(
      schema,
      `${this.name} is not bound to a schema: call RegisterSchema("${metadata.schemaName}") in the module that declares it`,
    );
    return tableOf(schema.instance(target), tableName);
  }

  /**
   * Supplement the superclass with Modifier mixins.
   *
   * @param others List of Modifier mixin classes
   * @returns New superclass
   */
  public static with<
    This extends typeof Table,
    T extends Constructible<{ [MixinSymbol]: Constructible }>[] = [],
  >(
    this: This,
    ...others: T
  ): TableClass<
    InstanceType<This> &
      UnionToIntersection<InstanceType<MixinType<InstanceType<T[number]>>>>,
    ConstructorParameters<This>,
    | ExtractTableMeta<InstanceType<This>>
    | ExtractTableMeta<InstanceType<T[number]>>
  > {
    const c = extendTable(this);
    for (const mixin of others.flatMap((otherClass) => {
      const mixin = otherClass.prototype
        ? new otherClass()[MixinSymbol]
        : undefined;
      return mixin?.prototype ? [mixin] : [];
    })) {
      for (const key of Object.getOwnPropertyNames(mixin.prototype)) {
        if (key !== "constructor" && !Reflect.has(c.prototype, key)) {
          Object.defineProperty(c.prototype, key, {
            value: mixin.prototype[key],
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
      }
      for (const key of Object.getOwnPropertySymbols(mixin.prototype)) {
        if (!Reflect.has(c.prototype, key)) {
          Object.defineProperty(c.prototype, key, {
            value: mixin.prototype[key],
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
      }
    }
    type Combined = TableClass<
      InstanceType<This> &
        UnionToIntersection<InstanceType<MixinType<InstanceType<T[number]>>>>,
      ConstructorParameters<This>,
      | ExtractTableMeta<InstanceType<This>>
      | ExtractTableMeta<InstanceType<T[number]>>
    >;
    // SAFETY: c subclasses this and gets every mixin member the base lacks, so it has the instance type Combined computes from the mixin classes; the Object.defineProperty calls give TypeScript no way to derive it.
    return c as Combined;
  }
}

/**
 * Options of the {@link Index} decorator.
 */
export interface IndexOptions {
  /**
   * Index name for multi-field indexes.
   */
  group?: string;
  /**
   * Also keep this index fast for queries that run across all instances.
   *
   * Every index is always scoped to the instance; set this when the index is
   * also queried across instances. It never changes query results.
   * For a group, setting it on any field applies it to the whole group.
   */
  crossInstance?: boolean;
  /**
   * Refuse a second row of the instance with the same key: the write throws
   * `DuplicateKeyError` from `@antelopejs/interface-database`.
   *
   * For a group, setting it on any field makes the whole group's key unique.
   */
  unique?: boolean;
}

/**
 * Database Table Index decorator.
 *
 * Available options:
 * - `group`: Index name for multi-field indexes.
 * - `crossInstance`: Also keep the index fast for cross-instance queries.
 * - `unique`: Refuse two rows of the instance with the same key.
 *
 * @param options Options
 */
export const Index = MakePropertyDecorator(
  (target, propertyKey, options?: IndexOptions) => {
    const metadata = getMetadata(target.constructor, DatumStaticMetadata);
    assert(
      isString(propertyKey),
      `@Index on ${String(propertyKey)}: a database index names a field, never a symbol`,
    );
    const key = propertyKey;
    metadata.addIndex(
      key,
      options?.group || key,
      options?.crossInstance,
      options?.unique,
    );
  },
);

/**
 * Options of the {@link Field} decorator.
 */
export interface FieldOptions {
  /**
   * Mark the field as hidden from AI: tools that expose the model to an AI
   * read it from `DatumStaticMetadata.hiddenFromAi` and leave the field out.
   * It never changes what the database stores or what queries return.
   */
  hiddenFromAi?: boolean;
}

/**
 * Database Table Field type decorator.
 *
 * @param type The field's type.
 * @param options Options, such as `hiddenFromAi`.
 */
export const Field = MakePropertyDecorator(
  (target, propertyKey, type: FieldType, options?: FieldOptions) => {
    const metadata = getMetadata(target.constructor, DatumStaticMetadata);
    fieldTypesByKey(metadata)[propertyKey] = type;
    if (options?.hiddenFromAi) {
      metadata.hiddenFromAi.add(String(propertyKey));
    } else {
      metadata.hiddenFromAi.delete(String(propertyKey));
    }
  },
);

type AwaitableArray<T> = Promise<T | T[]> | T | T[];
/**
 * Database Table class decorator to create default data on table creation.
 *
 * @param generator Data generator, called with the table class registered
 * into the schema: the decorated class or a subclass of it
 */
export function Fixture<T extends typeof Table>(
  generator: (p: T) => AwaitableArray<Partial<InstanceType<T>>>,
): ClassDecorator<T> {
  return (target: T) => {
    getMetadata(target, DatumStaticMetadata).generator = (tableClass) => {
      assert(
        isSameOrSubclass(tableClass, target),
        `${tableClass.name} does not extend ${target.name}, whose fixture it inherited`,
      );
      return generator(tableClass);
    };
  };
}
