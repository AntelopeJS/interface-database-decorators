import assert from "node:assert";
import { isDeepStrictEqual } from "node:util";
import type * as DatabaseDev from "@antelopejs/interface-database";
import type { FieldType } from "@antelopejs/interface-database/schema";
import {
  type InstanceId,
  Schema,
  ValueProxy,
} from "@antelopejs/interface-database";
import {
  type RequestContext,
  SetParameterProvider,
} from "@antelopejs/interface-api";
import {
  type Class,
  MakeParameterAndPropertyDecorator,
} from "@antelopejs/interface-core/decorators";

import {
  fromDatabase,
  fromPlainData,
  ModifiersStaticMetadata,
  type StoredRow,
  toDatabase,
  triggerEvent,
} from "./modifiers/common";
import { isRecord } from "./modifiers/internal/kinds";
import { boundSchema, tableOf } from "./internal/bound-schema";
import {
  eventsByKey,
  type InternalRecord,
  isEmptyInternal,
  type ModifierState,
} from "./modifiers/internal/records";
import {
  type Constructible,
  DatumStaticMetadata,
  type DeepPartial,
  getMetadata,
  type PlainData,
} from "./common";

export type DataModel<T = any> = {
  /**
   * Schema the table class registers into with `@RegisterTable`; `undefined`
   * for a table class that does not.
   */
  readonly schemaName: string | undefined;
  readonly tableClass?: Constructible;
  new (database: DatabaseDev.SchemaInstance<any>): {
    readonly database: DatabaseDev.SchemaInstance<any>;
    readonly table: DatabaseDev.Table<T>;
  };
  fromDatabase(obj: any): T | undefined;
  fromPlainData(obj: PlainData<T> | T): T;
};

export type FieldError = { field: string; message: string };
export type ValidationResult =
  | { ok: true }
  | { ok: false; errors: FieldError[] };
export type ValidateInputOptions = { partial?: boolean };

type DecodeLeftLike = {
  _tag: "Left";
  left: Array<{ message?: string }>;
};
type DecodeRightLike = { _tag: "Right" };
type FieldCodec = Extract<FieldType, { decode: unknown }>;
type CodecLike = {
  decode(
    u: Parameters<FieldCodec["decode"]>[0],
  ): DecodeLeftLike | DecodeRightLike;
};

function isCodec(type: FieldType): type is CodecLike & FieldType {
  return (
    typeof type === "object" &&
    type !== null &&
    !Array.isArray(type) &&
    "decode" in type &&
    typeof type.decode === "function"
  );
}

/**
 * One key {@link BasicDataModel}'s `getBy` matches against an index: a value,
 * or a value proxy, as `Table.getAll` takes it.
 */
export type IndexKey = Exclude<
  Parameters<DatabaseDev.Table<object>["getAll"]>[0],
  unknown[]
>;

type InstanceIdProvider = (ctx: RequestContext) => InstanceId | undefined;

function isInstanceIdProvider(
  value: InstanceId | InstanceIdProvider | undefined,
): value is InstanceIdProvider {
  return typeof value === "function";
}

function decodeFieldError(field: string, result: DecodeLeftLike): FieldError {
  const message =
    result.left.map((e) => e.message).find(Boolean) ?? `invalid ${field}`;
  return { field, message };
}

/** Turns the rows a table read returns into instances of `dataType`. */
function rowReaders<T extends object>(dataType: Constructible<T>) {
  return {
    toInstance: (row: T | null) =>
      row ? fromDatabase(row, dataType) : undefined,
    toInstances: (rows: T[]) => rows.map((row) => fromDatabase(row, dataType)),
  };
}

/**
 * Utility Class factory to create a basic Data Model with 1 table.
 *
 * @param dataType Database Table class
 * @param tableName Table name in Database
 */
