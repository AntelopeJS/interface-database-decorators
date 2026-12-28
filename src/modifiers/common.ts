import type * as DatabaseDev from "@antelopejs/interface-database";
import type { WriteValue } from "@antelopejs/interface-database/common";

import {
  type Constructible,
  getMetadata,
  type MetadataTarget,
  type PlainData,
  type PlainRow,
} from "../common";
import {
  ignoredEventNames,
  isEventHandler,
  isLocking,
  isObjectLike,
  isOnlyEvents,
  isTwoWay,
  isWriteOnly,
  methodNamesOf,
  prototypeOf,
} from "./internal/kinds";
import {
  assertModifiableField,
  assignableFields,
  copyModifierLists,
  dataByKey,
  eventsByKey,
  fieldsByKey,
  floatingByKey,
  floatingOf,
  getInternal,
  type InternalHolder,
  type InternalRecord,
  lockedValues,
  type ModifierState,
  newModifiedField,
  NO_VALUE,
  unlockArgsOf,
  withRef,
} from "./internal/records";

export {
  ContainerModifier,
  MixinSymbol,
  type MixinType,
  Modifier,
  OneWayModifier,
  TwoWayModifier,
} from "./internal/classes";
import {
  type Modifier,
  type OneWayModifier,
  type TwoWayModifier,
} from "./internal/classes";

/**
 * A table row as the database stores it: the fields of `T` that are set, with
 * no prototype, and its modified fields locked in `_internal` instead of at the
 * top level.
 */
export type StoredRow<T> = Partial<T> & InternalHolder;

/**
 * A modifier method run for an event of the table instance (`insert`,
 * `toDatabase`, ...), with the modifier as `this`.
 */
export type ModifierEvent = (
  this: Modifier,
  object: { constructor: Function },
  field: PropertyKey,
  ...args: unknown[]
) => void;

interface ModifiedField {
  id: string;
  modifier: Modifier;
  metaRef: { _ref: ModifierState | undefined };
}

export class ModifiersStaticMetadata {
  public static key = Symbol.for(
    "@antelopejs/interface-database-decorators/ModifiersStaticMetadata@1",
  );

  /**
   * The metadata of a subclass of a table: a copy of its parent's lists, so
   * modifiers attached on the subclass never reach the parent or its siblings.
   */
  public static inherit(parent: ModifiersStaticMetadata) {
    return copyModifierLists(new ModifiersStaticMetadata(), parent);
  }

  public fields: Record<string, Array<ModifiedField>> = {};

  public events = new Map<
    string,
    Array<[field: string, modified: ModifiedField, handler: ModifierEvent]>
  >();
}

export class ModifiersDynamicMetadata {
  public static key = Symbol.for(
    "@antelopejs/interface-database-decorators/ModifiersDynamicMetadata@1",
  );

  staticMeta: ModifiersStaticMetadata;
  /**
   * Values assigned to a field before its modifiers could lock them, by field
   * name. Reads return them; `unlock` and `lock` assign them again.
   */
  floating: Record<string, WriteValue> = {};
  /**
   * The arguments each modifier of a field was unlocked or locked with, by
   * field name, then by modifier name.
   */
  fields: Record<string, Record<string, unknown[]>> = {};

  constructor(target: MetadataTarget) {
    this.staticMeta = getMetadata(target.constructor, ModifiersStaticMetadata);
    const byKey: { [field: PropertyKey]: Record<string, unknown[]> } =
      this.fields;
    for (const field of Reflect.ownKeys(this.staticMeta.fields)) {
      byKey[field] = {};
    }
  }

  canGet(field: PropertyKey) {
    const list = fieldsByKey(this.staticMeta)[field];
    const lastModifier = list[list.length - 1].modifier;
    const readsAsStored =
      "autolock" in lastModifier && Boolean(lastModifier.autolock);

    return (
      (readsAsStored || !isWriteOnly(lastModifier)) &&
      !list.some(
        ({ id, modifier }) =>
          !(readsAsStored && modifier === lastModifier) &&
          !("autounlock" in modifier && modifier.autounlock) &&
          "unlock" in modifier &&
          !Object.hasOwn(unlockArgsOf(this, field), id),
      )
    );
  }

