export default {
  test: {
    // Test files share one PostgreSQL database when DB_CLIENT=pg.
    fileParallelism: false,
  },
};