export function BasicDataModel<T extends object>(
  dataType: Constructible<T>,
  tableName?: string,
) {
  const metadata = getMetadata(dataType, DatumStaticMetadata);
  const resolvedName = tableName ?? metadata.tableName;
  assert(resolvedName, "tableName must be provided or set via @RegisterTable");
  const name: string = resolvedName;
  const schemaName = metadata.schemaName;
  const primaryKey = metadata.primary;
  const { toInstance, toInstances } = rowReaders(dataType);
  const Model = class Model {
    public static readonly schemaName: string | undefined = schemaName;
    /**
     * Table class this model was built from.
     */
    public static readonly tableClass: Constructible<T> = dataType;
    /**
     * Converts some plain data into an instance of the Table class.
     *
     * @param obj Plain data object containing the table fields
     * @returns Table class instance
     */
    public static fromPlainData(obj: PlainData<T> | T): T {
      return obj instanceof dataType ? obj : fromPlainData(obj, dataType);
    }

    /**
     * Converts an object acquired from the database into a Table class instance.
     *
     * @param obj Object resulting from a database get
     * @returns Table class instance
     */
    public static fromDatabase(obj: any) {
      return obj ? fromDatabase(obj, dataType) : undefined;
    }

    /**
     * Converts a Table class instance into an object fit to be inserted in the database.
     *
     * @param obj Table class instance
     * @returns Database-ready data
     */
    public static toDatabase(obj: PlainData<T> | T): StoredRow<T> {
      const instance = obj instanceof dataType ? obj : Model.fromPlainData(obj);
      return toDatabase(instance);
    }

    /**
     * Validates a plain object against every io-ts codec attached via `@Field`.
     * Pass `{ partial: true }` to skip fields not present on `obj` (patch semantics).
     */
    public static validate(
      obj: unknown,
      options?: ValidateInputOptions,
    ): ValidationResult {
      const fields = metadata.fields;
      const errors: FieldError[] = [];
      const partial = options?.partial === true;
      const record = isRecord(obj) ? obj : undefined;
      for (const [field, type] of Object.entries(fields)) {
        if (!isCodec(type)) continue;
        if (partial && (!record || !Object.hasOwn(record, field))) continue;
        const result = type.decode(record?.[field]);
        if (result._tag === "Left") {
          errors.push(decodeFieldError(field, result));
        }
      }
      return errors.length === 0 ? { ok: true } : { ok: false, errors };
    }

    /**
     * AQL Table reference.
     */
    public readonly table: DatabaseDev.Table<T>;

    constructor(public readonly database: DatabaseDev.SchemaInstance<any>) {
      this.table = tableOf(database, name);
    }

    /**
     * Get a single element from the table using its primary key.
     *
     * @param id Primary key value
     * @returns Table class instance
     */
    public get(id: string) {
      return this.table.get(id).run().then(toInstance);
    }

    /**
     * Get multiple elements from the table using a given index.
     *
     * @param index Index name
     * @param keys Index value(s)
     * @returns Array of Table class instances.
     */
    public getBy(index: Extract<keyof T, string>, ...keys: IndexKey[]) {
      const keyed = keys.length === 1 ? keys[0] : keys;
      return this.table.getAll(keyed, index).run().then(toInstances);
    }

    /**
     * Get all the elements from the table.
     *
     * @returns Array of Table class instances.
     */
    public getAll() {
      return this.table.run().then(toInstances);
    }

    /**
     * Insert some data into the table.
     *
     * @param obj Table class instance or plain data
     * @param options Insert options
     * @returns Insert result
     */
    public async insert(
      obj: DeepPartial<T> | Array<DeepPartial<T>>,
      options?: ValidateOptions,
    ) {
      if (options?.validate) {
        const entries = Array.isArray(obj) ? obj : [obj];
        const allErrors: FieldError[] = [];
        for (const entry of entries) {
          const result = Model.validate(entry);
          if (!result.ok) allErrors.push(...result.errors);
        }
        if (allErrors.length > 0) throw makeValidationError(allErrors);
      }
      const converter = (entry: DeepPartial<T>) => {
        const instance = Model.fromPlainData(entry);
        triggerEvent(instance, "insert");
        return toDatabase(instance);
      };
      return this.table
        .insert(Array.isArray(obj) ? obj.map(converter) : converter(obj))
        .run();
    }

    /**
     * Updates a single element in the table.
     *
     * @param id Primary key value
     * @param obj Table class instance or plain data
     * @param options Update options
     * @returns Update result
     */
    public update(
      id: string,
      obj: DeepPartial<T>,
      options?: ValidateOptions,
    ): Promise<number>;
    public update(
      obj: DeepPartial<T> & KeyedRow,
      options?: ValidateOptions,
    ): Promise<number>;
    public async update(...args: UpdateArgs<T>) {
      const parsed = parseUpdateArgs(args);
      if (parsed.options?.validate) {
        const result = Model.validate(parsed.data, { partial: true });
        if (!result.ok) throw makeValidationError(result.errors);
      }
      const id = parsed.id ?? parsed.data[primaryKey];
      assert(id !== undefined, "Missing primary key in object update.");
      const lockedOnto = (stored?: InternalRecord) => {
        const instance = Model.fromPlainData(
          stored
            ? Object.assign({ _internal: structuredClone(stored) }, parsed.data)
            : parsed.data,
        );
        triggerEvent(instance, "update");
        return withoutEmptyInternal(toDatabase(instance));
      };
      if (!locksOntoRow(dataType, parsed.data)) {
        return this.table.get(id).update(lockedOnto()).run();
      }
      const row = tableOf<InternalRow>(this.database, name).get(id);
      return updateLocked(row, lockedOnto);
    }

    /**
     * Delete an element from the table.
     *
     * @param id Primary key value
     * @returns Delete result
     */
    public delete(id: string) {
      return this.table.get(id).delete().run();
    }
  };
  return Model;
}

