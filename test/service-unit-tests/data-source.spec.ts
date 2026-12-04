import type { DataSource } from 'typeorm';

jest.mock('dotenv/config', () => ({}));

describe('Database DataSource Configuration', () => {
  const validEnv = {
    DB_HOST: 'localhost',
    DB_PORT: '5432',
    DB_USERNAME: 'test_user',
    DB_PASSWORD: 'test_password',
    DB_NAME: 'payment_test',
  };

  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      ...validEnv,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function loadDataSource(): DataSource {
    let dataSource!: DataSource;

    jest.isolateModules(() => {
      const { AppDataSource } = jest.requireActual<
        typeof import('../../src/database/data-source')
      >('../../src/database/data-source');

      dataSource = AppDataSource;
    });

    return dataSource;
  }

  it('should create a valid PostgreSQL data source', () => {
    const dataSource = loadDataSource();

    expect(dataSource.options).toMatchObject({
      type: 'postgres',
      host: 'localhost',
      port: 5432,
      username: 'test_user',
      password: 'test_password',
      database: 'payment_test',
      synchronize: false,
      migrationsTableName: 'typeorm_migrations',
      migrationsTransactionMode: 'all',
    });

    expect(dataSource.isInitialized).toBe(false);
  });

  it.each(['DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_PASSWORD', 'DB_NAME'])(
    'should reject missing environment variable %s',
    (name) => {
      delete process.env[name];

      expect(() => loadDataSource()).toThrow(
        `Missing environment variable: ${name}`,
      );
    },
  );

  it.each(['0', '65536', '1.5', 'invalid'])(
    'should reject invalid database port %s',
    (port) => {
      process.env.DB_PORT = port;

      expect(() => loadDataSource()).toThrow(
        'DB_PORT must be a valid TCP port',
      );
    },
  );
});