  /**
   * Reads a field through its modifiers. A field the row stores reads `null`
   * when its modifiers find no value in it, as under a locale with no text,
   * or when it stores `null`: no modifier unlocks `null`. A field the row
   * does not store, or cannot read yet, reads `undefined`.
   */
  get(field: PropertyKey, internal: InternalRecord): WriteValue {
    if (Object.hasOwn(this.floating, field)) {
      return floatingByKey(this)[field];
    }
    if (!this.canGet(field)) {
      return;
    }
    const list = fieldsByKey(this.staticMeta)[field];
    const stored = dataByKey(internal)[field];
    let value = stored;
    for (const { id, modifier, metaRef } of list) {
      if (isTwoWay(modifier) && !NO_VALUE.has(value)) {
        if (unlockArgsOf(this, field)[id]) {
          value = withRef(internal, id, modifier, metaRef, (modifier) =>
            modifier.unlock(value, ...unlockArgsOf(this, field)[id]),
          );
        } else if ("autounlock" in modifier && modifier.autounlock) {
          value = withRef(internal, id, modifier, metaRef, (modifier) =>
            modifier.unlock(value),
          );
        }
      }
    }
    return value === undefined && stored !== undefined ? null : value;
  }

  canSet(field: PropertyKey) {
    const list = fieldsByKey(this.staticMeta)[field];
    return !list.some(
      ({ id, modifier }) =>
        !("autolock" in modifier && modifier.autolock) &&
        "lock" in modifier &&
        !Object.hasOwn(unlockArgsOf(this, field), id),
    );
  }

  set(field: PropertyKey, internal: InternalRecord, value: WriteValue) {
    if (!this.canSet(field)) {
      floatingByKey(this)[field] = value;
      return;
    }
    const list = fieldsByKey(this.staticMeta)[field];
    const locked = lockedValues(this, internal, field);
    for (let i = list.length - 1; i >= 0; --i) {
      const { id, modifier, metaRef } = list[i];
      if (isLocking(modifier)) {
        value = withRef(internal, id, modifier, metaRef, (modifier) =>
          modifier.lock(
            locked[i],
            value,
            ...(unlockArgsOf(this, field)[id] || []),
          ),
        );
      }
    }
    dataByKey(internal)[field] = value;
    delete floatingByKey(this)[field];
  }
}

/** The dynamic metadata of a table instance, never the one of its prototype. */
function dynamicMetadataOf(object: MetadataTarget) {
  return getMetadata(object, ModifiersDynamicMetadata, false);
}

/** The names of the modified fields of a table instance. */
function fieldNamesOf<T extends { constructor: Function }>(object: T) {
  const metaTable = getMetadata(object.constructor, ModifiersStaticMetadata);
  // SAFETY: the names attachModifier recorded are keys of the table class of object, so keys of T; Reflect.ownKeys types them string | symbol.
  return Reflect.ownKeys(metaTable.fields) as Array<keyof T>;
}

/**
 * Builds a table instance from unlocked plain data: each key is assigned, so
 * modifiers lock the fields they can. The keys `__proto__`, `constructor` and
 * `_internal` are left out. Then runs the `fromPlainData` event.
 *
 * @param stored The locked values the fields lock onto, by default those of
 * `rawObject` when it is a table instance.
 */
export function fromPlainData<T extends object>(
  rawObject: PlainData<T>,
  TableClass: Constructible<T>,
  stored = rawObject instanceof TableClass &&
  Object.hasOwn(rawObject, "_internal")
    ? getInternal(rawObject)
    : undefined,
): T {
  const instance = withPrototypeOf({}, TableClass);
  if (stored) Object.assign(instance, { _internal: stored });
  Object.assign(instance, assignableFields(rawObject));
  triggerEvent(instance, "fromPlainData", rawObject);
  return instance;
}

/** `fields` turned into an instance of `TableClass` without running its constructor. */
function withPrototypeOf<I extends object>(
  fields: Partial<I>,
  TableClass: Constructible<I>,
): I {
  Object.setPrototypeOf(fields, prototypeOf(TableClass));
  if (!(fields instanceof TableClass)) {
    throw new TypeError(`${TableClass.name} does not recognize its instances`);
  }
  return fields;
}

