import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverScript = path.join(__dirname, 'server.js');
const workerScript = path.join(__dirname, 'worker.js');

const children: ChildProcess[] = [];
let shuttingDown = false;

function launchProcess(label: string, scriptPath: string): ChildProcess {
  const child = spawn(process.execPath, [scriptPath], {
    stdio: 'inherit',
    env: process.env,
  });

  child.on('exit', (code, signal) => {
    console.log(`[runner:${label}] exited (code=${code}, signal=${signal})`);
    if (!shuttingDown && code !== 0) {
      console.log(`[runner:${label}] restarting in 2s...`);
      setTimeout(() => {
        if (!shuttingDown) {
          const idx = children.indexOf(child);
          const replacement = launchProcess(label, scriptPath);
          if (idx >= 0) children[idx] = replacement;
        }
      }, 2000);
    }
  });

  return child;
}

children.push(launchProcess('api', serverScript));
setTimeout(() => {
  if (!shuttingDown) {
    children.push(launchProcess('worker', workerScript));
  }
}, 800);

function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[runner] Received ${signal}, forwarding to child processes...`);
  for (const child of children) {
    if (!child.killed) {
      child.kill(signal);
    }
  }
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
