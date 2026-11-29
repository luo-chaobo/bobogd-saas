"use strict";

async function selectCompletions(connection, range, dateKey) {
  const [rows] = await connection.query(`SELECT id, order_id AS orderId,
    CAST(JSON_ARRAY(JSON_EXTRACT(payload, '$.completedAt')) AS CHAR CHARACTER SET utf8mb4) AS dates
    FROM bobo_work_orders_v2 WHERE BINARY JSON_UNQUOTE(JSON_EXTRACT(payload, '$.status')) = BINARY '已完成'
    ORDER BY source_position`);
  const completed = rows.map(({ id, orderId, dates }) => ({ id, orderId, completedAt: JSON.parse(dates)[0] }));
  const missing = completed.filter((item) => !item.completedAt || !dateKey(item.completedAt)).map((item) => item.id);
  if (missing.length) {
    const [routes] = await connection.execute(`SELECT work_order_id AS workOrderId,
      CAST(JSON_ARRAY(JSON_EXTRACT(payload, '$.completedAt'), JSON_EXTRACT(payload, '$.lastReportedAt')) AS CHAR CHARACTER SET utf8mb4) AS dates
      FROM bobo_routes_v2 WHERE work_order_id IN (SELECT id FROM JSON_TABLE(?, '$[*]' COLUMNS (id VARCHAR(191) PATH '$')) AS selected)
      AND BINARY JSON_UNQUOTE(JSON_EXTRACT(payload, '$.status')) = BINARY '已完成'`, [JSON.stringify(missing)]);
    const latest = new Map();
    for (const route of routes) {
      const [completedAt, lastReportedAt] = JSON.parse(route.dates);
      const value = completedAt || lastReportedAt;
      if (value && String(value) > String(latest.get(route.workOrderId) || "")) latest.set(route.workOrderId, value);
    }
    for (const item of completed) if (!item.completedAt || !dateKey(item.completedAt)) item.completedAt = latest.get(item.id) || "";
  }
  return completed.filter((item) => {
    const key = dateKey(item.completedAt);
    return key && key >= range.from && key <= range.to;
  });
}

module.exports = { selectCompletions };
