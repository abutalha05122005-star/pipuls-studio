import { randomUUID } from 'node:crypto';
import net from 'node:net';
import { AppError } from '@shared/errors';
import type { Tunnel } from '@shared/types';
import type { SessionManager } from './sessions';

/** Local ports on this computer that lead to a port on, or reachable from, the device. */
export class TunnelManager {
  private readonly tunnels = new Map<string, { info: Tunnel; server: net.Server; sockets: Set<net.Socket> }>();

  constructor(private readonly sessions: SessionManager) {
    sessions.on('closed', (id) => {
      for (const t of this.list(id)) this.remove(t.id);
    });
  }

  list(sessionId?: string): Tunnel[] {
    return [...this.tunnels.values()].map((t) => t.info).filter((t) => !sessionId || t.sessionId === sessionId);
  }

  async create(input: Omit<Tunnel, 'id'>): Promise<Tunnel> {
    this.sessions.connection(input.sessionId);
    const sockets = new Set<net.Socket>();
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => socket.destroy());
      let opening;
      try {
        opening = this.sessions.connection(input.sessionId).forward(input.remoteHost, input.remotePort);
      } catch {
        return socket.destroy();
      }
      opening.then(
        (channel) => {
          channel.on('error', () => socket.destroy());
          channel.on('close', () => socket.destroy());
          socket.on('close', () => channel.close());
          socket.pipe(channel).pipe(socket);
        },
        () => socket.destroy()
      );
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        const reason =
          err.code === 'EADDRINUSE'
            ? `Port ${input.localPort} is already in use on this computer. Pick another one.`
            : err.code === 'EACCES'
              ? `This computer does not allow port ${input.localPort}. Pick one above 1024.`
              : err.message;
        reject(new AppError('invalid', reason));
      });
      // Only this computer can use the tunnel, not the rest of the network.
      server.listen(input.localPort, '127.0.0.1', resolve);
    });
    server.on('error', () => {});
    const info: Tunnel = { ...input, id: randomUUID(), localPort: (server.address() as net.AddressInfo).port };
    info.label ||= `${info.remoteHost}:${info.remotePort}`;
    this.tunnels.set(info.id, { info, server, sockets });
    return info;
  }

  remove(id: string): void {
    const tunnel = this.tunnels.get(id);
    if (!tunnel) return;
    this.tunnels.delete(id);
    tunnel.server.close();
    for (const socket of tunnel.sockets) socket.destroy();
  }
}
