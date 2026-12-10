// PORTABILITY: node-postgres returns TIMESTAMPTZ as a Date; SQLite returns the TEXT we stored
// (always written by the app as Date#toISOString()). Normalising here makes both identical.
const toIso = (value) => (value instanceof Date ? value.toISOString() : value);

const toOrder = (row) => ({
  id: row.id,
  orderNo: row.order_no,
  productName: row.product_name,
  quantity: row.quantity,
  status: row.status,
  dueDate: row.due_date,
  version: row.version,
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
});

/** @param db a knex instance or transaction */
export function createOrderRepository(db) {
  const orders = () => db('production_orders');

  return {
    async list({ status, limit, offset }) {
      const filtered = orders().modify((q) => {
        if (status) q.where({ status });
      });
      const [rows, [{ total }]] = await Promise.all([
        filtered.clone().orderBy([{ column: 'due_date' }, { column: 'id' }]).limit(limit).offset(offset),
        filtered.clone().count({ total: '*' }),
      ]);
      // PORTABILITY: pg returns COUNT(*) as a string (bigint); SQLite returns a number.
      return { rows: rows.map(toOrder), total: Number(total) };
    },

    async findById(id) {
      const row = await orders().where({ id }).first();
      return row ? toOrder(row) : null;
    },

    async findByOrderNo(orderNo) {
      const row = await orders().where({ order_no: orderNo }).first();
      return row ? toOrder(row) : null;
    },

    // PORTABILITY: no .returning(). Callers re-read by the app-generated, unique order_no.
    async insert(o) {
      await orders().insert({
        order_no: o.orderNo,
        product_name: o.productName,
        quantity: o.quantity,
        status: o.status,
        due_date: o.dueDate,
        version: o.version,
        created_at: o.createdAt,
        updated_at: o.updatedAt,
      });
    },

    /** Compare-and-set on version. Returns the affected row count (knex normalises this on both drivers). */
    updateStatus({ id, version, status, updatedAt }) {
      return orders()
        .where({ id, version })
        .update({ status, version: version + 1, updated_at: updatedAt });
    },

    async insertStatusEvent({ orderId, fromStatus, toStatus, createdAt }) {
      await db('order_status_events').insert({
        order_id: orderId,
        from_status: fromStatus,
        to_status: toStatus,
        created_at: createdAt,
      });
    },

    /**
     * Next per-day sequence number. MUST run inside a transaction: on pg the UPDATE row lock
     * serialises concurrent callers until commit; SQLite allows a single writer anyway.
     * PORTABILITY: ON CONFLICT DO NOTHING exists in both (pg >= 9.5, SQLite >= 3.24), and
     * the value is read back with a SELECT rather than UPDATE ... RETURNING.
     */
    async nextOrderSeq(day) {
      const counters = () => db('order_no_counters').where({ day });
      await db('order_no_counters').insert({ day, last_no: 0 }).onConflict('day').ignore();
      await counters().increment('last_no', 1);
      const { last_no: lastNo } = await counters().first('last_no');
      return lastNo;
    },
  };
}
