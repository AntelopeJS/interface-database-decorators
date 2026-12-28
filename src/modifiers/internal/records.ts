/** @internal @packageDocumentation */
import type { WriteValue } from "@antelopejs/interface-database/common";

import type {
  Constructible,
  DatumStaticMetadata,
  PlainData,
} from "../../common";
import { isTwoWay } from "./kinds";
import type {
  Modifier,
  ModifierEvent,
  ModifiersDynamicMetadata,
  ModifiersStaticMetadata,
} from "../common";

type ModifiedFieldList = ModifiersStaticMetadata["fields"][string];
type ModifiedField = ModifiedFieldList[number];

/**
 * What a modifier keeps for a field of a stored row, beside the locked value.
 * The row stores it, so its values are values the database writes.
 */
export type ModifierState = { [key: PropertyKey]: WriteValue };

/**
 * Where a row holds its modified fields: the locked values by field name, and
 * each modifier's state by modifier name.
 */
export interface InternalRecord {
  meta: Record<string, ModifierState>;
  data: { [field: PropertyKey]: WriteValue };
}

export interface InternalHolder {
  constructor: Function;
  _internal?: InternalRecord;
}

/**
 * The modifier state a table instance has. Only its own: reading a field on
 * the class prototype leaves one there.
 */
export function ownInternal(
  object: InternalHolder,
): InternalRecord | undefined {
  return Object.hasOwn(object, "_internal") ? object._internal : undefined;
}

/** The modifier state of a table instance, created on first use. */
export function getInternal(object: InternalHolder): InternalRecord {
  const own = ownInternal(object);
  if (own) return own;
  const internal: InternalRecord = { meta: {}, data: {} };
  object._internal = internal;
  return internal;
}

/** Whether a row's modifier state holds no locked value and no modifier state. */
export function isEmptyInternal({ meta, data }: InternalRecord): boolean {
  return Object.keys(meta).length === 0 && Object.keys(data).length === 0;
}

/**
 * Throws when a modifier cannot be attached to the field named `field`: the
 * two names the table's own structures live under.
 */
export function assertModifiableField(
  tableName: string,
  modifierId: string,
  field: PropertyKey,
): void {
  const reason =
    field === "constructor"
      ? "the field would replace the class constructor that locates the metadata of every instance"
      : field === "__proto__"
        ? "the field would replace the prototype of the record of modified fields and never be recorded"
        : undefined;
  if (reason) {
    throw new Error(
      `Cannot add Modifier ${modifierId} on ${tableName}.${String(field)}: ${reason}.`,
    );
  }
}

/**
 * The keys plain data never assigns: the two that locate the table class of an
 * instance, which runs no modifier without it, and the locked values.
 */
const RESERVED_KEYS = new Set(["__proto__", "constructor", "_internal"]);

/** The fields a table instance takes from plain data: all but the reserved keys. */
export function assignableFields<T extends object>(plainData: PlainData<T>) {
  return Object.fromEntries(
    Object.entries(plainData).filter(([key]) => !RESERVED_KEYS.has(key)),
  );
}

export function fieldsByKey(meta: ModifiersStaticMetadata): {
  [field: PropertyKey]: ModifiedFieldList;
} {
  return meta.fields;
}

export function eventsByKey(
  meta: ModifiersStaticMetadata,
): Map<
  string,
  Array<
    [
      field: PropertyKey,
      modified: ModifiedFieldList[number],
      handler: ModifierEvent,
    ]
  >
> {
  return meta.events;
}

export function unlockArgsOf(
  meta: ModifiersDynamicMetadata,
  field: PropertyKey,
): ModifiersDynamicMetadata["fields"][string] {
  const byKey: {
    [field: PropertyKey]: ModifiersDynamicMetadata["fields"][string];
  } = meta.fields;
  if (!Object.hasOwn(byKey, field)) {
    throw new TypeError(`${String(field)} holds no modifier arguments`);
  }
  return byKey[field];
}

