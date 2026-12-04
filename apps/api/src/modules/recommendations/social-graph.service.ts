import { Inject, Injectable, OnApplicationBootstrap, OnApplicationShutdown, Optional } from '@nestjs/common';
import neo4j, { Driver } from 'neo4j-driver';
import { PrismaService } from '../../database/postgres/prisma.service';
import { JsonLogger } from '../../observability/json.logger';
import { outboxSetting } from '../outbox/outbox.processor';

export const NEO4J_DRIVER = 'NEO4J_DRIVER';

// Neo4j es un modelo de lectura del grafo social. PostgreSQL sigue siendo la fuente de verdad:
// un sincronizador copia las amistades aceptadas cada NEO4J_SYNC_INTERVAL_MS (consistencia eventual).
@Injectable()
export class SocialGraphService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly interval = outboxSetting('NEO4J_SYNC_INTERVAL_MS', 30000, 1000, 3600000);
  private readonly timeoutMs = outboxSetting('NEO4J_QUERY_TIMEOUT_MS', 2000, 100, 30000);
  private readonly driver?: Driver;
  private stopped = false;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;

  constructor(private readonly prisma: PrismaService, @Optional() @Inject(NEO4J_DRIVER) driver?: Driver) {
    this.driver = driver ?? (process.env.NEO4J_ENABLED === 'true' ? neo4j.driver(
      process.env.NEO4J_URI || 'bolt://localhost:7687',
      neo4j.auth.basic(process.env.NEO4J_USER || 'neo4j', process.env.NEO4J_PASSWORD || ''),
      { connectionTimeout: this.timeoutMs, connectionAcquisitionTimeout: this.timeoutMs },
    ) : undefined);
  }

  get enabled() { return Boolean(this.driver); }

  private async run(cypher: string, params: Record<string, unknown> = {}) {
    const session = this.driver!.session();
    try { return (await session.run(cypher, params, { timeout: this.timeoutMs })).records; }
    finally { await session.close(); }
  }

  /** Amigos de amigos que aún no son amigos, con su número de amigos en común. */
  async friendsOfFriends(userId: string, limit: number): Promise<Map<string, number>> {
    const records = await this.run(`
      MATCH (me:User {id: $userId})-[:FRIEND]-(f:User)-[:FRIEND]-(c:User)
      WHERE c <> me AND NOT (me)-[:FRIEND]-(c)
      RETURN c.id AS id, count(DISTINCT f) AS mutual
      ORDER BY mutual DESC, id LIMIT $limit`, { userId, limit: neo4j.int(limit) });
    return new Map(records.map(r => [r.get('id') as string, (r.get('mutual') as { toNumber(): number }).toNumber()]));
  }

  /** Reemplaza las aristas FRIEND del grafo por las amistades aceptadas entre perfiles personales. */
  // shortcut: copia completa O(E) en cada ciclo; con muchos miles de amistades, pasar a eventos incrementales por el outbox.
  async sync() {
    const rows = await this.prisma.friendship.findMany({
      where: { status: 'ACCEPTED', requester: { profileType: 'personal' }, addressee: { profileType: 'personal' } },
      select: { requesterId: true, addresseeId: true },
    });
    const edges = rows.map(r => [r.requesterId, r.addresseeId].sort());
    const session = this.driver!.session();
    try {
      await session.run('CREATE CONSTRAINT user_id IF NOT EXISTS FOR (u:User) REQUIRE u.id IS UNIQUE');
      await session.executeWrite(async tx => {
        await tx.run(`
          UNWIND $edges AS e
          MERGE (a:User {id: e[0]}) MERGE (b:User {id: e[1]}) MERGE (a)-[:FRIEND]-(b)`, { edges });
        await tx.run(`
          MATCH (a:User)-[r:FRIEND]-(b:User) WHERE a.id < b.id AND NOT [a.id, b.id] IN $edges DELETE r`, { edges });
        await tx.run('MATCH (u:User) WHERE NOT (u)--() DELETE u');
      });
    } finally { await session.close(); }
    return edges.length;
  }

  onApplicationBootstrap() {
    if (this.enabled) this.schedule(0);
  }

  private schedule(delay = this.interval) {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.sync()
        .then(edges => { new JsonLogger().log({ event: 'neo4j_sync', edges }); })
        .catch(error => { new JsonLogger().warn({ event: 'neo4j_sync_failed', message: error?.message }); })
        .finally(() => this.schedule());
    }, delay);
    this.timer.unref();
  }

  async onApplicationShutdown() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
    await this.driver?.close();
  }
}
