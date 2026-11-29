"use strict";

function shanghaiDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dateRangeForPeriod(period, now = new Date()) {
  const daysByPeriod = { day: 1, "three-days": 3, week: 7, month: 30 };
  const days = daysByPeriod[period] || daysByPeriod.month;
  const to = shanghaiDateKey(now);
  const start = new Date(`${to}T00:00:00+08:00`);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { from: shanghaiDateKey(start), to };
}

function orderBelongsToCustomer(order, customerId) {
  return Boolean(customerId) && String(order?.customerId || "") === String(customerId);
}

function customerPortalWorkOrderStatus(workOrder) {
  return String(workOrder?.order?.status || workOrder?.status || "");
}

function customerPortalWorkOrderIsActive(workOrder) {
  return !["已完成", "已发货", "已开票", "已取消"].includes(customerPortalWorkOrderStatus(workOrder));
}

function customerPortalOrders(state, customerId, period = "month", now = new Date()) {
  const customer = (state.customers || []).find((item) => item.id === customerId && item.active !== false);
  if (!customer) return [];
  const range = dateRangeForPeriod(period, now);
  const orders = new Map((state.orders || []).map((order) => [order.id, order]));
  const users = new Map((state.users || []).map((user) => [user.id, user]));
  const routes = state.routes || [];

  return (state.workOrders || []).flatMap((workOrder) => {
    const order = orders.get(workOrder.orderId);
    if (!orderBelongsToCustomer(order, customerId)) return [];
    const createdAt = shanghaiDateKey(workOrder.createdAt || order.createdAt);
    if (!createdAt || createdAt < range.from || createdAt > range.to) return [];
    const workOrderRoutes = routes.filter((route) => route.workOrderId === workOrder.id)
      .sort((a, b) => Number(a.sequence || 0) - Number(b.sequence || 0))
      .map((route) => {
        const latestReport = (state.reports || []).filter((report) => report.routeId === route.id)
          .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))[0];
        return ({
        id: route.id,
        processName: route.processName,
        status: route.status,
        planQty: Number(route.planQty || 0),
        completedQty: Number(route.completedQty || 0),
        progress: Math.min(100, Math.round(Number(route.completedQty || 0) / Math.max(1, Number(route.planQty || 0)) * 100)),
        reporterName: route.reporterName || users.get(latestReport?.reporterId || route.lastReporterId || route.assignedTo)?.name || "",
      });
      });
    const planned = workOrderRoutes.reduce((sum, route) => sum + route.planQty, 0);
    const completed = workOrderRoutes.reduce((sum, route) => sum + Math.min(route.planQty, route.completedQty), 0);
    return [{
      id: workOrder.id,
      workNo: workOrder.workNo || "",
      orderNo: order.orderNo || "",
      productName: workOrder.productName || order.productName || "",
      planQty: Number(workOrder.planQty || order.quantity || 0),
      quantityUnit: order.quantityUnit === "套" ? "套" : "件",
      status: order.status || workOrder.status || "",
      progress: planned ? Math.min(100, Math.round(completed / planned * 100)) : 0,
      dueDate: order.dueDate || "",
      shippedAt: order.shippedAt || "",
      createdAt: workOrder.createdAt || order.createdAt || "",
      customerName: customer?.name || "",
      routes: workOrderRoutes,
    }];
  }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function customerPortalSourceState(state, customerId) {
  const customer = (state.customers || []).find((item) => item.id === customerId && item.active !== false);
  if (!customer) return null;
  const orders = (state.orders || []).filter((order) => orderBelongsToCustomer(order, customerId));
  const orderIds = new Set(orders.map((order) => order.id));
  const workOrders = (state.workOrders || []).filter((workOrder) => orderIds.has(workOrder.orderId));
  const workOrderIds = new Set(workOrders.map((workOrder) => workOrder.id));
  const routes = (state.routes || []).filter((route) => workOrderIds.has(route.workOrderId));
  const routeIds = new Set(routes.map((route) => route.id));
  const reporterIds = new Set((state.reports || []).filter((report) => routeIds.has(report.routeId)).map((report) => report.reporterId));
  routes.forEach((route) => {
    if (route.lastReporterId || route.assignedTo) reporterIds.add(route.lastReporterId || route.assignedTo);
  });
  const users = (state.users || []).filter((user) => reporterIds.has(user.id)).map(({ id, name }) => ({ id, name }));
  return {
    customers: [{ id: customer.id, name: customer.name }],
    orders: orders.map((order) => ({
      id: order.id, orderNo: order.orderNo, customerId: customer.id, productName: order.productName,
      quantity: order.quantity, quantityUnit: order.quantityUnit, dueDate: order.dueDate,
      priority: order.priority, status: order.status, shippedAt: order.shippedAt, createdAt: order.createdAt,
    })),
    workOrders: workOrders.map((workOrder) => ({
      id: workOrder.id, orderId: workOrder.orderId, workNo: workOrder.workNo,
      productName: workOrder.productName, planQty: workOrder.planQty, status: workOrder.status,
      creationStatus: workOrder.creationStatus, createdAt: workOrder.createdAt, completedAt: workOrder.completedAt,
    })),
    routes: routes.map((route) => ({
      id: route.id, workOrderId: route.workOrderId, processId: route.processId,
      processName: route.processName, sequence: route.sequence, status: route.status,
      planQty: route.planQty, completedQty: route.completedQty, goodQty: route.goodQty,
      badQty: route.badQty, reworkQty: route.reworkQty, plannedStartDate: route.plannedStartDate,
      plannedEndDate: route.plannedEndDate, completedAt: route.completedAt,
      reporterName: route.reporterName || users.find((user) => user.id === (route.lastReporterId || route.assignedTo))?.name || "",
    })),
    reports: (state.reports || []).filter((report) => routeIds.has(report.routeId)).map((report) => ({
      id: report.id, workOrderId: report.workOrderId, routeId: report.routeId,
      reporterId: report.reporterId, createdAt: report.createdAt,
    })),
    users,
    exceptions: (state.exceptions || []).filter((item) => workOrderIds.has(item.workOrderId)).map((item) => ({
      id: item.id, workOrderId: item.workOrderId, routeId: item.routeId,
      qualityRouteId: item.qualityRouteId, issueRouteId: item.issueRouteId,
      source: item.source, status: item.status, createdAt: item.createdAt, reporterId: item.reporterId,
    })),
    drawings: [], attachments: [], deliveries: [], deliveryTrips: [], customerFeedbacks: [],
    settings: {}, processes: [], auditLogs: [], platformWebhookEvents: [],
  };
}

function customerPortalTvDashboard(dashboard) {
  const safeOrders = (items) => (items || []).map((order) => ({
    ...order,
    routes: (order.routes || []).map((route) => {
      const { assignedTo, lastReporterId, latestReport, ...safeRoute } = route;
      return safeRoute;
    }),
  }));
  return {
    ...dashboard,
    activeOrders: safeOrders(dashboard.activeOrders),
    delayedOrders: safeOrders(dashboard.delayedOrders),
    recentReports: (dashboard.recentReports || []).map(({ reporterId, ...report }) => report),
  };
}

module.exports = { customerPortalOrders, customerPortalSourceState, customerPortalTvDashboard, customerPortalWorkOrderIsActive, customerPortalWorkOrderStatus, dateRangeForPeriod, orderBelongsToCustomer };
