import { expect } from "chai";
import { Field, Table } from "../../table";
import { fromDatabase } from "../../modifiers/common";
import { Hashed, HashModifier } from "../../modifiers/hash";
import { PASSWORD } from "./hash-rows";

export const WRONG_PASSWORD = "not the password";

export class Account extends Table.with(HashModifier) {
  declare _id: string;

  @Hashed()
  @Field("string")
  declare password: string;

  @Field("string")
  declare email: string;
}

export type StoredValue = string | number | null | undefined;

export type StoredRow = {
  _internal: {
    meta: { HashModifier?: { salt: string } };
    data: { password?: StoredValue; checksum?: string };
  };
};

export function accountFrom(row: StoredRow) {
  return fromDatabase(structuredClone(row), Account);
}

export function accountStoring(stored: StoredValue) {
  return accountFrom({ _internal: { meta: {}, data: { password: stored } } });
}

export function newAccount(password = PASSWORD) {
  const account = new Account();
  account.password = password;
  return account;
}

/** Starts the async test before the sync one, so their scrypt runs overlap. */
async function expectTests(
  account: Account,
  password: string,
  expected: boolean,
) {
  const pending = account.testHashAsync("password", password);
  const matches: boolean = account.testHash("password", password);
  expect(matches).to.equal(expected);
  expect(await pending).to.equal(expected);
}

export async function expectVerifies(account: Account, password = PASSWORD) {
  await expectTests(account, password, true);
}

export async function expectRefuses(
  account: Account,
  password = WRONG_PASSWORD,
) {
  await expectTests(account, password, false);
}
