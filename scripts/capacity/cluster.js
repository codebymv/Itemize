'use strict';

/**
 * A disposable PostgreSQL 17 cluster for one capacity run: its own data
 * directory, a free loopback port and a random superuser. It follows
 * scripts/interview/index.js. No other PostgreSQL service is ever contacted.
 */
const { execFileSync, spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { HOST, allow } = require('./guard');

/** The port of the PostgreSQL service that already runs on this machine. Never ours. */
const FOREIGN_PORT = 5432;

async function freePort(taken = []) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const socket = net.createServer().listen(0, HOST);
    await once(socket, 'listening');
    const { port } = socket.address();
    socket.close();
    await once(socket, 'close');
    if (port !== FOREIGN_PORT && !taken.includes(port)) return port;
  }
  throw new Error('No free loopback port was found');
}

function createCluster({ directory, system, logs }) {
  const bin = path.join(system.ProgramFiles, 'PostgreSQL', '17', 'bin');
  const data = path.join(directory, 'data');
  const tool = (name) => path.join(bin, `${name}.exe`);
  const options = { cwd: directory, env: system, windowsHide: true };

  const cluster = {
    host: HOST,
    port: null,
    pool: null,
    /** Everything the API needs to connect. Held in memory only. */
    credentials: null,

    async start() {
      for (const name of ['initdb', 'pg_ctl', 'postgres']) {
        if (!fs.existsSync(tool(name))) throw new Error(`PostgreSQL 17 was not found in ${bin}`);
      }
      const user = `capacity_${randomBytes(8).toString('hex')}`;
      const password = randomBytes(32).toString('hex');
      const passwordFile = path.join(directory, 'password');
      fs.writeFileSync(passwordFile, `${password}\n`, { flag: 'wx' });
      const output = fs.openSync(path.join(logs, 'initdb.log'), 'w');
      try {
        execFileSync(tool('initdb'), [
          '-D', data, '-U', user, '--auth=scram-sha-256', `--pwfile=${passwordFile}`,
          '--locale=C', '--encoding=UTF8', '--no-sync',
        ], { ...options, stdio: ['ignore', output, output] });
      } finally {
        fs.closeSync(output);
        fs.unlinkSync(passwordFile);
      }

      // Another process can take a port between the probe and the bind, so try again on a new one.
      let started = false;
      for (let attempt = 0; attempt < 3 && !started; attempt += 1) {
        cluster.port = await freePort();
        // pg_ctl keeps an inherited pipe open, so its output is never captured. It writes to its own log.
        const result = spawnSync(tool('pg_ctl'), [
          '-D', data, '-w', '-t', '60', '-l', path.join(logs, 'postgres.log'),
          '-o', `-h ${HOST} -p ${cluster.port}`, 'start',
        ], { ...options, stdio: 'ignore' });
        started = result.status === 0;
      }
      if (!started) throw new Error('The disposable PostgreSQL cluster did not start');

      allow([cluster.port]);
      cluster.credentials = { host: HOST, port: cluster.port, user, password, database: 'postgres' };
      cluster.pool = new (require('pg').Pool)({ ...cluster.credentials, ssl: false, max: 4 });
      // A lost connection must not crash the harness. The next query reports it.
      cluster.pool.on('error', () => {});

      const { rows: [server] } = await cluster.pool.query(`
        SELECT current_setting('data_directory') AS directory,
               current_setting('server_version_num')::int / 10000 AS major,
               host(inet_server_addr()) AS address,
               inet_server_port() AS port`);
      if (server.major !== 17 || server.address !== HOST || server.port !== cluster.port
        || fs.realpathSync(server.directory) !== fs.realpathSync(data)) {
        throw new Error('Connected to an unexpected database');
      }
    },

    /** Facts about the server for the report. */
    async describe() {
      const names = [
        'server_version', 'max_connections', 'shared_buffers', 'work_mem', 'fsync', 'synchronous_commit',
        'wal_level', 'effective_cache_size',
      ];
      const { rows } = await cluster.pool.query(
        'SELECT name, current_setting(name) AS value FROM unnest($1::text[]) AS name', [names],
      );
      return Object.fromEntries(rows.map((row) => [row.name, row.value]));
    },

    async close() {
      if (cluster.pool && !cluster.pool.ending) await cluster.pool.end();
    },

    /** Synchronous so that it can also run while the process exits. */
    stop() {
      if (!fs.existsSync(path.join(data, 'postmaster.pid'))) return;
      for (const mode of ['fast', 'immediate']) {
        const result = spawnSync(tool('pg_ctl'), ['-D', data, '-m', mode, '-w', '-t', '30', 'stop'],
          { ...options, stdio: 'ignore' });
        if (result.status === 0 || !fs.existsSync(path.join(data, 'postmaster.pid'))) return;
      }
      throw new Error('The disposable PostgreSQL cluster did not stop');
    },
  };
  return cluster;
}

module.exports = { HOST, createCluster, freePort };