/**
 * Converts a table instance to unlocked plain data, without `_internal`. A
 * field still locked comes out `undefined`. Then runs the `toPlainData` event.
 */
export function toPlainData<T extends { constructor: Function }>(
  object: T,
): PlainRow<T> {
  const result = { ...object };
  if ("_internal" in result) delete result._internal;
  for (const field of fieldNamesOf(object)) {
    result[field] = object[field];
  }
  triggerEvent(object, "toPlainData", result);
  return result;
}

/**
 * Builds a table instance from a stored record, its modified fields still
 * locked in `_internal`. Then runs the `fromDatabase` event.
 */
export function fromDatabase<T extends Constructible>(
  rawObject: any,
  TableClass: T,
): InstanceType<T> {
  const row: unknown = rawObject;
  const shallowCopy = isObjectLike(row) ? { ...row } : {};
  const metaTable = getMetadata(TableClass, ModifiersStaticMetadata);
  for (const field of Reflect.ownKeys(metaTable.fields)) {
    Reflect.deleteProperty(shallowCopy, field);
  }
  Object.setPrototypeOf(shallowCopy, prototypeOf(TableClass));
  // SAFETY: shallowCopy now has the prototype of TableClass and the fields of the stored row; the published signature takes TableClass as T extends Constructible, and instanceof on such a T narrows only to object, so nothing narrower than this assertion reaches InstanceType<T>.
  const instance = shallowCopy as InstanceType<T>;
  triggerEvent(instance, "fromDatabase", rawObject);
  return instance;
}

/**
 * Converts a table instance to the locked record to store, `_internal`
 * included and floating values left out. Then runs the `toDatabase` event.
 */
export function toDatabase<T extends InternalHolder>(
  object: T,
): T & InternalHolder {
  const result = { ...object };
  triggerEvent(object, "toDatabase", result);
  return result;
}

type ExtractModifierOptions<T> = T extends { options: infer Options }
  ? Options
  : undefined;
type ExtractModifierArgs<T> =
  T extends OneWayModifier<any, infer Args> ? Args : [];

/**
 * Attaches a modifier to a field of a table class. A property decorator calls
 * it with what it holds: `attachModifier(target.constructor, Modifier,
 * propertyKey, options)`.
 *
 * At compile time, `options` must match the options type of `Modifier`.
 * `TableClass` is any function and `field` any property key: nothing checks
 * that `field` names a member of the class.
 *
 * A one-way modifier attached beside other modifiers transforms the value
 * first, so the others store what it gives and can unlock it again.
 *
 * At run time, a modifier with `lock` replaces the field with an accessor on
 * `TableClass.prototype` that routes reads and writes through the field's
 * modifiers. A modifier without `lock` only handles events, and the field
 * keeps its plain value. Each method of the modifier other than `lock` and
 * `unlock`, inherited ones included, becomes a handler for the event of the
 * same name.
 *
 * @param TableClass The table class, `target.constructor` in a property
 * decorator.
 * @param Modifier The modifier class. The engine creates one instance per
 * attachment and identifies it by its class name.
 * @param field The field to modify, `propertyKey` in a property decorator.
 * @param options The modifier's options, read through `this.options`.
 * @throws Error when a modifier with `lock` is attached to `constructor` or
 * `__proto__`.
 * @throws Error when a modifier with `lock` is attached to a field that
 * already has a one-way modifier, one with `lock` and no `unlock`.
 */
