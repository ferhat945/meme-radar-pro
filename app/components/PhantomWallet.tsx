
"use client";

import {
  useEffect,
  useState,
  useCallback,
} from "react";

import {
  Wallet,
  ShieldCheck,
  LogOut,
  Copy,
  Loader2,
} from "lucide-react";

type PhantomPublicKey = {
  toString(): string;
};

type PhantomProvider = {
  isPhantom?: boolean;
  isConnected?: boolean;
  publicKey?: PhantomPublicKey | null;

  connect(options?: {
    onlyIfTrusted?: boolean;
  }): Promise<{
    publicKey: PhantomPublicKey;
  }>;

  disconnect(): Promise<void>;

  on(
    event: string,
    callback: (...args: unknown[]) => void
  ): void;

  removeListener(
    event: string,
    callback: (...args: unknown[]) => void
  ): void;
};

type PhantomWindow = Window & {
  phantom?: {
    solana?: PhantomProvider;
  };
};

function getProvider(): PhantomProvider | null {
  if (typeof window === "undefined") {
    return null;
  }

  const provider = (window as PhantomWindow)
    .phantom?.solana;

  return provider?.isPhantom
    ? provider
    : null;
}

type Props = {
  onAddressChange?: (
    address: string | null
  ) => void;
};

export default function PhantomWallet({
  onAddressChange,
}: Props) {
  const [address, setAddress] =
    useState<string | null>(null);

  const [installed, setInstalled] =
    useState(false);

  const [loading, setLoading] =
    useState(false);

  const [error, setError] =
    useState("");

  const [copied, setCopied] =
    useState(false);

  const [ready, setReady] =
    useState(false);

  useEffect(() => {
    onAddressChange?.(address);
  }, [address, onAddressChange]);

  useEffect(() => {
    const provider = getProvider();

    queueMicrotask(() => {
      setInstalled(Boolean(provider));
      setReady(true);
    });

    if (!provider) return;

    let active = true;

    const handleConnect = () => {
      if (!active) return;

      setAddress(
        provider.publicKey?.toString() ?? null
      );

      setError("");
    };

    const handleDisconnect = () => {
      if (!active) return;

      setAddress(null);
      setCopied(false);
    };

    const handleAccountChanged = () => {
      if (!active) return;

      setAddress(
        provider.publicKey?.toString() ?? null
      );

      setCopied(false);
      setError("");
    };

    provider.on("connect", handleConnect);
    provider.on("disconnect", handleDisconnect);
    provider.on(
      "accountChanged",
      handleAccountChanged
    );

    if (provider.isConnected) {
      handleConnect();
    } else {
      provider
        .connect({ onlyIfTrusted: true })
        .then((result) => {
          if (active) {
            setAddress(
              result.publicKey.toString()
            );
          }
        })
        .catch(() => {
          // No previously trusted connection.
        });
    }

    return () => {
      active = false;

      provider.removeListener(
        "connect",
        handleConnect
      );

      provider.removeListener(
        "disconnect",
        handleDisconnect
      );

      provider.removeListener(
        "accountChanged",
        handleAccountChanged
      );
    };
  }, []);

  const connect = useCallback(async () => {
    const provider = getProvider();

    if (!provider) {
      setError(
        "Phantom eklentisi bulunamadi."
      );
      return;
    }

    setLoading(true);
    setError("");

    try {
      const result = await provider.connect();

      setAddress(
        result.publicKey.toString()
      );
    } catch {
      setError(
        "Cuzdan baglantisi reddedildi veya basarisiz oldu."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const provider = getProvider();

      if (provider) {
        await provider.disconnect();
      }

      setAddress(null);
      setCopied(false);
    } catch {
      setError(
        "Cuzdan baglantisi kesilemedi."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const copyAddress = async () => {
    if (!address) return;

    try {
      await navigator.clipboard.writeText(
        address
      );

      setCopied(true);
    } catch {
      setError("Adres kopyalanamadi.");
    }
  };

  const shortAddress = address
    ? `${address.slice(0, 8)}...${address.slice(-8)}`
    : "";

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 p-5 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-violet-500/10 p-3">
            <Wallet className="h-6 w-6 text-violet-400" />
          </div>

          <div>
            <h2 className="font-semibold">
              Phantom Cüzdan
            </h2>

            <p className="text-sm text-slate-400">
              Solana gerçek işlem bağlantısı
            </p>
          </div>
        </div>

        {address ? (
          <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-sm text-emerald-400">
            Bağlı
          </span>
        ) : (
          <span className="rounded-full bg-slate-800 px-3 py-1 text-sm text-slate-400">
            Bağlı değil
          </span>
        )}
      </div>

      <div className="mt-5">
        {!ready ? (
          <p className="text-sm text-slate-400">
            Cüzdan kontrol ediliyor...
          </p>
        ) : address ? (
          <div className="flex flex-wrap items-center gap-3">
            <div
              className="rounded-lg border border-slate-800 bg-slate-900 px-4 py-3 font-mono text-sm"
              title={address}
            >
              {shortAddress}
            </div>

            <button
              type="button"
              onClick={copyAddress}
              className="flex items-center gap-2 rounded-lg bg-slate-800 px-4 py-3 text-sm hover:bg-slate-700"
            >
              <Copy className="h-4 w-4" />

              {copied
                ? "Kopyalandı"
                : "Adresi kopyala"}
            </button>

            <button
              type="button"
              onClick={disconnect}
              disabled={loading}
              className="flex items-center gap-2 rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-400 hover:bg-red-500/20 disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" />
              Bağlantıyı kes
            </button>
          </div>
        ) : installed ? (
          <button
            type="button"
            onClick={connect}
            disabled={loading}
            className="flex items-center gap-2 rounded-lg bg-violet-600 px-5 py-3 font-medium text-white hover:bg-violet-500 disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Wallet className="h-5 w-5" />
            )}

            {loading
              ? "Bağlanıyor..."
              : "Phantom Cüzdanı Bağla"}
          </button>
        ) : (
          <a
            href="https://phantom.com/download"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-5 py-3 font-medium text-white"
          >
            <Wallet className="h-5 w-5" />
            Phantom Yükle
          </a>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-400"
        >
          {error}
        </div>
      )}

      <div className="mt-5 flex items-start gap-2 border-t border-slate-800 pt-4 text-xs text-slate-400">
        <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />

        <span>
          Bu bağlantı gizli anahtarınızı istemez.
          Cüzdan bağlantısı tek başına para
          transferi gerçekleştirmez.
        </span>
      </div>
    </div>
  );
}
