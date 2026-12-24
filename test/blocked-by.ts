import { PrismaService } from '../src/prisma/prisma.service';

/** `pid` 가 잡은 잠금을 직접, 또는 앞서 기다리는 접속을 거쳐 기다리는 접속 수. 다른 잠금 대기는 세지 않는다. */
export async function countBlockedBy(
  prisma: PrismaService,
  pid: number,
): Promise<number> {
  const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
    WITH RECURSIVE blocked(pid) AS (
      SELECT pid FROM pg_stat_activity
       WHERE ${pid}::int = ANY (pg_blocking_pids(pid))
      UNION
      SELECT a.pid FROM pg_stat_activity a
        JOIN blocked b ON b.pid = ANY (pg_blocking_pids(a.pid))
    )
    SELECT count(*)::int AS waiting FROM blocked`;
  return waiting;
}
