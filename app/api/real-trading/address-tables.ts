import "server-only";

import { PublicKey } from "@solana/web3.js";

const ALT_PROGRAM =
  "AddressLookupTab1e1111111111111111111111111";

const META_SIZE = 56;

type Lookup = {
  accountKey: {
    toString(): string;
  };
  writableIndexes: ArrayLike<number>;
  readonlyIndexes: ArrayLike<number>;
};

type Rpc = (
  method: string,
  params: unknown[]
) => Promise<unknown>;

type AccountResult = {
  context?: {
    slot?: number;
  };

  value?: (
    {
      owner: string;
      executable: boolean;
      data: [string, string];
    } | null
  )[];
};

function decodeTable(
  account: NonNullable<
    NonNullable<AccountResult["value"]>[number]
  >
) {
  if (
    account.owner !== ALT_PROGRAM ||
    account.executable ||
    !Array.isArray(account.data) ||
    account.data[1] !== "base64"
  ) {
    throw new Error("INVALID_ADDRESS_TABLE");
  }

  const data = Buffer.from(
    account.data[0],
    "base64"
  );

  if (
    data.length < META_SIZE ||
    (data.length - META_SIZE) % 32 !== 0 ||
    data.readUInt32LE(0) !== 1
  ) {
    throw new Error(
      "INVALID_ADDRESS_TABLE_LAYOUT"
    );
  }

  const deactivationSlot =
    data.readBigUInt64LE(4);

  if (
    deactivationSlot !==
    BigInt("18446744073709551615")
  ) {
    throw new Error(
      "ADDRESS_TABLE_DEACTIVATED"
    );
  }

  const lastExtendedSlot =
    data.readBigUInt64LE(12);

  const lastExtendedStartIndex =
    data.readUInt8(20);

  const addresses: string[] = [];

  for (
    let offset = META_SIZE;
    offset < data.length;
    offset += 32
  ) {
    addresses.push(
      new PublicKey(
        data.subarray(offset, offset + 32)
      ).toString()
    );
  }

  if (
    addresses.length > 256 ||
    lastExtendedStartIndex > addresses.length
  ) {
    throw new Error(
      "INVALID_ADDRESS_TABLE_SIZE"
    );
  }

  return {
    addresses,
    lastExtendedSlot,
    lastExtendedStartIndex,
  };
}

export async function resolveAddressTables(
  lookups: readonly Lookup[],
  rpc: Rpc
) {
  if (lookups.length === 0) {
    return {
      writable: [] as string[],
      readonly: [] as string[],
      slot: null,
      rpcRequests: 0,
    };
  }

  if (lookups.length > 16) {
    throw new Error(
      "TOO_MANY_ADDRESS_TABLES"
    );
  }

  const keys = lookups.map((lookup) =>
    new PublicKey(
      lookup.accountKey.toString()
    ).toString()
  );

  if (new Set(keys).size !== keys.length) {
    throw new Error(
      "DUPLICATE_ADDRESS_TABLE"
    );
  }

  const result = await rpc(
    "getMultipleAccounts",
    [
      keys,
      {
        commitment: "confirmed",
        encoding: "base64",
      },
    ]
  ) as AccountResult;

  const slot = result.context?.slot;

  if (
    typeof slot !== "number" ||
    !Number.isSafeInteger(slot) ||
    slot < 0 ||
    !Array.isArray(result.value) ||
    result.value.length !== keys.length
  ) {
    throw new Error(
      "ADDRESS_TABLE_SNAPSHOT_UNAVAILABLE"
    );
  }

  const writable: string[] = [];
  const readonly: string[] = [];

  for (
    let index = 0;
    index < lookups.length;
    index++
  ) {
    const account = result.value[index];

    if (!account) {
      throw new Error(
        "ADDRESS_TABLE_NOT_FOUND"
      );
    }

    const table = decodeTable(account);

    if (
      table.lastExtendedSlot > BigInt(slot)
    ) {
      throw new Error(
        "ADDRESS_TABLE_SLOT_MISMATCH"
      );
    }

    const availableCount =
      table.lastExtendedSlot === BigInt(slot)
        ? table.lastExtendedStartIndex
        : table.addresses.length;

    function resolveIndex(
      addressIndex: number
    ) {
      if (
        !Number.isInteger(addressIndex) ||
        addressIndex < 0 ||
        addressIndex >= availableCount
      ) {
        throw new Error(
          "ADDRESS_TABLE_INDEX_UNAVAILABLE"
        );
      }

      return table.addresses[addressIndex];
    }

    for (const addressIndex of Array.from(
      lookups[index].writableIndexes
    )) {
      writable.push(
        resolveIndex(addressIndex)
      );
    }

    for (const addressIndex of Array.from(
      lookups[index].readonlyIndexes
    )) {
      readonly.push(
        resolveIndex(addressIndex)
      );
    }
  }

  return {
    writable,
    readonly,
    slot,
    rpcRequests: 1,
  };
}