export function fieldTypesByKey(meta: DatumStaticMetadata): {
  [field: PropertyKey]: DatumStaticMetadata["fields"][string];
} {
  return meta.fields;
}

export function floatingOf<V>(
  meta: { floating: Record<string, V> },
  field: PropertyKey,
): V | undefined {
  const byKey: { [field: PropertyKey]: V } = meta.floating;
  return Object.hasOwn(byKey, field) ? byKey[field] : undefined;
}

export function floatingByKey<V>(meta: { floating: Record<string, V> }): {
  [field: PropertyKey]: V;
} {
  return meta.floating;
}

export function dataByKey<V>(internal: { data: Record<string, V> }): {
  [field: PropertyKey]: V;
} {
  return internal.data;
}

/** A field entry for a new `Modifier`, whose `meta` reads and writes the record its `metaRef` points at. */
export function newModifiedField(
  Modifier: Constructible<Modifier>,
): ModifiedField {
  const entry: ModifiedField = {
    id: Modifier.name,
    modifier: new Modifier(),
    metaRef: { _ref: {} },
  };
  Object.assign(entry.modifier, {
    meta: new Proxy(entry.metaRef, {
      get: (self, p) => {
        if (!self._ref) return undefined;
        return self._ref[p];
      },
      set: (self, p, v) => {
        if (!self._ref) self._ref = {};
        return Reflect.set(self._ref, p, v, self._ref);
      },
    }),
  });
  return entry;
}

export function withRef<T extends Modifier, U>(
  internal: InternalRecord,
  id: ModifiedField["id"],
  modifier: T,
  metaRef: ModifiedField["metaRef"],
  callback: (modifier: T) => U,
): U {
  const current = Object.hasOwn(internal.meta, id)
    ? internal.meta[id]
    : undefined;
  metaRef._ref = current;
  const ret = callback(modifier);
  if (metaRef._ref !== undefined && metaRef._ref !== current) {
    internal.meta[id] = metaRef._ref;
  }
  return ret;
}

/** The stored values no modifier unlocks: a field holding one reads `null`. */
export const NO_VALUE = new Set<unknown>([undefined, null]);

/**
 * What each modifier of a field holds locked, in the order of the field's
 * modifiers: the stored value, then what each modifier unlocks for the next.
 * The field must pass `canSet`: its modifiers have their arguments.
 */
export function lockedValues(
  meta: ModifiersDynamicMetadata,
  internal: InternalRecord,
  field: PropertyKey,
): WriteValue[] {
  const outer = fieldsByKey(meta.staticMeta)[field].slice(0, -1);
  const locked = [dataByKey(internal)[field]];
  for (const [i, { id, modifier, metaRef }] of outer.entries()) {
    const value = locked[i];
    locked.push(
      isTwoWay(modifier) && !NO_VALUE.has(value)
        ? withRef(internal, id, modifier, metaRef, (modifier) =>
            modifier.unlock(value, ...(unlockArgsOf(meta, field)[id] || [])),
          )
        : undefined,
    );
  }
  return locked;
}

/** The entries of a record or map with every list copied, not shared. */
function listsCopied<K, V>(
  entries: Iterable<readonly [K, readonly V[]]>,
): Array<[K, V[]]> {
  return Array.from(entries, ([key, list]) => [key, [...list]]);
}

/** Fills `copy` with the modified fields and events of `parent`, every list copied. */
export function copyModifierLists(
  copy: ModifiersStaticMetadata,
  parent: ModifiersStaticMetadata,
): ModifiersStaticMetadata {
  const fields = fieldsByKey(parent);
  copy.fields = Object.fromEntries(
    listsCopied(Reflect.ownKeys(fields).map((field) => [field, fields[field]])),
  );
  copy.events = new Map(listsCopied(parent.events));
  return copy;
}
