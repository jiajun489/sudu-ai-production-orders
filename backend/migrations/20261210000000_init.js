// Migrations are frozen snapshots: values are inlined, not imported from app code.
const STATUSES = ['PENDING', 'IN_PROGRESS', 'COMPLETED'];

export async function up(knex) {
  const isPg = knex.client.config.client === 'pg';

  // PORTABILITY: column types intentionally differ. pg gets real DATE / TIMESTAMPTZ;
  // SQLite has no date types, so TEXT (ISO-8601 strings written by the app).
  const dateCol = (t, name) => (isPg ? t.date(name) : t.text(name));
  const timestampCol = (t, name) => (isPg ? t.timestamp(name, { useTz: true }) : t.text(name));

  await knex.schema.createTable('production_orders', (t) => {
    t.increments('id');
    t.string('order_no', 20).notNullable().unique();
    t.string('product_name', 200).notNullable();
    t.integer('quantity').notNullable().checkPositive();
    t.string('status', 20).notNullable().checkIn(STATUSES);
    dateCol(t, 'due_date').notNullable();
    t.integer('version').notNullable().defaultTo(1).checkPositive();
    timestampCol(t, 'created_at').notNullable();
    timestampCol(t, 'updated_at').notNullable();

    t.index(['due_date', 'id']);
    t.index(['status', 'due_date', 'id']);

    // PORTABILITY: SQLite-only defence in depth (pg's DATE type already rejects bad dates).
    // date() normalises or returns NULL for garbage; `IS` is NULL-safe, so both fail the check.
    if (!isPg) t.check('date(??) IS ??', ['due_date', 'due_date'], 'production_orders_due_date_valid');
  });

  await knex.schema.createTable('order_status_events', (t) => {
    t.increments('id');
    t.integer('order_id').notNullable().references('id').inTable('production_orders');
    t.string('from_status', 20).nullable().checkIn(STATUSES); // NULL = order creation
    t.string('to_status', 20).notNullable().checkIn(STATUSES);
    timestampCol(t, 'created_at').notNullable();

    t.index(['order_id', 'created_at']);
  });

  await knex.schema.createTable('order_no_counters', (t) => {
    t.string('day', 10).primary(); // business date YYYY-MM-DD, Asia/Kuala_Lumpur
    t.integer('last_no').notNullable().defaultTo(0);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('order_no_counters');
  await knex.schema.dropTable('order_status_events');
  await knex.schema.dropTable('production_orders');
}
