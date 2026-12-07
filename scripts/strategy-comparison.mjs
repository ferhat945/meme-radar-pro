
import { spawn } from "node:child_process";

const children = [
  "strategy-opportunity-monitor.mjs",
  "strategy-signal-monitor.mjs",
].map(file =>
  spawn(process.execPath, ["scripts/" + file], {
    stdio: "inherit",
    windowsHide: true,
  })
);

let stopping = false;

function stop() {
  if (stopping) return;
  stopping = true;

  for (const child of children) {
    if (child.exitCode === null) {
      child.kill();
    }
  }
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);

for (const child of children) {
  child.on("error", error => {
    console.error(error.message);
    process.exitCode = 1;
    stop();
  });

  child.on("exit", code => {
    if (!stopping) {
      process.exitCode = code || 1;
      stop();
    }
  });
}
