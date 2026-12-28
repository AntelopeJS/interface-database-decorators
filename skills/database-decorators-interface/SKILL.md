---
name: database-decorators-interface
description: Provides decorator-based database table definitions for AntelopeJS - a Table base class with RegisterTable/Index/Field/Fixture/Relation decorators, field modifiers (Encrypted, Hashed, Localized, CreationTime, UpdateTime), BasicDataModel CRUD models with validation, RegisterSchema provisioning, and the Model decorator for injecting models into API controllers. Use when code imports @antelopejs/interface-database-decorators (root or /table, /schema, /database, /model, /relation, /common, /modifiers/* subpaths), or when asked to define a database table or data model class, add encrypted/hashed/localized/timestamp fields, seed fixture data, register a schema, or inject a data model into an interface-api controller.
category: antelopejs-interface
tags: [database, decorators, orm, models, antelopejs]
---

# Database Decorators Interface

Consumer-side decorator layer on top of `@antelopejs/interface-database` (AQL). This package itself has no proxy
points and no provider side — you never `ImplementInterface` it. All actual database access flows through
`Schema`/`Table` from `@antelopejs/interface-database`, which must be implemented by a database module (e.g. MongoDB).
Peer interfaces required: `@antelopejs/interface-core`, `@antelopejs/interface-api` (only for the `Model` controller decorator), `@antelopejs/interface-database`.

## Imports

```typescript
import {
  Table,
  Field,
  Index,
  Fixture,
} from "@antelopejs/interface-database-decorators/table";
import {
  RegisterTable,
  getTablesForSchema,
} from "@antelopejs/interface-database-decorators/schema";
import { RegisterSchema } from "@antelopejs/interface-database-decorators/database";
import {
  BasicDataModel,
  GetModel,
  Model,
} from "@antelopejs/interface-database-decorators/model";
import { Relation } from "@antelopejs/interface-database-decorators/relation";
import {
  DatumStaticMetadata,
  getMetadata,
} from "@antelopejs/interface-database-decorators/common";
import {
  CreationTime,
  UpdateTime,
} from "@antelopejs/interface-database-decorators/modifiers/autodate";
import {
  Encrypted,
  EncryptionModifier,
} from "@antelopejs/interface-database-decorators/modifiers/encryption";
import {
  Hashed,
  HashModifier,
} from "@antelopejs/interface-database-decorators/modifiers/hash";
import {
  Localized,
  LocalizationModifier,
} from "@antelopejs/interface-database-decorators/modifiers/localization";
import {
  Modifier,
  OneWayModifier,
  TwoWayModifier,
  attachModifier,
  toPlainData,
} from "@antelopejs/interface-database-decorators/modifiers/common";
```

The package root re-exports everything above and also imports `reflect-metadata` (see gotchas).

## Minimal usage

```typescript
@RegisterTable("recipes", "cookbook") // (tableName, schemaName)
class Recipe extends Table {
  // _id: string is inherited as the primary key
  @Index()
  @Field("string")
  declare slug: string;
  @Field("string")
  declare tagline: string;
  @Field("string", { hiddenFromAi: true })
  declare internalNote: string;
}

const RecipeModel = BasicDataModel(Recipe); // table name taken from @RegisterTable
await RegisterSchema("cookbook"); // once at startup: provisions all tables registered for "cookbook", runs fixtures

const recipes = GetModel(RecipeModel); // cached per (model class, instanceId)
await recipes.insert(
  { slug: "grilled-halloumi", tagline: "Smoky skewers" },
  { validate: true },
);
const bySlug = await recipes.getBy("slug", "grilled-halloumi");
const one = await recipes.get(bySlug[0]._id);
await recipes.update(one._id, { tagline: "Smoky halloumi skewers" });
await recipes.delete(one._id);
```

Controller injection (works as parameter or property decorator; second arg is a static `InstanceId` or a
`(ctx: RequestContext) => InstanceId | undefined` callback — returning `undefined` falls back to the default schema instance):

```typescript
class RecipesController extends Controller("/recipes") {
  @Get()
  async list(@Model(RecipeModel) recipes: InstanceType<typeof RecipeModel>) {
    return recipes.getAll();
  }
}
```

## Field modifiers

```typescript
class Chef extends Table.with(
  HashModifier,
  EncryptionModifier,
  LocalizationModifier,
) {
  @Hashed() declare passphrase: string; // one-way scrypt; set via await instance.setHashAsync("passphrase", value), test via await instance.testHashAsync("passphrase", value)
  @Encrypted({ secretKey }) declare supplierCode: string; // transparent encrypt/decrypt (autolock + autounlock)
  @Localized() declare motto: string; // read AND write via instance.localize("en", ["motto"])
  @CreationTime() declare hiredAt: Date; // set on insert, stripped from updates
  @UpdateTime() declare lastActiveAt: Date; // refreshed on insert and update
}
```

## Gotchas

- Only the package root imports `reflect-metadata`; if you import only subpaths, ensure `reflect-metadata`
  is loaded once before decorators run (e.g. `import "@antelopejs/interface-database-decorators"`).
- `Hashed`, `Encrypted`, and `Localized` require the matching modifier class in `Table.with(...)`; `CreationTime`/`UpdateTime` are event-only and need no mixin.
- Modifier ordering matters: `attachModifier` throws if you stack a modifier after a one-way modifier (e.g. anything after `@Hashed` on the same field).
- Hashed fields cannot be read back or queried directly — only equality-tested with `testHashAsync`, or `testHash`, which blocks the event loop for one scrypt run.
- On a server, write a scrypt field with `await instance.setHashAsync(field, value)`, then insert or update the instance. Assigning the field, or passing it in plain data to `insert` or `update`, blocks the event loop for one scrypt run (about 150 ms).
- Write `null` to a hashed field that has no secret, such as the password of an account from a login provider. The row stores `null` and refuses every candidate. An update that leaves the field out keeps the stored hash.
- A row can hold an older hash that still verifies. After a successful test, when `instance.isHashOutdated(field)` is true, `await instance.setHashAsync(field, value)` with the tested value and save the row.
- `@Hashed({ algorithm })` stores a fast digest instead of scrypt: use it only for non-secret fingerprints, never for credentials.
- Localized fields must be written through a localized instance (`instance.localize(locale).field = ...`);
  values assigned before `localize()` are held in floating state and silently dropped on insert/update.
- In plain data, a plain object given for a localized field is its texts by locale: `fromPlainData` and `insert` store every locale, whatever `localize()` call follows, and `update` replaces the stored texts of that field with that record. A single text still waits for a locale. A field with another modifier inside its locales, such as `@Localized() @Encrypted()`, does not read a record this way.
- `instance.localize("*", ["motto"])` reads and writes every locale at once, typed `Record<string, string>` for each listed field (`LocalizedRecords<T, K>`); without a field list the field types stay unchanged.
- Under `localize("*")` a localized field takes the record of texts by locale, and `undefined` or `null` clears every locale. A single text, a list or a date throws a `TypeError`, whether it is assigned or held from `fromPlainData` when `localize("*")` runs.
- A localized value `""` or `null` is stored as no value: reads and queries in that locale get the `fallbackLocale` value. A row read with no text answers `null`, and saving that answer again stores nothing.
- A `ContainerModifier` key of `undefined` is no key: writes store nothing under it, and reads and queries get no value. A localized field reads the `fallbackLocale` value, or `null` when there is none.
- A custom modifier extends `OneWayModifier<LockedType, Args>` or `TwoWayModifier<LockedType, Args>`, with `LockedType` a `WriteValue` (from `@antelopejs/interface-database/common`). `lock` and `test` take the field's value as a `WriteValue` and `unlock` returns one. It declares its options with `declare public options: Options` and its state per row with `declare protected meta: Meta`; the classes take no `Meta` or `Options` type parameters. Declare an object `LockedType`, `Meta`, or a field passed to `testValue` or the hash test helpers with `type`, not `interface` or `class`: a `WriteDocument` needs the index signature TypeScript gives only to a `type`. A `Buffer` is not a `WriteValue`.
- A modified field the row stores reads `null` when its modifiers find no value, such as `localize("de")` with no German text and no `fallbackLocale`. A field the row does not store reads `undefined`. A field that stores `null` reads `null`. A custom `unlock` never receives `undefined` or `null`.
- `@Relation({ to: () => Target })` is declarative metadata only: no foreign-key enforcement, consumed by introspection tooling via `RelationStaticMetadata`.
- `Model.validate` (and `{ validate: true }` on insert/update) only checks fields whose `@Field` type is an
  io-ts-style codec with `.decode`; plain string field tokens are skipped. Update validates with
  `{ partial: true }` semantics.
- Overlapping plain-data updates of different modified fields each keep their value, and the last write wins on the same field. Saving a table instance writes back every modified field it holds, so patch only the fields you change when requests can overlap.
- `update(obj)` without an explicit id takes an object typed with the primary key `_id`, and asserts at run time that it carries it.
- A row has three forms. `fromPlainData` reads a `PlainData<T>` (every field optional, a localized field possibly one text per locale), `toPlainData` gives a `PlainRow<T>`, and `toDatabase` gives a `StoredRow<T>`, its modified fields locked in `_internal`. `fromDatabase` takes the row the database answered, unchecked. `fromPlainData`, `insert` and `update` leave out the keys `__proto__`, `constructor` and `_internal` of plain data, so a spread `{ ...row }` loses its modified fields: pass the instance itself.
- Indexes are scoped to the schema instance. Add `@Index({ crossInstance: true })` only for indexes also queried
  across all instances (`CROSS_INSTANCE`); it never changes results, only speed. On a group, one member setting it
  applies it to the whole group.
- `@Index({ unique: true })` refuses two rows of an instance with the same key: the write throws `DuplicateKeyError`
  (test with `IsDuplicateKeyError` from `@antelopejs/interface-database`). On a group, one member setting it applies it
  to the whole group.
- `@Fixture` data is only inserted by `RegisterSchema` when the table is empty (count === 0).
- `GetModel` caches by model class + instanceId; the same pair always returns the same instance.
- `RegisterSchema` binds each registered table class to the `Schema` it builds; call it in the module that declares the tables. `User.table()`, `User.table(instanceId)` and `User.table(db)` then return the class's AQL table, and `GetModel` builds `BasicDataModel` models on that same schema, even when another module (bound to another database) calls them. An unbound class whose schema name has a schema uses that schema; one whose schema name has none throws `<Class> is not bound to a schema`.
- Serialization of modified instances to plain JSON goes through `toPlainData` (auto-attached as `toJSON`).

Deeper reference: this package's `docs/` chapters — Introduction, Table Definitions, Table Modifiers,
Data Models, Parameter Decoration — and the shipped `.d.ts` files. Do not duplicate them here.
