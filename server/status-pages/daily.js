const { R } = require("redbean-node");
const { downtimes, timeOf } = require("../../src/util-outage-stats.js");
const { toSqlDateTime } = require("../mobile/time");

const DAYS = 90;
const DAY = 24 * 60 * 60;

/**
 * What happened per UTC day, for the bars on a status page. The page is public, so the cause of an outage stays out.
 * @param {number[]} monitorIds Monitors
 * @param {number} now Current time in milliseconds
 * @returns {Promise<Record<number, (object|null)[]>>} 90 days per monitor, oldest first. Null is a day without checks.
 * uptime is from 0 to 1, ping is null when unknown, downMs is the downtime inside that day, and outages are
 * { from, to } in milliseconds, where to is null while the outage is open.
 */
async function dailyStats(monitorIds, now = Date.now()) {
    const first = Math.floor(now / 1000 / DAY) * DAY - (DAYS - 1) * DAY;
    const rows = await R.knex("stat_daily")
        .whereIn("monitor_id", monitorIds)
        .where("timestamp", ">=", first)
        .select("monitor_id", "timestamp", "up", "down", "ping");
    const outages = await R.knex("outage")
        .whereIn("monitor_id", monitorIds)
        .where("kind", "down")
        .where((q) => q.whereNull("resolved_at").orWhere("resolved_at", ">", toSqlDateTime(new Date(first * 1000))))
        .select("monitor_id as monitorId", "started_at as startedAt", "resolved_at as resolvedAt");
    const result = Object.fromEntries(monitorIds.map((id) => [id, new Array(DAYS).fill(null)]));
    for (const row of rows) {
        const index = Math.round((row.timestamp - first) / DAY);
        const checks = row.up + row.down;
        if (index < DAYS && checks > 0) {
            const start = row.timestamp * 1000;
            // An outage that ended seconds into a day whose checks all passed belongs to the day before
            const own = row.down > 0 ? outages.filter((outage) => outage.monitorId === row.monitor_id) : [];
            const spans = downtimes(own, start, Math.min(start + DAY * 1000, now));
            result[row.monitor_id][index] = {
                uptime: row.up / checks,
                checks,
                failed: row.down,
                ping: row.ping > 0 ? Math.round(row.ping) : null,
                downMs: spans.reduce((sum, span) => sum + span.end - span.start, 0),
                outages: spans
                    .flatMap((span) => span.outages)
                    .map(({ startedAt, resolvedAt }) => ({
                        from: timeOf(startedAt),
                        to: resolvedAt ? timeOf(resolvedAt) : null,
                    })),
            };
        }
    }
    return result;
}

module.exports = { dailyStats };
