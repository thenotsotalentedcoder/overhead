// Development: tracker server + Vite dev server (hot reload) together.
import { spawn } from 'node:child_process';
const run = (cmd, args) => spawn(cmd, args, { stdio: 'inherit', shell: true });
const server = run('npx', ['tsx', 'watch', 'server/main.ts']);
const vite = run('npx', ['vite']);
const stop = () => { server.kill(); vite.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