export function attachModifier<M extends Constructible<Modifier>>(
  TableClass: Function,
  Modifier: M,
  field: PropertyKey,
  options: ExtractModifierOptions<InstanceType<M>>,
) {
  const entry = newModifiedField(Modifier);
  Object.assign(entry.modifier, { options });

  const metaTable = getMetadata(TableClass, ModifiersStaticMetadata);

  if (!isOnlyEvents(entry.modifier)) {
    assertModifiableField(TableClass.name, entry.id, field);
    if (Object.hasOwn(metaTable.fields, field)) {
      const list = fieldsByKey(metaTable)[field];
      const last = list[list.length - 1];
      const oneWay = isWriteOnly(entry.modifier);
      if (isWriteOnly(last.modifier)) {
        if (oneWay) {
          throw new Error(
            `Attempted adding Modifier ${entry.id} on ${TableClass.name}.${String(field)} but it already has a One-Way Modifier`,
          );
        } else {
          throw new Error(
            `Adding Modifier ${entry.id} on ${TableClass.name}.${String(field)} after a One-Way Modifier, please review your ordering.`,
          );
        }
      } else {
        list.splice(oneWay ? list.length : list.length - 1, 0, entry);
      }
    } else {
      fieldsByKey(metaTable)[field] = [entry];
      Object.defineProperty(TableClass.prototype, field, {
        get: function (this: InternalHolder) {
          return dynamicMetadataOf(this).get(field, getInternal(this));
        },
        /**
         * Assigns the field through its modifiers. A modified field holds a
         * value the database writes, as its table class declares it.
         */
        set: function (this: InternalHolder, value: WriteValue) {
          dynamicMetadataOf(this).set(field, getInternal(this), value);
        },
      });
    }
  }

  if (!("toJSON" in TableClass.prototype)) {
    Object.defineProperty(TableClass.prototype, "toJSON", {
      value: function () {
        return toPlainData(this);
      },
    });
  }

  for (const event of methodNamesOf(Modifier)) {
    const handler: unknown = Modifier.prototype[event];
    if (!Object.hasOwn(ignoredEventNames, event) && isEventHandler(handler)) {
      if (!metaTable.events.has(event)) {
        metaTable.events.set(event, []);
      }
      eventsByKey(metaTable).get(event)?.push([field, entry, handler]);
    }
  }
}

function fieldsModifiedBy<T extends { constructor: Function }>(
  object: T,
  modifierClass: Constructible<Modifier>,
  fields?: ReadonlyArray<keyof T>,
): Array<keyof T> {
  const metaTable = getMetadata(object.constructor, ModifiersStaticMetadata);
  return (fields ?? fieldNamesOf(object)).filter((field) =>
    fieldsByKey(metaTable)[field]?.find(({ id }) => id === modifierClass.name),
  );
}

export function getModifiedFields<T extends { constructor: Function }>(
  object: T,
  Modifier: Constructible<Modifier>,
): (keyof T)[] {
  return fieldsModifiedBy(object, Modifier);
}

export function unlock<
  T extends { constructor: Function },
  M extends Constructible<Modifier>,
>(
  object: T,
  Modifier: M,
  fields: ReadonlyArray<keyof T> | undefined,
  ...args: ExtractModifierArgs<InstanceType<M>>
) {
  const usedFields = fieldsModifiedBy(object, Modifier, fields);
  const meta = dynamicMetadataOf(object);
  for (const field of usedFields) {
    unlockArgsOf(meta, field)[Modifier.name] = args;
    if (Object.hasOwn(meta.floating, field)) {
      Object.assign(object, { [field]: floatingOf(meta, field) });
    }
  }
}

type ModifierWithProxyArgs = {
  modifier: Constructible<TwoWayModifier<any, any[]>>;
  args: unknown[];
};

/**
 * Builds a query expression that reads a field unlocked, for use inside a
 * database query. Each two-way modifier on the field passes the stored value
 * through its own `unlockrequest`. The expression yields the stored value as
 * it is when the field has only one-way modifiers, and the plain field when
 * it has no modifier.
 *
 * At compile time, `field` must be a key of the row type. Nothing ties
 * `table` to the row type, and nothing checks each entry's `args` against
 * its modifier's arguments.
 *
 * @param table The table class. It is read only for its modifier metadata.
 * @param object The row in the query.
 * @param field The field to read.
 * @param modifiers The arguments for each two-way modifier on the field,
 * matched to it by class name.
 * @throws TypeError when `modifiers` has no entry for a two-way modifier on
 * the field.
 */
