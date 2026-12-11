
"use client";

import { VersionedTransaction } from "@solana/web3.js";

type SigningProvider = {
  isPhantom?: boolean;
  isConnected?: boolean;

  publicKey?: {
    toString(): string;
  } | null;

  signTransaction(
    transaction: VersionedTransaction
  ): Promise<VersionedTransaction>;
};

type PhantomWindow = Window & {
  phantom?: {
    solana?: SigningProvider;
  };
};

function getSigningProvider(): SigningProvider {
  if (typeof window === "undefined") {
    throw new Error("BROWSER_REQUIRED");
  }

  const provider =
    (window as PhantomWindow).phantom?.solana;

  if (!provider?.isPhantom) {
    throw new Error("PHANTOM_NOT_FOUND");
  }

  if (!provider.isConnected || !provider.publicKey) {
    throw new Error("PHANTOM_NOT_CONNECTED");
  }

  if (typeof provider.signTransaction !== "function") {
    throw new Error("PHANTOM_SIGNING_UNAVAILABLE");
  }

  return provider;
}

function decodeBase64(value: string): Uint8Array {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 10000
  ) {
    throw new Error("INVALID_TRANSACTION");
  }

  const binary = atob(value);

  return Uint8Array.from(
    binary,
    (character) => character.charCodeAt(0)
  );
}

function encodeBase64(value: Uint8Array): string {
  let binary = "";

  for (const byte of value) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function equalBytes(
  first: Uint8Array,
  second: Uint8Array
): boolean {
  if (first.length !== second.length) {
    return false;
  }

  return first.every(
    (value, index) => value === second[index]
  );
}

let signingInProgress = false;

export function inspectJupiterTransaction(
  transactionBase64: string,
  expectedAddress: string
) {
  const transaction =
    VersionedTransaction.deserialize(
      decodeBase64(transactionBase64)
    );

  const signerCount =
    transaction.message.header.numRequiredSignatures;

  const requiredSigners =
    transaction.message.staticAccountKeys
      .slice(0, signerCount)
      .map((key) => key.toString());

  const signerIndex =
    requiredSigners.indexOf(expectedAddress);

  if (signerIndex < 0) {
    throw new Error("WALLET_NOT_REQUIRED_SIGNER");
  }

  return {
    transaction,
    signerIndex,
    requiredSigners,
  };
}

export async function signJupiterTransaction(
  transactionBase64: string,
  expectedAddress: string
): Promise<string> {
  if (signingInProgress) {
    throw new Error("SIGNING_ALREADY_IN_PROGRESS");
  }

  signingInProgress = true;

  try {
    const provider = getSigningProvider();

    if (
      provider.publicKey?.toString() !==
      expectedAddress
    ) {
      throw new Error("WALLET_ADDRESS_CHANGED");
    }

    const {
      transaction,
      signerIndex,
    } = inspectJupiterTransaction(
      transactionBase64,
      expectedAddress
    );

    const originalMessage =
      Uint8Array.from(
        transaction.message.serialize()
      );

    const originalSignatures =
      transaction.signatures.map(
        (signature) => Uint8Array.from(signature)
      );

    const signed =
      await provider.signTransaction(transaction);

    if (
      provider.publicKey?.toString() !==
      expectedAddress
    ) {
      throw new Error("WALLET_ADDRESS_CHANGED");
    }

    if (
      !equalBytes(
        originalMessage,
        signed.message.serialize()
      )
    ) {
      throw new Error("TRANSACTION_MESSAGE_CHANGED");
    }

    if (
      signed.signatures.length !==
      originalSignatures.length
    ) {
      throw new Error("SIGNATURE_COUNT_MISMATCH");
    }

    const signature =
      signed.signatures[signerIndex];

    if (
      !signature ||
      signature.length !== 64 ||
      signature.every((byte) => byte === 0)
    ) {
      throw new Error("WALLET_SIGNATURE_MISSING");
    }

    for (
      let index = 0;
      index < originalSignatures.length;
      index++
    ) {
      if (index === signerIndex) continue;

      const original =
        originalSignatures[index];

      if (
        original.some((byte) => byte !== 0) &&
        !equalBytes(
          original,
          signed.signatures[index]
        )
      ) {
        throw new Error(
          "EXISTING_SIGNATURE_CHANGED"
        );
      }
    }

    return encodeBase64(signed.serialize());

  } finally {
    signingInProgress = false;
  }
}
