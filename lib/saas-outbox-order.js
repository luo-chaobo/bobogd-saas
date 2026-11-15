"use strict";

function hasEarlierUndeliveredEvent(events, current) {
  const order = current?.event?.externalOrderNumber;
  const sequence = current?.event?.sequence;
  if (typeof order !== "string" || !order || !Number.isSafeInteger(sequence) || sequence < 1) return false;
  return events.some((item) => item !== current && item.status !== "delivered"
    && item.event?.externalOrderNumber === order && Number.isSafeInteger(item.event?.sequence)
    && item.event.sequence < sequence);
}

module.exports = { hasEarlierUndeliveredEvent };