const modelCache = new Map<
  Class,
  Map<string | symbol, InstanceType<DataModel>>
>();

const UNDEFINED_INSTANCE_KEY = Symbol("undefined-instance");

function cacheKeyOf(instanceId: InstanceId | undefined): string | symbol {
  if (instanceId === undefined) return UNDEFINED_INSTANCE_KEY;
  return instanceId;
}

export type ValidateOptions = { validate?: boolean };

/**
 * Whether a patch locks onto the modifier state the row stores: it brings none
 * of its own and sets a modified field, itself or through the `update` event.
 */
function locksOntoRow<T extends object>(
  dataType: Constructible<T>,
  data: DeepPartial<T>,
) {
  const metadata = getMetadata(dataType, ModifiersStaticMetadata);
  const written = [
    ...Object.keys(data),
    ...(eventsByKey(metadata).get("update") ?? []).map(([field]) => field),
  ];
  return (
    !(data instanceof dataType) &&
    !Object.hasOwn(data, "_internal") &&
    written.some((field) => Object.hasOwn(metadata.fields, field))
  );
}

type InternalRow = { _internal?: InternalRecord };

/** The entries of `after` that `before` does not hold as they are. */
function changedEntries<V>(
  after: Record<string, V>,
  before: Record<string, V>,
) {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) =>
        !Object.hasOwn(before, key) || !isDeepStrictEqual(value, before[key]),
    ),
  );
}

/**
 * Writes a patch locked onto the modifier state the row stores, so the row
 * keeps its other locked values and its modifier state, such as a salt. The
 * database merges what the patch changed into what the row holds at the write,
 * so an update of another field that lands after the read is kept.
 *
 * The state a row holds wins over the one a patch creates, such as a first
 * salt. A patch that locked with a state the row did not take locks again.
 */
async function updateLocked(
  row: DatabaseDev.SingleSelection<InternalRow>,
  lockedOnto: (stored: InternalRecord) => InternalRow,
): Promise<number> {
  const stored = (await row.run())?._internal ?? { meta: {}, data: {} };
  const { _internal: locked = { meta: {}, data: {} }, ...plain } =
    lockedOnto(stored);
  if (isDeepStrictEqual(locked, stored)) {
    return row.update(plain).run();
  }
  const count = await row
    .update((current) => ({
      ...plain,
      _internal: mergedInternal(
        current.key("_internal").cast<InternalRecord>(),
        locked,
        stored,
      ),
    }))
    .run();
  const created = Object.entries(locked.meta).filter(
    ([id]) => !Object.hasOwn(stored.meta, id),
  );
  if (created.length === 0) return count;
  const held = (await row.run())?._internal?.meta;
  return held && created.some(([id, state]) => !holdsState(held[id], state))
    ? updateLocked(row, lockedOnto)
    : count;
}

