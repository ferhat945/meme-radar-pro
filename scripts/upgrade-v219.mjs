
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const FILE =
  "app/components/RealTradingDashboard.tsx";

const BACKUP = path.join(
  "backups",
  `v219-${Date.now()}`
);

const original = fs.readFileSync(
  FILE,
  "utf8"
);

function replaceOnce(source, from, to) {
  if (
    source.split(from).length !== 2
  ) {
    throw new Error(
      "Expected unique block not found: " +
      from.slice(0, 80)
    );
  }

  return source.replace(from, to);
}

try {
  fs.mkdirSync(BACKUP, {
    recursive: true,
  });

  fs.writeFileSync(
    path.join(
      BACKUP,
      "RealTradingDashboard.tsx.bak"
    ),
    original
  );

  let source = original;

  source = replaceOnce(
    source,
    'import PhantomWallet from "./PhantomWallet";',
    `import PhantomWallet from "./PhantomWallet";
import RealOrderPanel from "./RealOrderPanel";`
  );

  source = replaceOnce(
    source,
    "  const quoteLock = useRef(false);",
    `  const quoteLock = useRef(false);

  const [preparingOrder, setPreparingOrder] =
    useState(false);

  const handleOrderBusy = useCallback(
    (value: boolean) => {
      quoteLock.current = value;
      setPreparingOrder(value);
    },
    []
  );`
  );

  source = source.replaceAll(
    "disabled={busy}",
    "disabled={busy || preparingOrder}"
  );

  source = replaceOnce(
    source,
    "disabled={busy || !selectedMint || stale}",
    "disabled={busy || preparingOrder || !selectedMint || stale}"
  );

  source = replaceOnce(
    source,
    "Meme Radar Pro V2.1.1",
    "Meme Radar Pro V2.1.9"
  );

  const buttonStart =
    source.indexOf(
      '<button',
      source.indexOf(
        "Ağ maliyetleri ve token güvenliği"
      )
    );

  const oldMessage =
    "Gerçek işlem gönderme altyapısı henüz etkin değil.";

  const messageStart =
    source.indexOf(
      oldMessage,
      buttonStart
    );

  if (
    buttonStart < 0 ||
    messageStart < 0
  ) {
    throw new Error(
      "Real buy button block not found"
    );
  }

  const oldBlockEnd =
    source.indexOf(
      "</div>",
      messageStart
    ) + "</div>".length;

  const oldBlock = source.slice(
    buttonStart,
    oldBlockEnd
  );

  if (
    !oldBlock.includes(
      "Gerçek Alım Yap"
    ) ||
    !oldBlock.includes(
      "cursor-not-allowed"
    )
  ) {
    throw new Error(
      "Unexpected buy button block"
    );
  }

  source =
    source.slice(0, buttonStart) +
    `<RealOrderPanel
            address={address}
            mint={selectedMint}
            amount={amount}
            stale={stale}
            disabled={busy}
            onBusyChange={handleOrderBusy}
          />` +
    source.slice(oldBlockEnd);

  source = replaceOnce(
    source,
    "Search, ShieldCheck, RefreshCw, AlertTriangle",
    "Search, ShieldCheck, RefreshCw"
  );

  fs.writeFileSync(
    FILE,
    source,
    "utf8"
  );

  execSync(
    "npx tsc --noEmit",
    {
      stdio: "inherit",
    }
  );

  console.log(
    "\nV2.1.9 INSTALL SUCCESS"
  );

  console.log(
    "Real order preparation: ENABLED"
  );

  console.log(
    "Order history: ENABLED"
  );

  console.log(
    "Real execution: DISABLED"
  );

  console.log(
    "Opportunity scoring: UNCHANGED"
  );

  console.log(
    "Paper trading: UNCHANGED"
  );

  console.log(
    "Background RPC requests added: 0"
  );

  console.log(
    `Backup: ${BACKUP}`
  );

} catch (error) {
  fs.writeFileSync(
    FILE,
    original,
    "utf8"
  );

  console.error(
    "INSTALL FAILED:",
    error.message
  );

  console.log(
    "Original dashboard restored."
  );

  process.exitCode = 1;
}
