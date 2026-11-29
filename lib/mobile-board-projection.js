"use strict";

function projectMobileWorkOrder(workOrder) {
  const { id, workNo, productName, status, planQty, currentProcess, progress } = workOrder;
  return {
    id, workNo, productName, status, planQty, currentProcess, progress,
    order: { dueDate: workOrder.order?.dueDate, quantityUnit: workOrder.order?.quantityUnit },
    customer: { name: workOrder.customer?.name },
    routes: (workOrder.routes || []).map(({ id: routeId, processName, status: routeStatus }) => ({ id: routeId, processName, status: routeStatus })),
  };
}

module.exports = { projectMobileWorkOrder };