export function unlockrequest<T extends {}, K extends keyof T>(
  table: Constructible,
  object: DatabaseDev.ValueProxy<T>,
  field: K,
  modifiers: ModifierWithProxyArgs[],
): DatabaseDev.ValueProxy<T[K]> {
  const args = Object.fromEntries(
    modifiers.map(({ modifier, args: modArgs }) => [modifier.name, modArgs]),
  );

  const stored = object.cast<{ _internal: InternalRecord }>();
  const meta = stored.key("_internal").key("meta");
  const metaTable = getMetadata(table, ModifiersStaticMetadata);
  const name = String(field);
  const unlocked = fieldsByKey(metaTable)[field]?.reduce<
    DatabaseDev.ValueProxy<WriteValue>
  >(
    (data, { id, modifier }) =>
      isWriteOnly(modifier) || !isTwoWay(modifier)
        ? data
        : modifier.unlockrequest(data, meta.key(id), ...args[id]),
    stored.key("_internal").key("data").key(name),
  );
  return (unlocked ?? object.cast<InternalRecord["data"]>().key(name)).cast<
    T[K]
  >();
}

/**
 * Gives a modifier its arguments on the listed fields, then assigns each field
 * again so the modifier locks it. A stored value that could not be read before
 * the call stays as it is.
 */
export function lock<
  T extends { constructor: Function },
  M extends Constructible<Modifier>,
>(
  object: T,
  Modifier: M,
  fields: ReadonlyArray<keyof T> | undefined,
  ...args: ExtractModifierArgs<InstanceType<M>> | []
) {
  const usedFields = fieldsModifiedBy(object, Modifier, fields);
  const meta = dynamicMetadataOf(object);
  for (const field of usedFields) {
    const val = object[field];
    const isHidden =
      !Object.hasOwn(meta.floating, field) &&
      !meta.canGet(field) &&
      dataByKey(getInternal(object))[field] !== undefined;
    unlockArgsOf(meta, field)[Modifier.name] = args;
    if (!isHidden) object[field] = val;
  }
}

/**
 * Whether a field holds `value`. A field with a one-way modifier, such as a
 * hash, holds `value` when that modifier's `test` accepts it against the value
 * the modifiers before it unlock. Any other field holds `value` when it reads
 * `value`, compared with `===`, as a value assigned before the field could be
 * locked reads.
 *
 * @returns `false` when a modifier of the field still waits for its
 * arguments, such as a locale: the field reads nothing yet.
 */
export function testValue<
  T extends { constructor: Function },
  K extends keyof T,
>(object: T, field: K, value: T[K] & WriteValue): boolean {
  const meta = dynamicMetadataOf(object);
  const list = fieldsByKey(meta.staticMeta)[field];
  if (list === undefined) {
    return object[field] === value;
  }
  const internal = getInternal(object);
  if (!list.some(({ modifier }) => isWriteOnly(modifier))) {
    const readable = Object.hasOwn(meta.floating, field) || meta.canGet(field);
    return readable && meta.get(field, internal) === value;
  }
  return meta.canSet(field) && testOneWay(meta, internal, field, value);
}

/** The last item of a list that holds one or more. */
function lastOf<T>(list: readonly T[]): T {
  return list[list.length - 1];
}

/** Unlocks a field down to its one-way modifier, then tests `value` with it. */
function testOneWay(
  meta: ModifiersDynamicMetadata,
  internal: InternalRecord,
  field: PropertyKey,
  value: WriteValue,
): boolean {
  const { id, modifier, metaRef } = lastOf(fieldsByKey(meta.staticMeta)[field]);
  const locked = lastOf(lockedValues(meta, internal, field));
  return (
    isWriteOnly(modifier) &&
    withRef(internal, id, modifier, metaRef, (modifier) =>
      modifier.test(locked, value, ...(unlockArgsOf(meta, field)[id] ?? [])),
    )
  );
}

export function triggerEvent(
  object: { constructor: Function },
  event: string,
  ...args: unknown[]
) {
  const metaTable = getMetadata(object.constructor, ModifiersStaticMetadata);

  if (!metaTable.events.has(event)) {
    return;
  }

  const internal = getInternal(object);

  const eventEntries = metaTable.events.get(event);
  if (!eventEntries) return;

  for (const [field, { id, modifier, metaRef }, handler] of eventEntries) {
    withRef(internal, id, modifier, metaRef, (modifier) => {
      handler.call(modifier, object, field, ...args);
    });
  }
}
