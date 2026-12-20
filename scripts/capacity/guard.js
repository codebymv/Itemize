'use strict';

/**
 * Loopback only. Required by the harness and preloaded with `node -r` into
 * every Node process it starts. A socket may only reach 127.0.0.1 on a port
 * the harness opened, a server may only listen on 127.0.0.1, and names are
 * never resolved. A refused attempt is counted and named on stderr, which the
 * harness reads back from the log of that process.
 *
 * Allowed ports come from CAPACITY_ALLOWED_PORTS or from allow().
 */
const dgram = require('node:dgram');
const dns = require('node:dns');
const net = require('node:net');

const HOST = '127.0.0.1';
const MARKER = 'capacity-guard refused';
const state = { ports: new Set(), refused: 0 };

function allow(ports) {
  for (const port of ports) state.ports.add(Number(port));
}

function refuse(target) {
  state.refused += 1;
  try {
    process.stderr.write(`${MARKER} ${target}\n`);
  } catch {
    // The count is still kept when stderr is closed.
  }
  return Object.assign(new Error('Refused by the capacity harness: loopback only'), { code: 'ECONNREFUSED' });
}

function install() {
  if (net.Socket.prototype.connect.capacityGuard) return;
  allow((process.env.CAPACITY_ALLOWED_PORTS ?? '').split(',').filter(Boolean));

  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    const first = Array.isArray(args[0]) ? args[0] : args;
    const options = first[0] !== null && typeof first[0] === 'object'
      ? first[0] : { port: first[0], host: first[1] };
    if (options.path || options.host !== HOST || !state.ports.has(Number(options.port))) {
      const error = refuse(options.path ? 'a local pipe' : `${options.host ?? 'localhost'}:${options.port}`);
      // Fails like an unreachable host, on the next tick, so callers take their normal error path.
      process.nextTick(() => this.destroy(error));
      return this;
    }
    return connect.apply(this, args);
  };
  net.Socket.prototype.connect.capacityGuard = true;

  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function guardedListen(...args) {
    const callback = typeof args[args.length - 1] === 'function' ? args.pop() : undefined;
    const options = args[0] !== null && typeof args[0] === 'object'
      ? { ...args[0] } : { port: args[0], backlog: typeof args[1] === 'number' ? args[1] : args[2] };
    if (options.path || options.fd !== undefined || options.handle || options._handle) {
      throw refuse('a listener that is not loopback TCP');
    }
    if (options.backlog === undefined) delete options.backlog;
    // Without a host Node listens on every interface. Pin it.
    options.host = HOST;
    return callback ? listen.call(this, options, callback) : listen.call(this, options);
  };

  // Node looks up the literal 127.0.0.1 when it listens, which never leaves the machine. Nothing else resolves.
  const guardName = (name, original, promised) => function guardedLookup(...args) {
    if (name === 'lookup' && args[0] === HOST) return original.apply(this, args);
    const error = Object.assign(refuse(`name ${name}`), { code: 'ENOTFOUND' });
    if (promised) return Promise.reject(error);
    const callback = args[args.length - 1];
    if (typeof callback !== 'function') throw error;
    process.nextTick(callback, error);
    return undefined;
  };
  const lookups = [
    'lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveNs',
    'resolveSrv', 'resolveTxt', 'reverse',
  ];
  for (const [target, promised] of [
    [dns, false], [dns.Resolver.prototype, false], [dns.promises, true], [dns.promises.Resolver.prototype, true],
  ]) {
    for (const name of lookups) {
      if (typeof target[name] === 'function') target[name] = guardName(name, target[name], promised);
    }
  }

  for (const name of ['send', 'connect', 'bind']) {
    dgram.Socket.prototype[name] = function refusedDatagram() {
      throw refuse(`datagram ${name}`);
    };
  }
}

install();

module.exports = { HOST, MARKER, allow, refused: () => state.refused };