/** The modifier state to write: what the row holds, with what changed from `stored` to `locked`. */
function mergedInternal(
  row: DatabaseDev.ValueProxy<InternalRecord>,
  locked: InternalRecord,
  stored: InternalRecord,
) {
  const meta = row.key("meta").default({}).cast<InternalRecord["meta"]>();
  const data = row.key("data").default({}).cast<InternalRecord["data"]>();
  const states = Object.entries(locked.meta).map(([id, state]) => [
    id,
    ValueProxy.constant(state)
      .merge(meta.key(id).default({}))
      .merge(
        Object.hasOwn(stored.meta, id)
          ? changedEntries(state, stored.meta[id])
          : {},
      ),
  ]);
  const values = changedEntries(locked.data, stored.data);
  return {
    meta: meta.merge(Object.fromEntries(states)),
    data: Object.values(values).includes(undefined)
      ? {
          ...Object.fromEntries(
            Object.keys(stored.data).map((field) => [
              field,
              data.key(field).default(null),
            ]),
          ),
          ...values,
        }
      : data.merge(values),
  };
}

/** Whether the state a row holds has every value of `state`. A database stores `undefined` as `null` or not at all. */
function holdsState(held: ModifierState | undefined, state: ModifierState) {
  return Object.entries(state).every(([key, value]) =>
    isDeepStrictEqual(held?.[key] ?? null, value ?? null),
  );
}

/** The part of a row an update without an id finds the row by. */
type KeyedRow = Record<DatumStaticMetadata["primary"], string>;

type ParsedUpdate<T> =
  | { id: string; data: DeepPartial<T>; options?: ValidateOptions }
  | {
      id?: undefined;
      data: DeepPartial<T> & KeyedRow;
      options?: ValidateOptions;
    };

/**
 * Leaves out an empty `_internal`, as a modifier event creates it: writing it
 * would erase what the row stores there.
 */
function withoutEmptyInternal<R extends InternalRow>(record: R) {
  if (record._internal && isEmptyInternal(record._internal)) {
    delete record._internal;
  }
  return record;
}

function makeValidationError(errors: FieldError[]): Error {
  const summary = errors.map((e) => `${e.field} (${e.message})`).join(", ");
  return Object.assign(new Error(`validation failed: ${summary}`), { errors });
}

type IdUpdateArgs<T> = [
  id: string,
  data: DeepPartial<T>,
  options?: ValidateOptions,
];
type ObjectUpdateArgs<T> = [
  data: DeepPartial<T> & KeyedRow,
  options?: ValidateOptions,
];
type UpdateArgs<T> = IdUpdateArgs<T> | ObjectUpdateArgs<T>;

function isIdUpdate<T>(args: UpdateArgs<T>): args is IdUpdateArgs<T> {
  return typeof args[0] === "string";
}

function parseUpdateArgs<T>(args: UpdateArgs<T>): ParsedUpdate<T> {
  if (isIdUpdate(args)) {
    const [id, data, options] = args;
    return { id, data, options };
  }
  const [data, options] = args;
  return { data, options };
}

function schemaOf(cl: DataModel): Schema<any> {
  if (!cl.tableClass) {
    const schema =
      cl.schemaName === undefined
        ? undefined
        : Schema.list().get(cl.schemaName);
    assert(schema, `Schema not found for '${cl.schemaName}'`);
    return schema;
  }
  const schema = boundSchema(getMetadata(cl.tableClass, DatumStaticMetadata));
  assert(
    schema,
    `${cl.tableClass.name} is not bound to a schema: call RegisterSchema("${cl.schemaName}") in the module that declares it`,
  );
  return schema;
}

export function GetModel<M extends InstanceType<DataModel>>(
  cl: DataModel & Class<M>,
  instanceId?: InstanceId,
): M {
  if (!modelCache.has(cl)) {
    modelCache.set(cl, new Map());
  }
  const cache = modelCache.get(cl);
  assert(cache);
  const key = cacheKeyOf(instanceId);
  const cached = cache.get(key);
  if (cached instanceof cl) {
    return cached;
  }
  const model = new cl(schemaOf(cl).instance(instanceId));
  cache.set(key, model);
  return model;
}

export const Model = MakeParameterAndPropertyDecorator(
  (
    target,
    key,
    index,
    cl: DataModel & Class<InstanceType<DataModel>>,
    instanceIdOrCallback?:
      | InstanceId
      | ((ctx: RequestContext) => InstanceId | undefined),
  ) => {
    if (isInstanceIdProvider(instanceIdOrCallback)) {
      SetParameterProvider(target, key, index, (ctx: RequestContext) => {
        return GetModel(cl, instanceIdOrCallback(ctx));
      });
    } else {
      SetParameterProvider(target, key, index, () =>
        GetModel(cl, instanceIdOrCallback),
      );
    }
  },
);
